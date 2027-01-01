const mongoose = require('mongoose');
const { failure, validId } = require('./access');
const { digest } = require('./socialAuth');
const { Account, Workspace, Membership, Invitation } = require('./models');
const { planLimits } = require('./plans');
const { assertDeviceCapacity } = require('./deviceSessions');
const { recent, view } = require('./platformAccess');

const conflict = () => failure(409, 'Access changed. Refresh the account and confirm again.');
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
function confirmation(id, operator, { requestId, revision }) {
  if (!validId(id) || !hex(revision) || typeof requestId !== 'string' ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(requestId)) {
    throw failure(400, 'Choose an account and confirm this request again.');
  }
  if (!hex(operator?.actorId) || !hex(operator?.operator)) throw failure(403, 'Platform access required.');
  return { actorId: operator.actorId, requestId: requestId.toLowerCase() };
}

// Keep retries idempotent and never replay a transition after a newer change.
// The version in the confirmation protects even after old entries roll off.
function transition(changes, key, from, to, currentRevision, revision) {
  const previous = changes?.find(row => row.requestId === key.requestId);
  if (previous) {
    if (previous.actorId !== key.actorId || previous.to !== to || from !== to) throw conflict();
    return null;
  }
  if (from === to || currentRevision !== revision) throw conflict();
  return { $each: [{ ...key, from, to, at: new Date() }], $slice: -50 };
}

async function accountDetails(id, operator, session = null) {
  if (!validId(id)) throw failure(400, 'Choose an account.');
  const row = await Account.findById(id)
    .select('email oauthProvider oauthSubject state frozen credentialVersion +statusChanges').session(session).lean();
  if (!row) throw failure(404, 'Account not found.');
  const state = row.state === 'active' && row.frozen ? 'frozen' : row.state;
  const self = digest(row.email.trim().toLowerCase()) === operator.operator ||
    (row.oauthProvider === 'google' && row.oauthSubject && digest('google:' + row.oauthSubject) === operator.actorId);
  const reason = self ? 'You cannot restrict your own Super Admin account.' :
    row.state === 'disabled' ? 'This account was disabled separately and cannot be restored here.' : '';
  const revision = digest(JSON.stringify([row._id, row.email, state, row.credentialVersion ?? 0]));
  return { account: { id: String(row._id), state, reason, revision, changes: recent(row.statusChanges) }, changes: row.statusChanges };
}

async function changeStatus(id, operator, input) {
  const key = confirmation(id, operator, input);
  const { state, revision } = input;
  if (!['active', 'frozen', 'suspended'].includes(state)) throw failure(400, 'Choose a valid account status.');
  return mongoose.connection.transaction(async session => {
    const { account, changes } = await accountDetails(id, operator, session);
    if (account.reason) throw failure(403, account.reason);
    if (account.state === 'suspended' && state === 'frozen') throw failure(409, 'Restore the account before freezing it.');
    const statusChanges = transition(changes, key, account.state, state, account.revision, revision);
    if (!statusChanges) return null;
    // Keep disabled accounts separate. Retire tokens in every studio, including
    // on restore so sessions and codes issued under earlier access stay invalid.
    const updated = await Account.findOneAndUpdate({ _id: id, state: { $in: ['active', 'suspended'] } }, {
      $set: { state: state === 'suspended' ? 'suspended' : 'active', frozen: state === 'frozen' },
      $unset: { loginCode: 1, recoveryCode: 1, resetTokenHash: 1, resetExpiresAt: 1, resetRequestedAt: 1 },
      $inc: { credentialVersion: 1 }, $push: { statusChanges },
    }, { session, returnDocument: 'after', runValidators: true }).select('credentialVersion').lean();
    if (!updated) throw conflict();
    return updated.credentialVersion;
  });
}

async function changePlan(id, operator, input) {
  const key = confirmation(id, operator, input);
  const { workspaceId, planId, revision } = input;
  if (!validId(workspaceId) || planId === 'free' || !Workspace.schema.path('planId').enumValues.includes(planId))
    throw failure(400, 'Choose a studio and a valid plan.');
  await mongoose.connection.transaction(async session => {
    const studio = await Workspace.findOne({ _id: workspaceId, ownerAccountId: id })
      .select('+bonusGrants +planChanges').session(session).lean();
    if (!studio || !await Membership.exists({ accountId: id, workspaceId, role: 'owner', state: 'active' }).session(session))
      throw failure(404, 'This account does not own the selected studio.');
    const { seatLimit, deviceLimit } = planLimits({ planId, planEdition: studio.planEdition });
    const current = view(studio);
    const planChanges = transition(studio.planChanges, key, studio.planId, planId, current.planRevision, revision);
    if (!planChanges) return;
    if (current.planReason) throw failure(409, current.planReason);

    // Serialize against account suspension and workspace ownership changes.
    const owner = await Account.updateOne({ _id: id, state: 'active' },
      { $inc: { workspaceProvisionRevision: 1 } }, { session, timestamps: false });
    if (!owner.matchedCount) throw failure(409, 'Restore this account before changing its plan.');
    const members = await Membership.countDocuments({ workspaceId, state: 'active' }).session(session);
    const invites = await Invitation.countDocuments({ workspaceId, state: { $in: ['pending', 'accepting'] } }).session(session);
    if (Math.max(studio.seatsReserved ?? 1, members + invites) > seatLimit)
      throw failure(409, 'This studio needs more seats. Reduce members or pending invitations before changing plans.');
    if (deviceLimit < planLimits(studio).deviceLimit) await assertDeviceCapacity(studio, deviceLimit, session);

    // Changes affect entitlements only. Bind future payment verification to the
    // original tier until a replacement subscription is actually activated.
    const update = { $set: { planId, seatLimit }, $inc: { planChangeVersion: 1 }, $push: { planChanges } };
    if (current.billedPlanId && current.billedPlanId !== planId) update.$set.billedPlanId = current.billedPlanId;
    else update.$unset = { billedPlanId: 1 };
    const result = await Workspace.updateOne({ _id: workspaceId, ownerAccountId: id, state: 'active', planId: studio.planId },
      update, { session, runValidators: true });
    if (!result.matchedCount) throw conflict();
  });
}

module.exports = { accountView: async (id, operator) => (await accountDetails(id, operator)).account, changeStatus, changePlan };
