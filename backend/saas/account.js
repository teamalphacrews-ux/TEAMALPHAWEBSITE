const crypto = require('node:crypto');
const mongoose = require('mongoose');
const models = require('./models');
const service = require('./service');
const { failure } = require('./access');
const { currentWorkspace, runInWorkspace, workspaceDatabase } = require('./tenantContext');
const gate = require('../services/studioArchiveGate');
const State = require('../models/StudioArchiveState');
const { inspectOwnedStudio, deleteTenantIdentity } = require('./accountTenants');

const changed = () => failure(409, 'Your account or studio access changed. Review Account details again.');
const signIn = () => failure(401, 'Sign in again to confirm your account.');
const same = (a, b) => a != null && b != null && String(a) === String(b);
const only = (body, keys) => body && typeof body === 'object' && !Array.isArray(body) &&
  Object.keys(body).every(key => keys.includes(key));

function recentSignIn({ decoded }) {
  // A workspace switch can mint a fresh JWT without a new provider sign-in.
  const time = decoded.accountAuthenticatedAt, now = Date.now();
  return Number.isSafeInteger(time) && time > 0 && time <= now && now - time <= 5 * 60_000;
}

function checkIdentity({ saas, user, sessionId }) {
  const { account, membership, workspace, decoded } = saas;
  if (!sessionId || decoded.sid !== sessionId || !same(decoded.accountId, account._id) ||
      !same(currentWorkspace()?._id, workspace._id) || !same(membership.workspaceId, workspace._id) ||
      !same(membership.accountId, account._id) || !same(user.id, membership.localUserId) ||
      membership.state !== 'active') throw signIn();
}

async function verifySession(req, session) {
  const { account, membership, workspace, decoded } = req.saas;
  const current = await models.Account.findOne({ _id: account._id, state: 'active' }).session(session).lean();
  if (!current || (current.credentialVersion ?? 0) !== (decoded.credentialVersion ?? 0) ||
      current.email !== account.email || current.oauthProvider !== account.oauthProvider ||
      current.oauthSubject !== account.oauthSubject) throw signIn();
  if (!await models.Membership.exists({ _id: membership._id, workspaceId: workspace._id, accountId: account._id,
    localUserId: req.user.id, state: 'active', role: membership.role }).session(session)) throw changed();
  const db = mongoose.connection.getClient().db(workspaceDatabase(workspace._id));
  const user = await db.collection('users').findOne({ _id: membership.localUserId,
    email: account.email, role: 'admin', accountDisabled: { $ne: true } }, { session, projection: { sessionVersion: 1 } });
  if (!user || !await db.collection('adminsessions').findOne({
    _id: new mongoose.Types.ObjectId(req.sessionId), user: user._id, revokedAt: null,
    version: user.sessionVersion || 0, expiresAt: { $gt: new Date() },
  }, { session, projection: { _id: 1 } })) throw signIn();
}

function billingBlocked(studio) {
  return (!require('./growthPlans').isFree(studio) && !['trialing', 'cancelled', 'expired'].includes(studio.subscriptionStatus)) ||
    (studio.razorpaySubscriptionId && studio.subscriptionStatus !== 'cancelled') ||
    studio.pendingSubscriptionId || studio.pendingPlanId || studio.pendingRazorpayPlanId || studio.checkoutState ||
    studio.billingSyncUntil > new Date();
}

// Discover every membership, including removed ones whose old local login
// must never be inherited if somebody registers the same address again.
async function review(req, session = null) {
  const { account } = req.saas;
  const members = await models.Membership.find({ accountId: account._id }).sort({ workspaceId: 1 }).session(session).lean();
  const byStudio = new Map(members.map(member => [String(member.workspaceId), member]));
  const workspaces = await models.Workspace.find({ $or: [
    { ownerAccountId: account._id }, { _id: { $in: members.map(member => member.workspaceId) } },
  ] }).sort({ _id: 1 }).session(session).lean();
  const invitations = await models.Invitation.find({ email: account.email, state: { $in: ['pending', 'accepting'] } })
    .select('_id workspaceId state').sort({ _id: 1 }).session(session).lean();
  const blockers = [], studios = [], owned = [];
  if (workspaces.length !== members.length || invitations.some(invite => invite.state === 'accepting')) {
    blockers.push('A studio or invitation is still being set up. Retry shortly or contact support.');
  }
  for (const studio of workspaces) {
    const id = String(studio._id), member = byStudio.get(id);
    const owner = same(studio.ownerAccountId, account._id);
    if (!member || owner !== (member.role === 'owner') || (owner && member.state !== 'active') ||
        studio.databaseName !== workspaceDatabase(id)) {
      blockers.push('Studio ownership could not be verified. Contact support before deleting this account.');
      continue;
    }
    if (member.state === 'active') studios.push({ id, name: studio.name, role: member.role });
    if (studio.resetCleanupPending) {
      blockers.push('A studio is still clearing its uploads. Finish the reset before deleting this account.');
      continue;
    }
    if (!owner) continue;
    owned.push(studio._id);
    if (studio.state !== 'active') {
      blockers.push('Contact support to resolve the status of ' + studio.name + ' first.');
      continue;
    }
    if (billingBlocked(studio)) {
      blockers.push('Contact support through Workspace & plan to resolve the subscription or pending checkout for ' + studio.name + ' before continuing.');
    }
    const team = await models.Membership.exists({ workspaceId: studio._id, accountId: { $ne: account._id }, state: 'active' }).session(session);
    const invite = await models.Invitation.exists({ workspaceId: studio._id, state: { $in: ['pending', 'accepting'] } }).session(session);
    if (team || invite || studio.seatsReserved !== 1) {
      blockers.push('Resolve team access and outstanding invitations for ' + studio.name + ' in Workspace & plan first.');
    } else {
      const reason = await inspectOwnedStudio(studio, member, session);
      if (reason) blockers.push(reason);
    }
  }
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify([
    account._id, req.sessionId, account.credentialVersion ?? 0, account.email,
    members.map(m => [m._id, m.workspaceId, m.localUserId, m.role, m.state]),
    workspaces.map(w => [w._id, w.name, w.ownerAccountId, w.state, w.resetRevision, w.subscriptionStatus]),
    invitations.map(i => [i._id, i.workspaceId, i.state]), blockers,
  ])).digest('hex');
  return { workspaces, byStudio, owned, invitations, details: {
    accountId: String(account._id), email: account.email, firstName: account.firstName, lastName: account.lastName || '',
    provider: account.oauthProvider || 'password', createdAt: account.createdAt, studios,
    deletion: { review: fingerprint, blockers: [...new Set(blockers)], recentSignIn: recentSignIn(req.saas) },
  } };
}

async function getAccount(req) {
  checkIdentity(req);
  return (await review(req)).details;
}

async function saveAccount(req) {
  checkIdentity(req);
  if (!only(req.body, ['firstName', 'lastName'])) throw failure(400, 'Only your name can be edited here.');
  const names = {
    firstName: service.text(req.body.firstName, 'first name'),
    lastName: req.body.lastName === undefined ? (req.saas.account.lastName || '') :
      req.body.lastName === '' ? '' : service.text(req.body.lastName, 'last name'),
  };
  const { account } = req.saas;
  await mongoose.connection.transaction(async session => {
    await verifySession(req, session);
    const saved = await models.Account.updateOne({ _id: account._id, state: 'active' },
      { $set: names }, { runValidators: true, session });
    const local = await require('../models/User').updateOne({ _id: req.user.id, email: account.email, role: 'admin' },
      { $set: names }, { runValidators: true, session });
    if (!saved.matchedCount || !local.matchedCount) throw changed();
  });
  Object.assign(account, names);
  return getAccount(req);
}

function requireReview(scope, reviewToken) {
  const { review: fingerprint, blockers } = scope.details.deletion;
  if (blockers.length) throw failure(409, blockers[0]);
  if (fingerprint !== reviewToken) throw changed();
}

// Stable ordering avoids two people in the same set of workspaces taking
// conflicting locks. Only the innermost lease is in AsyncLocalStorage, so
// fence every lease explicitly at commit, including the outer ones.
function withStudioLocks(workspaces, work, leases = []) {
  const studio = workspaces[leases.length];
  if (!studio) return work(leases);
  return runInWorkspace(studio, () => gate.withExclusive(
    lease => withStudioLocks(workspaces, work, [...leases, lease]), { waitForReaders: true }));
}

async function fenceStudios(scope, leases, session) {
  for (const [index, studio] of scope.workspaces.entries()) {
    const lease = leases[index];
    if (lease.key !== studio.databaseName || lease.dataVersion !== (studio.resetRevision ?? 0)) throw changed();
    const retiring = scope.byStudio.get(String(studio._id)).role === 'owner';
    // Release atomically with the identity changes. Only a retired studio
    // advances its generation, invalidating previously queued work.
    const result = await State.updateOne({
      _id: lease.key, maintenanceToken: lease.token, maintenanceUntil: { $gt: new Date() },
      dataVersion: lease.dataVersion, resetCleanupPending: { $ne: true },
    }, {
      $unset: { maintenanceToken: 1, maintenanceUntil: 1 },
      ...(retiring && { $inc: { dataVersion: 1 } }),
    }, { session });
    if (result.matchedCount !== 1) throw changed();
  }
}

async function clearDirectory(account, scope, session) {
  const { owned, byStudio, invitations } = scope, accountId = account._id;
  // Team seats are counted once per active membership or pending invitation.
  // A previous removal has already released its seat.
  const reservations = new Set();
  for (const member of byStudio.values()) {
    if (member.state === 'active' && member.role !== 'owner') reservations.add(String(member.workspaceId));
  }
  for (const invite of invitations) reservations.add(String(invite.workspaceId));
  for (const workspaceId of reservations) {
    const active = await models.Membership.countDocuments({ workspaceId, state: 'active' }).session(session);
    const pending = await models.Invitation.countDocuments({ workspaceId, state: 'pending' }).session(session);
    if (await models.Invitation.exists({ workspaceId, state: 'accepting' }).session(session) ||
        !await models.Workspace.exists({ _id: workspaceId, seatsReserved: active + pending }).session(session)) {
      throw failure(409, 'Studio seats could not be verified. Retry shortly or contact support.');
    }
  }
  for (const member of byStudio.values()) {
    if (member.state === 'active' && member.role !== 'owner') await service.releaseSeat(member.workspaceId, session);
  }
  for (const invite of invitations) {
    const result = await models.Invitation.deleteOne({
      _id: invite._id, workspaceId: invite.workspaceId, email: account.email, state: 'pending',
    }, { session });
    if (result.deletedCount !== 1) throw changed();
    await service.releaseSeat(invite.workspaceId, session);
  }
  await models.Invitation.deleteMany({ $or: [
    { workspaceId: { $in: owned } }, { email: account.email, state: { $in: ['accepted', 'cancelled', 'expired'] } },
  ] }, { session });
  if (account.oauthProvider && account.oauthSubject) {
    await models.OAuthFlow.deleteMany({ provider: account.oauthProvider, 'profile.subject': account.oauthSubject }, { session });
  }
  await models.Membership.deleteMany({ $or: [
    { accountId }, { workspaceId: { $in: owned }, state: 'removed' },
  ] }, { session });
  const closed = await models.Workspace.deleteMany({ _id: { $in: owned }, ownerAccountId: accountId, state: 'active' }, { session });
  await require('./platformHistory').PlatformHistory.deleteMany({ accountId }, { session });
  await require('./platformSupport').purgeAccount(accountId, session, owned);
  const deleted = await models.Account.deleteOne({ _id: accountId, state: 'active' }, { session });
  if (deleted.deletedCount !== 1 || closed.deletedCount !== owned.length ||
      await models.Workspace.exists({ ownerAccountId: accountId }).session(session) ||
      await models.Membership.exists({ $or: [{ accountId }, { workspaceId: { $in: owned } }] }).session(session)) throw changed();
}

async function deleteAccount(req) {
  checkIdentity(req);
  const { account } = req.saas, { body } = req;
  if (!only(body, ['confirmation', 'review', 'password']) || body.confirmation !== 'DELETE' ||
      typeof body.review !== 'string' || !/^[a-f0-9]{64}$/.test(body.review)) {
    throw failure(400, 'Review your account and type DELETE exactly to confirm.');
  }
  if (account.oauthProvider) {
    if (!recentSignIn(req.saas)) throw signIn();
  } else {
    const verified = await service.authenticateAccount({ email: account.email, password: body.password });
    if (!same(verified._id, account._id) || verified.credentialVersion !== account.credentialVersion) throw signIn();
  }

  const initial = await review(req);
  requireReview(initial, body.review);
  const result = await withStudioLocks(initial.workspaces, leases => mongoose.connection.transaction(async session => {
    // Serialize with studio creation and invitation acceptance. Recheck the
    // signed session, membership list and eligibility after obtaining all locks.
    await service.lockWorkspaceOwnership(account._id, session);
    await verifySession(req, session);
    if (account.oauthProvider && !recentSignIn(req.saas)) throw signIn();
    const scope = await review(req, session);
    requireReview(scope, body.review);
    const scopes = [];
    for (const studio of scope.workspaces) {
      const member = scope.byStudio.get(String(studio._id));
      await deleteTenantIdentity(studio, member, session);
      scopes.push({ workspaceId: String(studio._id), userId: String(member.localUserId) });
    }
    await clearDirectory(account, scope, session);
    await fenceStudios(scope, leases, session);
    return { deleted: true, accountId: String(account._id), scopes };
  }));
  await require('./platformHistory').PlatformHistory.deleteMany({ accountId: result.accountId }).catch(() => console.warn('Activity cleanup deferred to expiry.'));
  try { req.app.get('io')?.disconnectAccountSessions?.(result.accountId, (account.credentialVersion || 0) + 1); }
  catch { console.warn('Account disconnection deferred to the next session check.'); }
  return result;
}

module.exports = { getAccount, saveAccount, deleteAccount };
