const crypto = require('node:crypto');
const { failure } = require('./access');
const { plans, configuredAmount, subscriptionBilling } = require('./plans');
const { validSignature, requestRazorpay } = require('../utils/razorpay');
function paymentSignature(paymentId, subscriptionId, secret) {
  return crypto.createHmac('sha256', secret).update(paymentId + '|' + subscriptionId).digest('hex');
}
async function razorpay(path, { method = 'GET', body, env = process.env, fetchImpl = fetch } = {}) {
  const config = subscriptionBilling(env);
  if (!(method === 'GET' ? config.apiReady : config.checkoutReady)) throw failure(503, 'Razorpay subscriptions have not been configured.');
  return requestRazorpay(path, { method, body, fetchImpl, keyId: env.RAZORPAY_KEY_ID, keySecret: env.RAZORPAY_KEY_SECRET });
}
async function approvedPlan(planId, env = process.env, recorded = {}, { reconciling = false, workspace } = {}) {
  if (planId === 'free') throw failure(400, 'Free access has no billing mandate.');
  const plan = plans(env, workspace).find(item => item.id === planId);
  // Reconciliation can use a legacy deployment price. New checkouts must match the public catalog.
  const amountInr = plan && configuredAmount(plan.id, env);
  const priceApproved = amountInr && (reconciling || amountInr === plan.monthlyAmount);
  if (!plan || (!recorded.providerId && !priceApproved))
    throw failure(503, 'Monthly pricing is awaiting configuration and approval.');
  const providerId = recorded.providerId || env[`RAZORPAY_${plan.id.toUpperCase()}_PLAN_ID`];
  if (!/^plan_[A-Za-z0-9]+$/.test(providerId || '')) throw failure(503, 'The saved Razorpay plan requires review.');
  const expectedPaise = recorded.providerId ? recorded.amountPaise : amountInr * 100;
  const remote = await razorpay('plans/' + encodeURIComponent(providerId), { env });
  const amount = remote.item?.amount;
  // Older active subscriptions stored the verified plan ID only. Razorpay plans are immutable.
  if (remote.id !== providerId || remote.period !== 'monthly' || remote.interval !== 1 ||
      remote.item?.currency !== 'INR' || !Number.isSafeInteger(amount) || amount <= 0 || amount % 100 !== 0 ||
      (expectedPaise != null && amount !== expectedPaise))
    throw failure(503, 'The configured Razorpay plan does not match the approved monthly price.');
  return { ...plan, providerId, monthlyAmount: amount / 100 };
}
function pendingPlanApproval(workspace) {
  const providerId = workspace.pendingSubscriptionId && workspace.pendingRazorpayPlanId;
  const amountPaise = workspace.pendingRazorpayPlanAmountPaise;
  if (providerId && (!Number.isSafeInteger(amountPaise) || amountPaise <= 0 || amountPaise % 100 !== 0)) {
    throw failure(503, 'The saved Razorpay checkout price requires review.');
  }
  return providerId ? { providerId, amountPaise } : {};
}
const pendingCheckoutFields = {
  pendingSubscriptionId: 1, pendingPlanId: 1, pendingRazorpayPlanId: 1, pendingRazorpayPlanAmountPaise: 1,
  checkoutState: 1, checkoutRequestedAt: 1,
};
const pendingUpgradeFields = { ...pendingCheckoutFields, pendingUpgrade: 1 };
function matchesSubscription(subscription, subscriptionId, providerId, workspaceId) {
  return subscription.id === subscriptionId && subscription.plan_id === providerId && subscription.notes?.workspaceId === String(workspaceId);
}
const billingCycles = 120;
function matchesCheckoutTerms(subscription) {
  return subscription.quantity === 1 && subscription.total_count === billingCycles && !subscription.has_scheduled_changes;
}
async function reconcileSubscription(workspace, subscriptionId, { models, env, leaseToken, pendingOnly }) {
  if (!/^sub_[A-Za-z0-9]+$/.test(subscriptionId || '')) throw failure(400, 'Subscription is not valid.');
  const isPending = subscriptionId === workspace.pendingSubscriptionId;
  const isCurrent = subscriptionId === workspace.razorpaySubscriptionId;
  if (!isPending && !isCurrent) throw failure(403, 'This subscription does not belong to your studio.');
  const subscription = await razorpay('subscriptions/' + subscriptionId, { env });
  const planId = isPending ? workspace.pendingPlanId : (workspace.billedPlanId ?? workspace.planId);
  const recorded = isPending ? pendingPlanApproval(workspace)
    : { providerId: workspace.razorpayPlanId, amountPaise: workspace.razorpayPlanAmountPaise };
  const plan = await approvedPlan(planId, env, recorded, { reconciling: true, workspace });
  if (!matchesSubscription(subscription, subscriptionId, plan.providerId, workspace._id)) throw failure(403, 'The subscription could not be matched to this studio.');
  const active = subscription.status === 'active';
  if (isPending && active && !matchesCheckoutTerms(subscription)) {
    throw failure(409, 'Razorpay returned different subscription terms. Contact support before continuing.');
  }
  const ended = ['cancelled', 'completed', 'expired'].includes(subscription.status);
  let update = {}, checkoutStatus;
  const filter = { _id: workspace._id, billingSyncToken: leaseToken,
    [isPending ? 'pendingSubscriptionId' : 'razorpaySubscriptionId']: subscriptionId };
  if (isPending && workspace.pendingUpgrade) {
    ({ update = {}, checkoutStatus } = await require('./subscriptionUpgrade').reconcileUpgrade(workspace, subscription, plan, env));
    filter.razorpaySubscriptionId = workspace.pendingUpgrade.fromSubscriptionId;
    filter.planId = workspace.planId;
    filter.billedPlanId = null;
    if (checkoutStatus === 'active') filter.seatsReserved = { $lte: plan.seatLimit };
  } else if (active) {
    update.$set = { razorpaySubscriptionId: subscriptionId,
      razorpayPlanId: plan.providerId, razorpayPlanAmountPaise: plan.monthlyAmount * 100, subscriptionStatus: 'active' };
    // A renewal must not undo an admin assignment or cap its seats at the billed tier.
    if (isPending || !workspace.billedPlanId) {
      if (plan.seatLimit < workspace.seatsReserved) throw failure(409, 'Remove extra team seats before changing to this plan.');
      if (!isPending) filter.planId = planId;
      filter.seatsReserved = { $lte: plan.seatLimit };
      Object.assign(update.$set, { planId, seatLimit: plan.seatLimit });
    }
  } else if (isCurrent && ended) {
    const upgrade = workspace.pendingUpgrade;
    if (!upgrade || upgrade.startsAt * 1000 <= Date.now()) {
      const replacementPending = upgrade?.renewalStopped && upgrade.authorization !== 'ended';
      update.$set = { subscriptionStatus: replacementPending ? 'pending' : 'cancelled' };
      if (upgrade && !replacementPending) update.$unset = pendingUpgradeFields;
    }
  } else if (isCurrent && ['halted', 'paused'].includes(subscription.status)) {
    update.$set = { subscriptionStatus: 'past_due' };
  }
  if (isPending && !workspace.pendingUpgrade && (active || ended)) {
    update.$unset = active && workspace.billedPlanId ? { ...pendingCheckoutFields, billedPlanId: 1 } : pendingCheckoutFields;
  }
  // Reconcile once under the existing lease, only after provider verification.
  // A pause or missed payment never starts the complimentary period.
  if (update.$set?.subscriptionStatus) Object.assign(update.$set, require('./platformAccess').bonusTransition(workspace, update.$set.subscriptionStatus));
  if (update.$set || update.$unset) {
    const result = await models.Workspace.updateOne(filter, update);
    if (!result.matchedCount) throw failure(409, 'The studio plan or seat usage changed. Refresh before continuing.');
  }
  const result = { status: 'verified', subscriptionStatus: update.$set?.subscriptionStatus || workspace.subscriptionStatus };
  if (pendingOnly || checkoutStatus) {
    result.checkoutStatus = checkoutStatus || (active ? 'active' : ended ? 'ended' : subscription.status === 'created' ? 'created' : 'processing');
  }
  return result;
}
async function withBillingLease(workspace, callback, { models = require('./models'), match = {} } = {}) {
  const leaseToken = crypto.randomBytes(24).toString('hex');
  const latest = await models.Workspace.findOneAndUpdate({ _id: workspace._id, ...match,
    $or: [{ billingSyncUntil: { $exists: false } }, { billingSyncUntil: { $lt: new Date() } }] },
    { $set: { billingSyncToken: leaseToken, billingSyncUntil: new Date(Date.now() + 150000) } }, { returnDocument: 'after' });
  if (!latest) throw failure(409, 'Subscription status is already being refreshed. Please retry shortly.');
  try { return await callback(latest, leaseToken); }
  finally { await models.Workspace.updateOne({ _id: workspace._id, billingSyncToken: leaseToken }, { $unset: { billingSyncToken: 1, billingSyncUntil: 1 } }); }
}
async function refreshSubscription(workspace, subscriptionId, { models = require('./models'), env = process.env, pendingOnly = false } = {}) {
  // An owner refresh must never reconcile a different mandate after promotion.
  const match = pendingOnly ? { pendingSubscriptionId: subscriptionId, pendingPlanId: workspace.pendingPlanId } : {};
  return withBillingLease(workspace, (latest, leaseToken) =>
    reconcileSubscription(latest, subscriptionId, { models, env, leaseToken, pendingOnly }), { models, match });
}
module.exports = { validSignature, paymentSignature, razorpay, approvedPlan, refreshSubscription,
  pendingPlanApproval, pendingCheckoutFields, pendingUpgradeFields, matchesSubscription, matchesCheckoutTerms, billingCycles, withBillingLease };
