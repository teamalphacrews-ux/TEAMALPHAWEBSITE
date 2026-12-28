import { workspaceId } from '../saas/workspaceValues.js';
import { hasFullModuleAccess } from './moduleAccess.js';
import { canWriteWorkspaceModule } from './workspaceActions.js';

export function firstBookingGuideKey(user) {
  const studio = workspaceId(user?.workspace);
  const account = workspaceId({ id: user?.accountId });
  if (!studio || !account || user.isPreview || user.workspace.setupRequired ||
      user.role !== 'admin' || user.workspaceRole !== 'owner' || !hasFullModuleAccess(user) ||
      !['enquiries', 'quotations', 'calendar'].every(module => canWriteWorkspaceModule(user, module))) return '';
  return 'studioxos.first-booking:' + studio + ':' + account;
}

export function guideDismissed(key) {
  try { return localStorage.getItem(key) === 'hidden'; }
  catch { return false; }
}
