const { isDeepStrictEqual } = require('node:util');
const { connection } = require('mongoose');
const { Account, Membership, Workspace } = require('./models');
const { failure, validId } = require('./access');
const { currentWorkspace } = require('./tenantContext');
const { assertFeature } = require('./entitlements');
const { accessFilter, accessStatus } = require('./plans');
const { MODULE_IDS, parseModuleAccess, accessFor } = require('../utils/moduleAccess');
const User = require('../models/User');
const AdminSession = require('../models/AdminSession');

// The restricted overview is automatic. Team management, full activity,
// WhatsApp and galleries are not independently grantable in SaaS.
const assignable = new Set(['enquiries', 'projects', 'quotations', 'invoices', 'finance', 'contacts',
  'calendar', 'crew', 'production', 'support', 'email', 'settings', 'data', 'integrations', 'teamChat']);
const modules = MODULE_IDS.filter(id => assignable.has(id));
const unavailable = () => failure(404, 'This team member is unavailable.');

async function target(req, session = null) {
  const { account, membership, workspace, decoded } = req.saas;
  const workspaceId = currentWorkspace()?._id;
  if (!workspaceId || workspaceId !== String(workspace._id) || membership.role !== 'owner' ||
      !req.sessionId || req.sessionId !== decoded.sid || req.user?.role !== 'admin' ||
      req.user.id !== String(membership.localUserId) || String(account._id) !== String(workspace.ownerAccountId))
    throw failure(403, 'Only the studio owner can change team permissions.');
  if (!validId(req.params.id)) throw unavailable();
  const studio = await Workspace.findOne({ _id: workspaceId, ownerAccountId: account._id, state: 'active' })
    .select('state planId subscriptionStatus trialEndsAt bonusUntil').session(session).lean();
  if (!studio || !await Membership.exists({ _id: membership._id, workspaceId, role: 'owner', state: 'active',
    accountId: account._id, localUserId: req.user.id }).session(session))
    throw failure(403, 'This studio owner session is no longer available.');
  assertFeature(studio, 'staffPermissions');
  if (!['active', 'trialing'].includes(accessStatus(studio)))
    throw failure(402, 'Renew your subscription before managing team permissions.');

  const member = await Membership.findOne({ _id: req.params.id, workspaceId, state: 'active',
    role: { $in: ['admin', 'staff'] }, accountId: { $ne: account._id }, localUserId: { $ne: req.user.id } })
    .session(session).lean();
  if (!member) throw unavailable();
  const person = await Account.findOne({ _id: member.accountId, state: 'active' }).select('email').session(session).lean();
  if (!person) throw unavailable();
  const user = await User.findOne({ _id: member.localUserId, email: person.email, role: 'admin',
    studioOwner: { $ne: true }, accountDisabled: { $ne: true } }).select('role moduleAccess').session(session).lean();
  if (!user) throw unavailable();
  return { member, studio, moduleAccess: accessFor(user) };
}

async function getPermissions(req) {
  const { moduleAccess } = await target(req);
  return { modules, moduleAccess };
}

async function savePermissions(req) {
  const { body } = req;
  if (!body || !Object.hasOwn(body, 'moduleAccess') || Object.keys(body).length !== 1)
    throw failure(400, 'Choose module access only.');
  const moduleAccess = parseModuleAccess(body.moduleAccess);
  if (moduleAccess?.some(id => !modules.includes(id))) throw failure(400, 'Choose available studio modules.');
  const changedUser = await connection.transaction(async session => {
    const { member, studio, moduleAccess: before } = await target(req, session);
    if (isDeepStrictEqual(before, moduleAccess)) return null;

    // Serialize with device admission and concurrent plan or membership changes.
    const locked = await Workspace.updateOne({ _id: studio._id, planId: studio.planId, state: 'active', $or: accessFilter() },
      { $inc: { deviceSessionRevision: 1 } }, { session, timestamps: false });
    if (!locked.matchedCount) throw failure(409, 'Studio access changed. Refresh and try again.');
    const active = await Membership.updateOne({
      _id: member._id, workspaceId: studio._id, state: 'active', role: member.role, localUserId: member.localUserId,
    }, { $currentDate: { updatedAt: true } }, { session, timestamps: false });
    if (!active.matchedCount) throw unavailable();
    const user = member.localUserId;
    const result = await User.updateOne({ _id: user, role: 'admin', studioOwner: { $ne: true }, accountDisabled: { $ne: true } },
      { $set: { moduleAccess }, $inc: { sessionVersion: 1 } }, { session, runValidators: true });
    if (!result.matchedCount) throw unavailable();
    await AdminSession.updateMany({ user, revokedAt: null }, { $set: { revokedAt: new Date() } }, { session });
    return String(user);
  });
  if (changedUser) {
    // The server exposes only the current workspace's socket namespace here.
    for (const socket of req.app.get('io')?.sockets?.sockets?.values() || []) {
      if (String(socket.user?.id) === changedUser) socket.disconnect(true);
    }
  }
  return { modules, moduleAccess };
}

module.exports = { getPermissions, savePermissions };
