const { currentWorkspace } = require('../saas/tenantContext');
const { hasFeature } = require('../saas/entitlements');
const { hasModule } = require('../utils/moduleAccess');

// Return just a local seat ID and display name. Never assign work to a removed,
// frozen, disabled or read-only seat, or to someone without enquiry access.
async function eligibleMembers(session = null) {
  const workspace = currentWorkspace();
  if (!workspace || !hasFeature(workspace, 'team')) return [];
  const { Account, Membership } = require('../saas/models');
  const members = await Membership.find({ workspaceId: workspace._id, state: 'active',
    role: { $in: ['owner','admin'] } }).select('accountId localUserId').session(session).lean();
  const accounts = await Account.distinct('_id', { _id: { $in: members.map(m => m.accountId) },
    state: 'active', frozen: { $ne: true } }).session(session);
  const allowed = new Set(accounts.map(String));
  const users = await require('../models/User').find({
    _id: { $in: members.filter(m => allowed.has(String(m.accountId))).map(m => m.localUserId) },
    role: 'admin', accountDisabled: { $ne: true },
  }).select('firstName lastName role moduleAccess studioOwner').sort({ _id: 1 }).session(session).lean();
  return users.filter(user => hasModule(user, 'enquiries'))
    .map(user => ({ id: String(user._id), name: [user.firstName, user.lastName].filter(Boolean).join(' ') }));
}

async function nextOwner(session) {
  const Form = require('../models/EnquiryForm');
  const form = await Form.findById('studio').select('autoAssign +lastAssignedTo').session(session).lean();
  if (!form?.autoAssign) return null;
  const members = await eligibleMembers(session);
  if (!members.length) return null;
  const last = members.findIndex(member => member.id === String(form.lastAssignedTo));
  const selected = members[(last + 1) % members.length];
  await Form.updateOne({ _id: 'studio' }, { $set: { lastAssignedTo: selected.id } }, { session, timestamps: false });
  return selected.id;
}

module.exports = { eligibleMembers, nextOwner };
