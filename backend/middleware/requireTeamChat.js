const { currentWorkspace } = require('../saas/tenantContext');
const { hasModule } = require('../utils/moduleAccess');

// Mounted after auth and requireAdmin. The legacy installation and public
// client links must never select a team channel, even in a shared deployment.
module.exports = function requireTeamChat(req, res, next) {
  res.set('Cache-Control', 'private, no-store');
  const workspace = currentWorkspace();
  const { membership, decoded } = req.saas || {};
  if (!workspace || !membership || membership.state !== 'active' ||
      workspace._id !== String(membership.workspaceId) ||
      req.user.id !== String(membership.localUserId) ||
      !req.sessionId || req.sessionId !== decoded?.sid || !hasModule(req.user, 'teamChat')) {
    return res.status(403).json({ msg: 'Team chat requires access to this workspace.' });
  }
  return next();
};
