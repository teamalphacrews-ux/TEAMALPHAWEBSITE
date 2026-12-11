import { workspaceId } from '../saas/workspaceValues.js';

// The personal workspace's encrypted recovery flow keeps its own confirmation.
export const STUDIO_RESET_CONFIRMATION = 'RESET';
const phases = new Set(['idle', 'cleanup', 'complete']);
const validRevision = value => Number.isSafeInteger(value) && value >= 0;

export function canResetStudioData(user) {
  return Boolean(workspaceId(user?.workspace)) && user.workspaceRole === 'owner' &&
    user.workspace.setupRequired !== true && user.isPreview !== true;
}

export function readStudioResetStatus(value, studioId) {
  if (!value || value.workspaceId !== studioId || !validRevision(value.revision) ||
    typeof value.eligible !== 'boolean' || !phases.has(value.phase)) {
    throw new Error('Reset status could not be verified for this studio. Check again before continuing.');
  }
  return value;
}

export function canConfirmStudioReset({ status, confirmation, busy }) {
  return status?.eligible === true && phases.has(status.phase) &&
    validRevision(status.revision) && confirmation === STUDIO_RESET_CONFIRMATION && !busy;
}

export function resetRevisionCompleted(latest, previous) {
  return Boolean(previous && latest?.workspaceId === previous.workspaceId && latest.phase === 'complete' &&
    validRevision(latest.revision) && (previous.phase === 'cleanup'
      ? latest.revision >= previous.revision : latest.revision > previous.revision));
}

export function verifyStudioResetResult(result, previous) {
  if (result?.success !== true || result.setupRequired !== false || !resetRevisionCompleted(result, previous)) {
    throw new Error('The studio did not confirm a completed reset. Check reset status before trying again.');
  }
  return result;
}

export function assertStudioResetSession({ token, studioId }, storage) {
  let user;
  try { user = JSON.parse(storage.getItem('user') || 'null'); } catch { /* Fail closed below. */ }
  if (!token || storage.getItem('token') !== token || workspaceId(user?.workspace) !== studioId || !canResetStudioData(user)) {
    throw Object.assign(new Error('Your active studio or access changed. Close this review and sign in to the studio you want to reset.'), { code: 'WORKSPACE_RESET_CONTEXT_CHANGED' });
  }
}

export const studioResetNoticeKey = studioId => 'studio-data-reset-complete:' + studioId;
export function resetCompletionNotice(result) {
  const count = result?.untrackedHostedAssets;
  return { workspaceId: result.workspaceId, revision: result.revision,
    untrackedHostedAssets: Number.isSafeInteger(count) && count > 0 ? count : 0 };
}
