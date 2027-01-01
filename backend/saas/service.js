const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const models = require('./models');
const { runInWorkspace, workspaceDatabase, currentWorkspace } = require('./tenantContext');
const { freeSelection } = require('./growthPlans');
const { TRIAL_DAYS, plans } = require('./plans');
const { failure } = require('./access');
const archiveGate = require('../services/studioArchiveGate');
const MAX_OWNED_WORKSPACES = 5;
const PROVISIONING_WINDOW_MS = 10 * 60 * 1000;
const emailOf = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
function text(value, name, max = 120) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max || /[\u0000-\u001f]/.test(value)) throw failure(400, `Enter a valid ${name}.`);
  return value.trim();
}
function validatePassword(password, { fresh = false } = {}) {
  if (typeof password !== 'string' || !password || Buffer.byteLength(password) > 72 || (fresh && password.length < 12)) throw failure(400, fresh ? 'Use a password of 12 characters or more, up to 72 bytes.' : 'Enter your Studio OS password.');
}
function credentials(body, options) {
  const email = emailOf(body.email), password = body.password;
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw failure(400, 'Enter a valid email address.');
  validatePassword(password, options);
  return { email, password };
}
async function authenticateAccount(body, { create = false } = {}) {
  const { email, password } = credentials(body);
  let account = await models.Account.findOne({ email }).select('+passwordHash');
  if (account) {
    if (account.state !== 'active' || !await bcrypt.compare(password, account.passwordHash)) throw failure(401, 'Email or password is incorrect.');
    return account;
  }
  if (!create) { await bcrypt.hash(password, 12); throw failure(401, 'Email or password is incorrect.'); }
  credentials(body, { fresh: true });
  const firstName = text(body.firstName, 'first name'), lastName = text(body.lastName || ' ', 'last name');
  try { account = await models.Account.create({ email, firstName, lastName, passwordHash: await bcrypt.hash(password, 12) }); }
  catch (error) { if (error.code === 11000) throw failure(409, 'This account already exists. Sign in and create your studio from the workspace picker.'); throw error; }
  return account;
}
function workspaceView(workspace, membership) {
  return { id: String(workspace._id), name: workspace.name, slug: workspace.slug, role: membership?.role,
    ...(workspace.planEdition && { planEdition: workspace.planEdition }),
    planId: workspace.planId, subscriptionStatus: workspace.subscriptionStatus, status: workspace.subscriptionStatus,
    ...(workspace.bonusUntil && { bonusUntil: workspace.bonusUntil }),
    ...(workspace.bonusQueuedMs > 0 && { queuedDays: Math.ceil(workspace.bonusQueuedMs / 86400000) }),
    trialEndsAt: workspace.trialEndsAt, state: workspace.state, setupRequired: require('./setupAccess').requiresSetup(workspace) };
}
function defaultStudioProfile(name, email) {
  return { key: 'studio', studioName: name, legalName: name,
    email, logoUrl: '/assets/studio-os-mark.svg', profilePhotoUrl: '', coverImage: '', invoicePrefix: 'INV',
    billingDefaults: { ...require('../utils/studioSettings').DEFAULTS.billingDefaults, quotationPrefix: 'Q', invoicePrefix: 'INV' },
    communication: { senderName: name, replyTo: email } };
}
async function localMember(workspace, account, role, session) {
  return runInWorkspace(workspace, () => archiveGate.withShared(async () => {
    const User = require('../models/User');
    let user = await User.findOne({ email: account.email }).session(session || null);
    if (!user) user = await new User({ firstName: account.firstName, lastName: account.lastName, email: account.email,
      // Account credentials are kept only in the global identity store, never in the password vault.
      password: await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 12), role: 'admin', studioOwner: role === 'owner' }).save({ session });
    return user;
  }));
}
async function lockWorkspaceOwnership(accountId, session) {
  // Every concurrent reservation and activation writes the same account row.
  const locked = await models.Account.updateOne({ _id: accountId, state: 'active', frozen: { $ne: true } },
    { $inc: { workspaceProvisionRevision: 1 } }, { session, timestamps: false });
  if (!locked.matchedCount) throw failure(403, 'This account is not available.');
}
async function provisionWorkspace(account, name, { registrationRequestId, freePlan } = {}) {
  const free = freeSelection(freePlan);
  const id = new mongoose.Types.ObjectId(), plan = plans()[0];
  const slugBase = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'studio';
  const workspace = await mongoose.connection.transaction(async session => {
    await lockWorkspaceOwnership(account._id, session);
    const now = Date.now();
    const owned = await models.Membership.countDocuments({ accountId: account._id, role: 'owner', state: 'active' }).session(session);
    const pending = await models.Workspace.countDocuments({
      ownerAccountId: account._id, state: 'provisioning', provisioningExpiresAt: { $gt: new Date(now) },
    }).session(session);
    if (owned + pending >= MAX_OWNED_WORKSPACES) throw failure(409, 'Contact support to create more than five studios.');
    const [reserved] = await models.Workspace.create([{ _id: id, name, slug: `${slugBase}-${String(id).slice(-8)}`,
      databaseName: workspaceDatabase(id), ownerAccountId: account._id, setupStep: 1,
      ...(free ? { planEdition: 'growth', planId: 'free', subscriptionStatus: 'free', seatLimit: 1 }
        : { planId: plan.id, seatLimit: plan.seatLimit, trialEndsAt: new Date(now + TRIAL_DAYS * 86400000) }),
      state: 'provisioning',
      provisioningExpiresAt: new Date(now + PROVISIONING_WINDOW_MS) }], { session });
    return reserved;
  });
  try {
    await runInWorkspace(workspace, async () => {
      // Initialize tenant indexes before admitting members. Partial provisioning never opens access.
      const { ensureWorkspaceModels } = require('./tenantModels').installTenantModels();
      const connection = mongoose.connection.useDb(workspace.databaseName, { useCache: true });
      ensureWorkspaceModels(connection);
      await Promise.all(Object.values(connection.models).map(model => model.init()));
      await archiveGate.withShared(() => require('../models/StudioConfig').create(defaultStudioProfile(name, account.email)));
    });
    const user = await localMember(workspace, account, 'owner');
    return await mongoose.connection.transaction(async session => {
      await lockWorkspaceOwnership(account._id, session);
      if (registrationRequestId) await require('./registrationPolicy').completeRequest(registrationRequestId, session);
      const active = await models.Workspace.findOneAndUpdate(
        { _id: id, state: 'provisioning', provisioningExpiresAt: { $gt: new Date() } },
        { $set: { state: 'active' }, $unset: { provisioningExpiresAt: 1 } }, { new: true, session });
      if (!active) throw failure(409, 'Studio setup expired before it could finish. Start setup again.');
      const [membership] = await models.Membership.create([
        { workspaceId: id, accountId: account._id, localUserId: user._id, role: 'owner' },
      ], { session });
      return { workspace: active, membership };
    });
  } catch (error) {
    await models.Workspace.updateOne({ _id: id, state: 'provisioning' },
      { $set: { state: 'failed' }, $unset: { provisioningExpiresAt: 1 } }).catch(() => {});
    throw error;
  }
}
async function issueSession(account, workspace, membership, req, { accountAuthenticatedAt } = {}) {
  if (account.state !== 'active') throw failure(403, 'This account is not available.');
  if (workspace.state !== 'active' || membership.state !== 'active') throw failure(403, 'This studio is not available.');
  // Workspace switches do not establish fresh provider authentication.
  const accountId = String(account._id);
  const inherited = req?.saas?.decoded?.accountId === accountId ? req.saas.decoded.accountAuthenticatedAt : undefined;
  const verifiedAt = accountAuthenticatedAt ?? inherited;
  return runInWorkspace(workspace, () => archiveGate.withShared(async () => {
    const user = await require('../models/User').findById(membership.localUserId);
    if (!user) throw failure(403, 'Your team account is not available.');
    const credentialVersion = account.credentialVersion ?? 0;
    const sign = (payload, secret, options) => jwt.sign({ ...payload, accountId, credentialVersion, workspaceId: String(workspace._id),
      ...(Number.isSafeInteger(verifiedAt) && verifiedAt > 0 && { accountAuthenticatedAt: verifiedAt }) }, secret, options);
    const token = await require('../services/studioSecurity').openSession(user, req, sign, process.env.JWT_SECRET, { credentialVersion });
    if (req) req.platformAccountId = accountId;
    return { token, user: { id: String(user._id), accountId, firstName: user.firstName, lastName: user.lastName,
      email: account.email, frozen: Boolean(account.frozen), role: 'admin', workspaceDataVersion: user.workspaceDataVersion || 0,
      ...require('../utils/moduleAccess').accessPayload(user), workspaceRole: membership.role, workspace: workspaceView(workspace, membership) } };
  }, { signIn: true }));
}
async function releaseSeat(workspaceId, session) {
  const result = await models.Workspace.updateOne({ _id: workspaceId, seatsReserved: { $gt: 1 } }, { $inc: { seatsReserved: -1 } }, { session });
  if (!result.matchedCount) throw failure(409, 'The seat count requires reconciliation before continuing.');
}
async function releaseInvitation(filter, state) {
  return mongoose.connection.transaction(async session => {
    const changed = await models.Invitation.updateOne(filter, { $set: { state } }, { session });
    if (changed.modifiedCount) await releaseSeat(filter.workspaceId, session);
    return changed.modifiedCount;
  });
}
async function expireInvitations(workspaceId) {
  // Owner navigation stays available while pending upload cleanup forbids
  // unrelated writes. The workspace view already filters expired invites.
  if (currentWorkspace()?.resetCleanupPending) return;
  // Invitations and seats are control-plane models outside the tenant write
  // fence. Promote the scan before changing either, including transaction commit.
  const change = work => currentWorkspace() ? archiveGate.withShared(work) : work();
  const interrupted = await models.Invitation.find({ workspaceId, state: 'accepting', acceptingUntil: { $lte: new Date() } });
  for (const row of interrupted) {
    const account = await models.Account.findOne({ email: row.email });
    const joined = account && await models.Membership.exists({ workspaceId, accountId: account._id, state: 'active' });
    await change(() => models.Invitation.updateOne({ _id: row._id, state: 'accepting', acceptingUntil: { $lte: new Date() } }, { $set: { state: joined ? 'accepted' : 'pending' }, $unset: { acceptingUntil: 1 } }));
  }
  const pending = await models.Invitation.find({ workspaceId, state: 'pending', expiresAt: { $lte: new Date() } }).select('_id');
  for (const row of pending) {
    await change(() => releaseInvitation({ _id: row._id, workspaceId, state: 'pending', expiresAt: { $lte: new Date() } }, 'expired'));
  }
}
module.exports = { emailOf, text, validatePassword, credentials, authenticateAccount, workspaceView, defaultStudioProfile, localMember, lockWorkspaceOwnership, provisionWorkspace, issueSession, expireInvitations, releaseInvitation, releaseSeat };
