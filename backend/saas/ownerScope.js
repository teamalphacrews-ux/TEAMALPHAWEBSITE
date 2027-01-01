const { currentWorkspace } = require('./tenantContext');
const { failure } = require('./access');

// Account-level preferences require the current workspace owner's interactive session.
function ownerScope({ saas, user, sessionId, params }) {
  const { membership, workspace, account, decoded } = saas;
  const id = String(workspace._id);
  if (!sessionId || sessionId !== decoded.sid || user.studioOwner !== true ||
      membership.state !== 'active' || membership.role !== 'owner' ||
      String(membership.localUserId) !== user.id || String(membership.workspaceId) !== id ||
      String(membership.accountId) !== String(account._id) ||
      String(workspace.ownerAccountId) !== String(account._id) ||
      currentWorkspace()?._id !== id || id !== params.workspaceId)
    throw failure(403, 'Only the signed-in owner of this studio can manage these settings.');
  return { _id: workspace._id, ownerAccountId: account._id, state: 'active' };
}

module.exports = ownerScope;
