import { canAccessStudioPath, hasModuleAccess } from './moduleAccess.js';

export function isWorkspaceAccountFrozen(user) {
  return Boolean(user?.workspace && user.frozen === true && !user.isPreview);
}

export function isWorkspaceSubscriptionReadOnly(workspace, now = Date.now()) {
  const status = workspace?.subscriptionStatus || workspace?.status;
  if (status === 'free' && workspace?.planId === 'free' && workspace.planEdition === 'growth') return false;
  return Boolean(status && status !== 'active' &&
    (status !== 'trialing' || !(new Date(workspace.trialEndsAt).getTime() > now)));
}

// For creating and editing studio records. Destructive actions and account
// settings have their own endpoint-specific rules. The API remains authoritative.
export function canWriteWorkspaceModule(user, module, now = Date.now()) {
  if (isWorkspaceAccountFrozen(user) || !hasModuleAccess(user, module)) return false;
  if (module === 'teamChat' && !canAccessStudioPath(user, '/admin/team-chat')) return false;
  const workspace = user.workspace;
  const role = user.workspaceRole || workspace?.role;
  if (!workspace && !role) return true; // Existing single-studio accounts.
  if (workspace?.state && workspace.state !== 'active') return false;
  if (isWorkspaceSubscriptionReadOnly(workspace, now)) return false;
  if (role === 'owner' || role === 'admin') return true;
  return role === 'staff' && ['calendar', 'production', 'crew', 'support', 'teamChat'].includes(module);
}

export function canDeleteWorkspaceModule(user, module, now = Date.now()) {
  return user?.role === 'admin' && canWriteWorkspaceModule(user, module, now) &&
    (user.workspaceRole || user.workspace?.role) !== 'staff';
}
