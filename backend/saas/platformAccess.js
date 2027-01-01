const { createHash } = require('node:crypto');
const mongoose = require('mongoose');
const { validId, failure } = require('./access');
const { Workspace, Membership, Account } = require('./models');

const DAY = 86_400_000;
const requestKey = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const conflicts = () => failure(409, 'Access changed. Refresh the studio details before adding days.');

// A paid activation banks only the unused complimentary time, never the
// original free trial. Repeated active/cancelled updates cannot re-credit it.
function bonusTransition(studio, nextStatus, now = Date.now()) {
  if (nextStatus === 'active' && studio.bonusUntil) {
    const from = studio.subscriptionStatus === 'trialing' ? Math.max(now, +studio.trialEndsAt) : now;
    const unspent = Math.max(0, +studio.bonusUntil - from);
    return { bonusQueuedMs: (studio.bonusQueuedMs || 0) + unspent, bonusUntil: null };
  }
  if (nextStatus === 'cancelled' && studio.bonusQueuedMs > 0) {
    return { bonusUntil: new Date(Math.max(now, +studio.bonusUntil || 0) + studio.bonusQueuedMs), bonusQueuedMs: 0 };
  }
  return {};
}

function ineligible(studio) {
  if (studio.state !== 'active') return 'This studio is not active.';
  if (studio.checkoutState || studio.pendingSubscriptionId || studio.pendingPlanId ||
      studio.pendingRazorpayPlanId || studio.pendingRazorpayPlanAmountPaise != null ||
      studio.billingSyncUntil > new Date()) return 'Wait for the billing update to finish.';
  if (require('./growthPlans').isFree(studio)) return 'Studio X Free has no expiry. The owner can upgrade from the workspace.';
  if (!['trialing', 'active', 'expired', 'cancelled'].includes(studio.subscriptionStatus) ||
      (studio.subscriptionStatus === 'active' && !studio.razorpaySubscriptionId)) return 'The subscription needs review.';
  return '';
}

// The revision binds the confirmation to the selected studio and entitlement.
// Unrelated studio edits and ordinary sign-ins do not invalidate it.
function recent(changes) {
  return (changes || []).slice(-5).reverse().map(({ at, from, to }) => ({ at, from, to }));
}

function view(studio, ownerReason = '') {
  const reason = ownerReason || ineligible(studio), history = studio.bonusGrants || [];
  const revision = createHash('sha256').update(JSON.stringify([
    studio._id, studio.ownerAccountId, studio.state, studio.planId, studio.subscriptionStatus,
    studio.razorpaySubscriptionId, studio.trialEndsAt, studio.bonusUntil, studio.bonusQueuedMs, history.length,
    studio.planChangeVersion,
  ])).digest('hex');
  const billedPlanId = studio.razorpaySubscriptionId ? studio.billedPlanId || studio.planId : null;
  const planRevision = createHash('sha256').update(JSON.stringify([
    revision, billedPlanId, studio.seatsReserved, studio.seatLimit, studio.resetRevision,
  ])).digest('hex');
  return {
    workspaceId: String(studio._id), name: studio.name, planId: studio.planId, state: studio.state,
    ...(studio.planEdition && { planEdition: studio.planEdition }),
    billedPlanId, planRevision, planChanges: recent(studio.planChanges), seatsReserved: studio.seatsReserved ?? 1,
    planReason: reason || (studio.resetCleanupPending ? 'Wait for the studio reset to finish.' : ''),
    subscriptionStatus: studio.subscriptionStatus, eligible: !reason, reason, revision,
    trialEndsAt: studio.trialEndsAt, bonusUntil: studio.bonusUntil || null,
    queuedDays: Math.ceil((studio.bonusQueuedMs || 0) / DAY),
    grants: history.slice(-5).reverse().map(({ at, days }) => ({ at, days })),
  };
}

async function summary(accountId) {
  if (!validId(accountId)) throw failure(400, 'Choose an account.');
  const owner = await Account.findById(accountId).select('state').lean();
  if (!owner || owner.state === 'disabled') return [];
  const ids = await Membership.distinct('workspaceId', { accountId, state: 'active', role: 'owner' });
  const workspaces = await Workspace.find({ _id: { $in: ids }, ownerAccountId: accountId })
    .select('+bonusGrants +planChanges').sort({ createdAt: 1 }).lean();
  return workspaces.map(studio => view(studio, owner.state === 'active' ? '' : 'Restore the account first.'));
}

async function grant({ accountId, workspaceId, actorId, days, requestId, revision }) {
  if (!validId(accountId) || !validId(workspaceId) ||
      typeof actorId !== 'string' || !actorId.trim() || actorId.length > 255 ||
      typeof requestId !== 'string' || !requestKey.test(requestId) ||
      typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision)) {
    throw failure(400, 'Choose a studio and confirm this request again.');
  }
  if (!Number.isInteger(days) || days < 1 || days > 365) throw failure(400, 'Enter a whole number from 1 to 365.');
  const key = requestId.toLowerCase();
  return mongoose.connection.transaction(async session => {
    const workspace = await Workspace.findOne({ _id: workspaceId, ownerAccountId: accountId })
      .select('+bonusGrants +planChanges').session(session).lean();
    if (!workspace || !await Account.exists({ _id: accountId, state: 'active' }).session(session) ||
        !await Membership.exists({ accountId, workspaceId, state: 'active', role: 'owner' }).session(session)) {
      throw failure(404, 'This account does not own an available studio.');
    }
    const current = view(workspace);
    const existing = workspace.bonusGrants?.find(row => row.requestId === key);
    if (existing) {
      if (existing.actorId !== actorId || existing.days !== days) throw conflicts();
      return current;
    }
    if (!current.eligible) throw failure(409, current.reason);
    if (current.revision !== revision) throw conflicts();

    const at = new Date(), queued = workspace.subscriptionStatus === 'active';
    const change = { requestId: key, actorId, at, days, queued };
    const update = { $push: { bonusGrants: change } };
    if (queued) {
      update.$inc = { bonusQueuedMs: days * DAY };
    } else {
      const trial = workspace.subscriptionStatus === 'trialing' ? +workspace.trialEndsAt : 0;
      const start = Math.max(+at, trial, +workspace.bonusUntil || 0);
      change.until = new Date(start + days * DAY);
      update.$set = { bonusUntil: change.until };
    }
    // Concurrent plan changes, paid activation and grant attempts write the
    // same document. Mongo retries the transaction against fresh state.
    const updated = await Workspace.findOneAndUpdate({
      _id: workspaceId, ownerAccountId: accountId, state: 'active', 'bonusGrants.requestId': { $ne: key },
    }, update, { session, new: true, runValidators: true }).select('+bonusGrants +planChanges').lean();
    if (!updated) throw conflicts();
    return view(updated);
  });
}
module.exports = { summary, grant, bonusTransition, view, recent };
