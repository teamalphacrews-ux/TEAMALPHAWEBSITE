const express = require('express');
const mongoose = require('mongoose');
const crypto = require('node:crypto');
const router = express.Router();
const models = require('./models');
const service = require('./service');
const { publicProviderStatus, publicRegistration } = require('./socialAuth');
const { freeSelection, offersFree, isFree } = require('./growthPlans');
const { plans, planLimits, ownerPlans, TRIAL_DAYS, accessStatus, subscriptionBilling, accessFilter } = require('./plans');
const { failure, validId } = require('./access');
const { runInWorkspace } = require('./tenantContext');
const billing = require('./billing');
const renewalUpgrade = require('./subscriptionUpgrade');
const auth = require('../middleware/auth');
const archiveGate = require('../services/studioArchiveGate');
const digest = token => crypto.createHash('sha256').update(token).digest('hex');
const guarded = fn => async (req, res, next) => { try { await fn(req, res, next); } catch (error) {
  if (error.status === 400 && error.fieldErrors) return res.status(400).json({ msg: error.message, fieldErrors: error.fieldErrors });
  if (!res.headersSent) res.status(error.status || (error.code === 11000 ? 409 : 503)).json({ msg: error.status ? error.message : error.code === 11000 ? 'This invitation or account already exists.' : 'Studio setup is temporarily unavailable. Please retry.' });
} };
const enabled = (req, res, next) => process.env.SAAS_ENABLED === 'true' ? next() : res.status(503).json({ msg: 'New studio accounts are not open yet.' });
const owner = (req, res, next) => req.saas?.membership.role === 'owner' ? next() : res.status(403).json({ msg: 'Only the studio owner can manage team access and the subscription.' });
// Bound memory and throttle credential guessing. Production ingress should also enforce a shared rate limit.
const attempts = new Map();
const recovery = require('./passwordRecovery').createPasswordRecovery();
const emailCode = require('./emailCode').createEmailCode();
function authLimit(req, res, next, emailAddress = req.body?.email, recoveryScope = null) {
  const trustedProxy = /^[12]$/.test(process.env.SAAS_TRUST_PROXY_HOPS || '');
  const source = trustedProxy ? req.ip : req.socket.remoteAddress || 'unknown', now = Date.now();
  const email = service.emailOf(emailAddress);
  // Recovery attempts must not lock the owner out of normal sign-in.
  const keys = recoveryScope
    ? [[`recovery:${recoveryScope}:${source}`, 60], ...(email ? [[`recovery:${recoveryScope}:email:${digest(email)}`, 5]] : [])]
    : [[`source:${source}`, 3000], ...(email ? [[`account:${digest(email)}`, 20]] : [])];
  for (const [key, limit] of keys) {
    const row = attempts.get(key);
    if (row && row.until > now && row.count >= limit) { res.set('Retry-After', String(Math.ceil((row.until - now) / 1000))); return res.status(429).json({ msg: 'Too many attempts. Please try again in a few minutes.' }); }
    if (!row || row.until <= now) attempts.set(key, { count: 1, until: now + 15 * 60000 }); else row.count++;
  }
  if (attempts.size > 10000) { for (const [id, value] of attempts) if (value.until <= now) attempts.delete(id); if (attempts.size > 10000) attempts.delete(attempts.keys().next().value); }
  next();
}
router.use('/oauth', require('./socialRoutes').createSocialRouter({ authLimit }));
router.get('/config', guarded(async (_req, res) => {
  const { signupMode, approvalRequired } = await publicRegistration();
  res.set?.('Cache-Control', 'no-store');
  res.json({ authEnabled: process.env.SAAS_ENABLED === 'true', enabled: signupMode !== 'closed',
    passwordRecoveryEnabled: recovery.available(), emailCodeEnabled: emailCode.available(),
    ...(require('./ownerFeedback').publishingEnabled() && { studioStories: true }),
    signupMode, approvalRequired, ...(signupMode !== 'closed' && offersFree() && { freePlanAvailable: true }), oauth: publicProviderStatus(), trialDays: TRIAL_DAYS, billingProvider: 'razorpay', plans: plans() });
}));
router.get('/studio-stories', enabled, guarded(async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await require('./ownerFeedback').publicStories());
}));
router.post('/signup', enabled, authLimit, guarded(async (req, res) => {
  const { signupMode: mode } = await publicRegistration();
  if (mode === 'google') throw failure(403, 'Use Continue with Google to register a new studio.');
  if (mode !== 'all') throw failure(503, 'New studio registration is currently invite-only. Please contact the Studio OS team.');
  const name = service.text(req.body.studioName, 'studio name');
  const freePlan = freeSelection(req.body.freePlan);
  const account = await service.authenticateAccount(req.body, { create: true });
  if ((await publicRegistration()).signupMode !== 'all') throw failure(403, 'Registration has changed. Please start again.');
  const { workspace, membership } = await service.provisionWorkspace(account, name, { freePlan });
  res.status(201).json(await service.issueSession(account, workspace, membership, req));
}));
async function login(req, res, next, { legacyFallback = false } = {}) {
  if (process.env.SAAS_ENABLED !== 'true') return legacyFallback ? next() : res.status(503).json({ msg: 'Studio accounts are not open yet.' });
  const { email } = service.credentials(req.body || {});
  if (legacyFallback && !await models.Account.exists({ email })) return next();
  const account = await service.authenticateAccount(req.body);
  return openStudio(account, req, res);
}
async function openStudio(account, req, res) {
  const filter = { accountId: account._id, state: 'active' };
  if (req.body.workspaceId !== undefined) { if (!validId(req.body.workspaceId)) throw failure(400, 'Choose a valid studio.'); filter.workspaceId = req.body.workspaceId; }
  const memberships = await models.Membership.find(filter).sort({ createdAt: 1 });
  for (const membership of memberships) {
    const workspace = await models.Workspace.findOne({ _id: membership.workspaceId, state: 'active' });
    if (workspace) return res.json(await service.issueSession(account, workspace, membership, req));
  }
  throw failure(403, 'No active studio is available for this account. Ask your studio owner for an invitation.');
}
router.post('/login', enabled, authLimit, guarded((req, res, next) => login(req, res, next)));
const recoveryLimit = scope => (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  authLimit(req, res, next, scope === 'request' ? req.body?.email : '', scope);
};
router.post('/password/forgot', enabled, recoveryLimit('request'), guarded(recovery.request));
router.post('/password/reset', enabled, recoveryLimit('reset'), guarded(recovery.reset));
router.use('/email-code', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.post('/email-code/request', enabled, (req, res, next) => {
  const scope = req.body?.purpose === 'login' ? 'send-login' : 'send-recovery';
  authLimit(req, res, next, req.body?.email, scope);
}, guarded(emailCode.request));
router.post('/email-code/login', enabled, recoveryLimit('verify-login'),
  guarded(async (req, res) => openStudio(await emailCode.login(req), req, res)));
router.post('/email-code/reset', enabled, recoveryLimit('verify-recovery'), guarded(emailCode.reset));

const validInvite = token => typeof token === 'string' && /^[a-f\d]{64}$/.test(token);
router.get('/invitations/:token', enabled, guarded(async (req, res) => {
  if (!validInvite(req.params.token)) throw failure(404, 'This invitation is unavailable or expired.');
  const invite = await models.Invitation.findOne({ tokenHash: digest(req.params.token), state: 'pending', expiresAt: { $gt: new Date() } });
  const workspace = invite && await models.Workspace.findOne({ _id: invite.workspaceId, state: 'active' });
  if (!workspace) throw failure(404, 'This invitation is unavailable or expired.');
  res.json({ studioName: workspace.name, email: invite.email, role: invite.role, expiresAt: invite.expiresAt });
}));
// Check before creating an account and again in the membership transaction.
// A reservation made before a plan change must still fit the current plan.
function assertInvitationCapacity(workspace) {
  if (!workspace || workspace.seatsReserved > planLimits(workspace).seatLimit)
    throw failure(409, 'Ask the studio owner to review the plan and pending invitations before joining.');
  if (!['active', 'trialing'].includes(accessStatus(workspace)))
    throw failure(402, 'Ask the studio owner to renew the subscription before joining.');
}
router.post('/invitations/:token/accept', enabled, authLimit, guarded(async (req, res) => {
  if (!validInvite(req.params.token)) throw failure(404, 'This invitation is unavailable or expired.');
  const invite = await models.Invitation.findOne({ tokenHash: digest(req.params.token), state: 'pending', expiresAt: { $gt: new Date() } });
  const workspace = invite && await models.Workspace.findOne({ _id: invite.workspaceId, state: 'active' });
  if (!workspace) throw failure(404, 'This invitation is unavailable or expired.');
  assertInvitationCapacity(workspace);
  // The invitation supplies the email. A caller cannot change the recipient.
  const account = await service.authenticateAccount({ ...req.body, email: invite.email }, { create: true });
  const membership = await runInWorkspace(workspace, () => archiveGate.withShared(() => mongoose.connection.transaction(async session => {
    await service.lockWorkspaceOwnership(account._id, session);
    const existing = await models.Membership.exists({ workspaceId: workspace._id, accountId: account._id, state: 'active' }).session(session);
    if (existing) throw failure(409, 'You already belong to this studio. Sign in to continue.');
    const current = await models.Workspace.findOne({ _id: workspace._id, state: 'active' }).session(session);
    assertInvitationCapacity(current);
    const claimed = await models.Invitation.findOneAndUpdate(
      { _id: invite._id, state: 'pending', expiresAt: { $gt: new Date() } },
      { $set: { state: 'accepted' } }, { session });
    if (!claimed) throw failure(409, 'This invitation has already been used.');
    const user = await service.localMember(workspace, account, invite.role, session);
    return models.Membership.findOneAndUpdate({ workspaceId: workspace._id, accountId: account._id },
      { $set: { localUserId: user._id, role: invite.role, state: 'active' } }, { upsert: true, new: true, runValidators: true, session });
  })));
  res.json(await service.issueSession(account, workspace, membership, req));
}));

router.post('/billing/webhook', enabled, guarded(async (req, res) => {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!subscriptionBilling().checkoutReady || !Buffer.isBuffer(req.rawBody)) throw failure(503, 'Billing webhooks are not configured.');
  const expected = crypto.createHmac('sha256', secret).update(req.rawBody).digest('hex');
  if (!billing.validSignature(req.headers['x-razorpay-signature'], expected)) throw failure(401, 'Invalid webhook signature.');
  const eventId = req.headers['x-razorpay-event-id'], subscription = req.body.payload?.subscription?.entity;
  if (typeof eventId !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(eventId) || !/^sub_[A-Za-z0-9]+$/.test(subscription?.id || '')) return res.sendStatus(200);
  if (await models.BillingEvent.exists({ _id: eventId })) return res.sendStatus(200);
  let workspace = await models.Workspace.findOne({ $or: [{ pendingSubscriptionId: subscription.id }, { razorpaySubscriptionId: subscription.id }] });
  if (!workspace) {
    const workspaceId = subscription.notes?.workspaceId;
    if (typeof workspaceId !== 'string' || !/^[a-f0-9]{24}$/i.test(workspaceId)) return res.sendStatus(200);
    workspace = await models.Workspace.findById(workspaceId);
    if (!workspace) return res.sendStatus(200);
    if (![workspace.pendingSubscriptionId, workspace.razorpaySubscriptionId].includes(subscription.id)) {
      // The provider can deliver an event before checkout has persisted its subscription ID.
      if (['creating', 'reconcile'].includes(workspace.checkoutState)) {
        throw failure(503, 'Checkout reconciliation is pending. Retry this event.');
      }
      return res.sendStatus(200);
    }
  }
  await billing.refreshSubscription(workspace, subscription.id);
  try { await models.BillingEvent.create({ _id: eventId, subscriptionId: subscription.id }); } catch (error) { if (error.code !== 11000) throw error; }
  res.sendStatus(200);
}));

router.use(enabled, auth, (req, res, next) => req.saas ? next() : res.status(409).json({ msg: 'This is the existing Team Alpha account. Create a separate SaaS studio to use workspace management; existing records remain in the original studio.' }));
router.use('/workspaces/:workspaceId/client-domain', require('./portalSetup').router(guarded));
router.route('/workspaces/:workspaceId/feedback')
  .all((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); })
  .get(guarded(async (req, res) => res.json(await require('./ownerFeedback').read(req))))
  .put(guarded(async (req, res) => res.json(await require('./ownerFeedback').save(req))))
  .delete(guarded(async (req, res) => res.json(await require('./ownerFeedback').withdraw(req))));
router.use('/account', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.get('/account', guarded(async (req, res) => res.json(await require('./account').getAccount(req))));
router.patch('/account', guarded(async (req, res) => res.json(await require('./account').saveAccount(req))));
router.post('/account/delete', (req, res, next) => authLimit(req, res, next, req.saas.account.email),
  guarded(async (req, res) => res.json(await require('./account').deleteAccount(req))));
router.use('/setup', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.get('/setup', guarded(async (req, res) => res.json(await require('./workspaceSetup').getSetup(req.saas))));
router.post('/setup/restart', guarded(async (req, res) => res.json(await require('./workspaceSetup').restartSetup(req.saas, req.body))));
router.patch('/setup', guarded(async (req, res) => res.json(await require('./workspaceSetup').saveSetup(req.saas, req.body))));
router.post('/setup/complete', guarded(async (req, res) => res.json(await require('./workspaceSetup').saveSetup(req.saas, req.body || {}, true))));
router.use('/workspace/reset', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.get('/workspace/reset', guarded(async (req, res) => {
  res.json(await require('./workspaceReset').getReviewStatus(req.saas, req.user.id, req.sessionId));
}));
router.get('/workspace/reset/backup', guarded(async (req, res) => {
  // Owner verification still applies while destructive maintenance is blocked.
  require('./workspaceReset').getStatus(req.saas, req.user.id, req.sessionId);
  const { pipeline } = require('node:stream/promises');
  const { withResetBackup } = require('./workspaceResetBackup');
  if (res.destroyed || req.aborted) return;
  const controller = new AbortController();
  const cancel = () => { if (!res.writableFinished) controller.abort(); };
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180000)]);
  res.once('close', cancel);
  try {
    await withResetBackup({ estimate: req.query.estimate === '1', signal }, (summary, file) => {
      if (!file) return res.json(summary);
      const date = new Date().toISOString().slice(0, 10);
      const headers = {
        'X-Backup-SHA256': file.sha256, 'X-Backup-Bytes': String(summary.bytes),
        'X-Backup-Records': String(summary.records), 'X-Backup-Workspace': summary.workspaceId,
        'X-Backup-Revision': String(summary.revision),
      };
      res.set(headers).append('Access-Control-Expose-Headers', Object.keys(headers).join(', '));
      res.set('Content-Disposition', `attachment; filename="studio-data-${date}.json"`);
      res.set('Cache-Control', 'private, no-store, no-transform');
      res.set('Content-Length', String(summary.bytes)).type('json');
      return pipeline(file.read(), res, { signal });
    });
  } catch (error) {
    if (res.destroyed || res.headersSent) return;
    if (error.status) throw error;
    res.status(503).json({ msg: 'The data copy could not be verified. Try again before resetting.' });
  } finally {
    res.off('close', cancel);
  }
}));
router.post('/workspace/reset', (req, res, next) => authLimit(req, res, next, req.saas.account.email), async (req, res) => {
  try {
    const result = await require('./workspaceReset').resetWorkspace(req.saas, req.user.id, req.sessionId, req.body);
    try {
      const io = req.app.get('io');
      if (result.revision > (req.saas.workspace.resetRevision || 0) || req.saas.workspace.resetCleanupPending) {
        io?.to('admin').emit('workspace_data_changed', { dataVersion: result.revision });
        for (const socket of io?.sockets?.sockets?.values?.() || []) socket.disconnect(true);
      }
    } catch {
      // The reset is already committed. Clients also revalidate their sessions.
      console.warn('Workspace reset completed without realtime refresh.');
    }
    res.json(result);
  } catch (error) {
    const code = error.code === 'WORKSPACE_GENERATION_CHANGED' ? 'WORKSPACE_RESET_STALE' :
      (error.status && typeof error.code === 'string' ? error.code : 'WORKSPACE_RESET_FAILED');
    res.status(error.status || 503).json({ code, msg: error.status ? error.message :
      'The studio could not be reset. Refresh to check your studio before trying again.' });
  }
});
router.get('/workspaces', guarded(async (req, res) => {
  const memberships = await models.Membership.find({ accountId: req.saas.account._id, state: 'active' });
  const workspaces = await models.Workspace.find({ _id: { $in: memberships.map(item => item.workspaceId) }, state: 'active' });
  res.json({ ...(offersFree() && { freePlanAvailable: true }), workspaces: workspaces.map(item => service.workspaceView(item, memberships.find(m => String(m.workspaceId) === String(item._id)))), activeWorkspaceId: String(req.saas.workspace._id) });
}));
router.post('/workspaces', authLimit, guarded(async (req, res) => {
  const result = await service.provisionWorkspace(req.saas.account, service.text(req.body.studioName, 'studio name'),
    { freePlan: req.body.freePlan });
  res.status(201).json(await service.issueSession(req.saas.account, result.workspace, result.membership, req));
}));
router.post('/workspaces/:id/switch', guarded(async (req, res) => {
  if (!validId(req.params.id)) throw failure(404, 'Studio unavailable.');
  const membership = await models.Membership.findOne({ accountId: req.saas.account._id, workspaceId: req.params.id, state: 'active' });
  const workspace = membership && await models.Workspace.findOne({ _id: req.params.id, state: 'active' });
  if (!workspace) throw failure(404, 'Studio unavailable.');
  res.json(await service.issueSession(req.saas.account, workspace, membership, req));
}));
// Share only the intended plan and next step with owners, never a provider ID.
function subscriptionCheckout(workspace) {
  if (['active', 'past_due'].includes(workspace.subscriptionStatus)) {
    const status = workspace.subscriptionStatus === 'active' ? 'active' : 'review';
    return workspace.billedPlanId ? { status, billedPlanId: workspace.billedPlanId } : { status };
  }
  if (!isFree(workspace) && !['trialing', 'cancelled', 'expired'].includes(workspace.subscriptionStatus)) return { status: 'review' };
  if (workspace.checkoutState === 'creating') return { status: 'preparing' };
  if (workspace.checkoutState === 'reconcile') return { status: 'review' };
  if (workspace.pendingSubscriptionId && workspace.pendingPlanId) {
    return { status: 'pending', planId: workspace.pendingPlanId };
  }
  if (workspace.checkoutState || workspace.pendingSubscriptionId || workspace.pendingPlanId) return { status: 'review' };
  return null;
}
router.get('/workspace/records', guarded(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await require('./recordLimits').usage(req));
}));
router.get('/workspace', guarded(async (req, res) => {
  const { workspace, membership } = req.saas;
  if (!req.saas.account.frozen) await service.expireInvitations(workspace._id);
  const members = await models.Membership.find({ workspaceId: workspace._id, state: 'active' });
  const accounts = await models.Account.find({ _id: { $in: members.map(item => item.accountId) } });
  const invitations = membership.role === 'owner' ? await models.Invitation.find({ workspaceId: workspace._id, state: 'pending', expiresAt: { $gt: new Date() } }) : [];
  const checkout = membership.role === 'owner' && subscriptionCheckout(workspace);
  const catalog = checkout ? ownerPlans(workspace, checkout) : plans(process.env, workspace);
  const upgrade = membership.role === 'owner' && renewalUpgrade.upgradeView(workspace);
  const upgradeEligible = membership.role === 'owner' && !req.saas.account.frozen && renewalUpgrade.upgradeEligible(workspace);
  res.json({ workspace: service.workspaceView(workspace, membership), role: membership.role,
    members: members.map(member => { const account = accounts.find(item => String(item._id) === String(member.accountId)); return { id: String(member._id), email: account?.email, firstName: account?.firstName, lastName: account?.lastName, role: member.role }; }),
    invitations: invitations.map(item => ({ id: String(item._id), email: item.email, role: item.role, expiresAt: item.expiresAt })),
    seats: { used: members.length, reserved: invitations.length, limit: planLimits(workspace).seatLimit }, plans: catalog,
    billing: { provider: 'razorpay', mode: subscriptionBilling().mode, configured: catalog.some(item => item.configured),
      ...(checkout ? { checkout } : {}),
      ...(upgrade ? { upgrade } : {}),
      ...(upgradeEligible ? { upgradeEligible: true } : {}) } });
}));
router.post('/invitations', owner, guarded(async (req, res) => {
  const { workspace, account } = req.saas, email = service.emailOf(req.body.email), role = req.body.role;
  let origin;
  try { origin = new URL(process.env.FRONTEND_URL); if (origin.username || origin.password || (origin.protocol !== 'https:' && !(process.env.NODE_ENV !== 'production' && ['localhost', '127.0.0.1'].includes(origin.hostname)))) throw new Error(); }
  catch { throw failure(503, 'Configure a valid frontend URL before sharing invitations.'); }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !['admin', 'staff'].includes(role)) throw failure(400, 'Enter a valid email and team role.');
  if (!['active', 'trialing'].includes(accessStatus(workspace))) throw failure(402, 'Renew your subscription before inviting team members.');
  await service.expireInvitations(workspace._id);
  const token = crypto.randomBytes(32).toString('hex');
  const invite = await mongoose.connection.transaction(async session => {
    const memberAccount = await models.Account.findOne({ email }).session(session);
    if (memberAccount && await models.Membership.exists({ workspaceId: workspace._id, accountId: memberAccount._id, state: 'active' }).session(session))
      throw failure(409, 'This person is already a member.');
    const reserved = await models.Workspace.findOneAndUpdate(
      { _id: workspace._id, planId: workspace.planId, state: 'active', $or: accessFilter(),
        seatsReserved: { $lt: planLimits(workspace).seatLimit }, $expr: { $lt: ['$seatsReserved', '$seatLimit'] } },
      { $inc: { seatsReserved: 1 } }, { session });
    if (!reserved) throw failure(409, 'Your plan has no available team seats. Cancel an invitation or check your subscription.');
    const [created] = await models.Invitation.create([{ workspaceId: workspace._id, email, role, tokenHash: digest(token),
      expiresAt: new Date(Date.now() + 7 * 86400000), invitedBy: account._id }], { session });
    return created;
  });
  res.status(201).json({ invitation: { id: String(invite._id), email, role, expiresAt: invite.expiresAt }, acceptUrl: new URL('/join/' + token, origin.origin).href });
}));
router.delete('/invitations/:id', owner, guarded(async (req, res) => {
  if (!validId(req.params.id)) throw failure(404, 'Invitation unavailable.');
  const cancelled = await service.releaseInvitation({ _id: req.params.id, workspaceId: req.saas.workspace._id, state: 'pending' }, 'cancelled');
  if (!cancelled) throw failure(404, 'Invitation unavailable.');
  res.json({ success: true });
}));
router.route('/members/:id/permissions')
  .all(owner, (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); })
  .get(guarded(async (req, res) => res.json(await require('./memberPermissions').getPermissions(req))))
  .patch(guarded(async (req, res) => res.json(await require('./memberPermissions').savePermissions(req))));
router.patch('/members/:id', owner, guarded(async (req, res) => {
  if (!validId(req.params.id) || !['admin', 'staff', 'removed'].includes(req.body.role)) throw failure(400, 'Choose a valid member and role.');
  const removed = req.body.role === 'removed';
  await mongoose.connection.transaction(async session => {
    const filter = { _id: req.params.id, workspaceId: req.saas.workspace._id, state: 'active', role: { $ne: 'owner' } };
    const member = await models.Membership.findOne(filter).session(session);
    if (!member) throw failure(404, 'This team member cannot be changed.');
    const changed = await models.Membership.updateOne(filter, { $set: removed ? { state: 'removed' } : { role: req.body.role } }, { session });
    if (changed.modifiedCount) {
      await runInWorkspace(req.saas.workspace, () => require('../models/AdminSession').updateMany(
        { user: member.localUserId, revokedAt: null }, { $set: { revokedAt: new Date() } }, { session }));
      if (removed) await service.releaseSeat(req.saas.workspace._id, session);
    }
  });
  res.json({ success: true });
}));
router.get('/billing/upgrade', owner, guarded(async (req, res) => {
  if (req.saas.account.frozen) throw failure(403, 'This account has read-only access.');
  res.set('Cache-Control', 'no-store');
  res.json(await renewalUpgrade.upgradeQuote(req.saas.workspace, req.query?.planId, process.env, req.query?.timing));
}));
router.post('/billing/upgrade', owner, guarded(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await renewalUpgrade.startUpgrade(req.saas.workspace, req.saas.account, req.body || {}));
}));
router.post('/billing/upgrade/status', owner, guarded(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await renewalUpgrade.upgradeStatus(req.saas.workspace, req.saas.account));
}));
router.post('/billing/checkout', owner, guarded(async (req, res) => {
  const workspace = req.saas.workspace;
  const { mode, checkoutReady } = subscriptionBilling();
  if (!checkoutReady) throw failure(503, 'Razorpay subscription checkout is not configured.');
  const { planId, mode: expectedMode, monthlyAmount } = req.body || {};
  if (expectedMode !== undefined && expectedMode !== mode) throw failure(409, 'The checkout mode changed. Refresh your plan before continuing.');
  if (workspace.pendingUpgrade) throw failure(409, 'Check the scheduled upgrade before starting another checkout.');
  const checkout = subscriptionCheckout(workspace);
  if (checkout?.status === 'active') throw failure(409, 'Your subscription is already active. Contact support to change plans.');
  if (checkout?.status === 'preparing') throw failure(409, 'A subscription checkout is being prepared. Refresh your plan shortly.');
  if (checkout?.status === 'review') throw failure(409, 'Contact support to check your subscription before starting another payment.');
  if (checkout?.status === 'pending' && checkout.planId !== planId) {
    throw failure(409, 'Complete or cancel your existing pending subscription before choosing another plan.');
  }
  const plan = await billing.approvedPlan(planId, process.env, billing.pendingPlanApproval(workspace), { workspace });
  if (monthlyAmount !== undefined && monthlyAmount !== plan.monthlyAmount) throw failure(409, 'The checkout price differs from the displayed plan. Refresh your plan or contact support.');
  if (workspace.razorpaySubscriptionId) {
    const previous = await billing.razorpay('subscriptions/' + workspace.razorpaySubscriptionId);
    if (!['cancelled', 'completed', 'expired'].includes(previous.status)) throw failure(409, 'An existing recurring subscription must be cancelled or reconciled before starting another. Contact support to change plans.');
  }
  if (workspace.seatsReserved > plan.seatLimit) throw failure(409, 'Remove extra seats before choosing this plan.');
  let subscription;
  if (workspace.pendingSubscriptionId) {
    subscription = await billing.razorpay('subscriptions/' + workspace.pendingSubscriptionId);
    if (!billing.matchesSubscription(subscription, workspace.pendingSubscriptionId, plan.providerId, workspace._id)) {
      throw failure(409, 'The previous checkout does not match the saved studio plan. Contact support to reconcile it.');
    }
    if (['cancelled', 'completed', 'expired'].includes(subscription.status)) {
      await models.Workspace.updateOne({ _id: workspace._id, pendingSubscriptionId: subscription.id }, { $unset: billing.pendingCheckoutFields });
      throw failure(409, 'The previous checkout has ended and was cleared. Choose your plan again.');
    }
    if (subscription.status !== 'created') throw failure(409, 'Your previous checkout is being processed. Refresh your subscription status before retrying.');
    if (!billing.matchesCheckoutTerms(subscription)) throw failure(409, 'The checkout terms changed. Contact support before continuing.');
  } else {
    // Atomic lease protects repeated/concurrent checkout requests; no unbounded duplicate mandates.
    const leased = await models.Workspace.findOneAndUpdate({
      _id: workspace._id, subscriptionStatus: workspace.subscriptionStatus,
      planId: workspace.planId, seatsReserved: { $lte: plan.seatLimit },
      razorpaySubscriptionId: workspace.razorpaySubscriptionId || { $exists: false },
      pendingSubscriptionId: { $exists: false }, checkoutState: { $exists: false },
    }, { $set: { checkoutState: 'creating', checkoutRequestedAt: new Date() } }, { new: true });
    if (!leased) throw failure(409, 'The studio plan, seat count or checkout changed. Refresh before continuing.');
    try {
      subscription = await billing.razorpay('subscriptions', { method: 'POST', body: { plan_id: plan.providerId, total_count: billing.billingCycles, quantity: 1, customer_notify: 1, notes: { workspaceId: String(workspace._id), planId: plan.id } } });
      if (subscription.status !== 'created' || !billing.matchesCheckoutTerms(subscription) || !/^sub_[A-Za-z0-9]+$/.test(subscription.id || '') ||
          !billing.matchesSubscription(subscription, subscription.id, plan.providerId, workspace._id)) {
        throw failure(502, 'The payment provider returned an unexpected subscription. Contact support before retrying.');
      }
      const saved = await models.Workspace.updateOne({ _id: workspace._id, checkoutState: 'creating' }, { $set: {
        pendingSubscriptionId: subscription.id, pendingPlanId: plan.id,
        pendingRazorpayPlanId: plan.providerId, pendingRazorpayPlanAmountPaise: plan.monthlyAmount * 100,
        checkoutState: 'pending',
      } });
      if (!saved.matchedCount) throw failure(409, 'The subscription could not be saved. Refresh your plan before continuing.');
    } catch (error) {
      // An ambiguous provider timeout must be reconciled before another mandate is created.
      await models.Workspace.updateOne({ _id: workspace._id, checkoutState: 'creating' }, { $set: { checkoutState: 'reconcile' } }).catch(() => {});
      throw error;
    }
  }
  res.json({ subscriptionId: subscription.id, mode, keyId: process.env.RAZORPAY_KEY_ID, studioName: workspace.name, email: req.saas.account.email,
    monthlyAmount: plan.monthlyAmount, currency: 'INR', billingCycles: subscription.total_count });
}));
// Recover a missed browser callback or webhook without opening another checkout.
// Use only the authenticated workspace's saved reference and provider-side state.
router.post('/billing/refresh', owner, guarded(async (req, res) => {
  const { workspace, account } = req.saas;
  if (account.frozen) throw failure(403, 'This account has read-only access.');
  const { apiReady, mode } = subscriptionBilling();
  if (!apiReady) throw failure(503, 'Razorpay subscription verification is not configured.');
  const checkout = subscriptionCheckout(workspace);
  if (checkout?.status !== 'pending' || req.body?.mode !== mode || req.body?.planId !== checkout.planId)
    throw failure(409, 'The checkout changed. Refresh your plan before checking again.');
  res.json(await billing.refreshSubscription(workspace, workspace.pendingSubscriptionId, { pendingOnly: true }));
}));
router.post('/billing/verify', owner, guarded(async (req, res) => {
  if (!subscriptionBilling().apiReady) throw failure(503, 'Razorpay subscription verification is not configured.');
  const { razorpay_subscription_id: reportedId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body || {};
  const { workspace } = req.saas;
  // Sign only a reference recorded for this workspace, including when the
  // activation webhook has already promoted the pending subscription.
  const subscriptionId = [workspace.pendingSubscriptionId, workspace.razorpaySubscriptionId].find(id => id === reportedId);
  if (typeof paymentId !== 'string' || !/^pay_[A-Za-z0-9]+$/.test(paymentId) || !/^sub_[A-Za-z0-9]+$/.test(subscriptionId || '') ||
      !billing.validSignature(signature, billing.paymentSignature(paymentId, subscriptionId, process.env.RAZORPAY_KEY_SECRET))) {
    throw failure(400, 'Payment verification failed. Refresh your plan before attempting another payment.');
  }
  res.json(await billing.refreshSubscription(workspace, subscriptionId));
}));
module.exports = router;
module.exports.legacyLogin = guarded((req, res, next) => login(req, res, next, { legacyFallback: true }));
module.exports.authLimit = authLimit;
