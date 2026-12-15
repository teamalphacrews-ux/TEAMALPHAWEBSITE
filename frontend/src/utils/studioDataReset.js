import { workspaceId } from '../saas/workspaceValues.js';

// The personal workspace's encrypted recovery flow keeps its own confirmation.
export const STUDIO_RESET_CONFIRMATION = 'RESET';
const phases = new Set(['idle', 'cleanup', 'complete']);
const validRevision = value => Number.isSafeInteger(value) && value >= 0;
const uncertainReaders = 'WORKSPACE_UNCERTAIN_READERS';

export function canResetStudioData(user) {
  return Boolean(workspaceId(user?.workspace)) && user.workspaceRole === 'owner' &&
    user.workspace.setupRequired !== true && user.isPreview !== true;
}

export function readStudioResetStatus(value, studioId) {
  if (!value || value.workspaceId !== studioId || !validRevision(value.revision) ||
    typeof value.eligible !== 'boolean' || !phases.has(value.phase)) {
    throw new Error('Reset status could not be verified for this studio. Check again before continuing.');
  }
  if (value.code === uncertainReaders || value.code === 'WORKSPACE_BUSY') return { ...value, eligible: false };
  return value;
}

export function canDownloadStudioBackup(status) {
  return (status?.phase === 'idle' || status?.phase === 'complete') &&
    (status.eligible === true || status.code === uncertainReaders);
}

// Use client-safe explanations for known server failures. A delayed response
// alone cannot establish whether the studio data has already been cleared.
export function studioResetIssue(issue, phase) {
  switch (issue?.code) {
    case uncertainReaders:
      return (phase === 'cleanup' ? 'Reset cleanup is blocked.' : 'Studio reset is blocked.') +
        ' An earlier operation may still be running. Check reset status again shortly. If it stays blocked, contact Studio X OS support.';
    case 'WORKSPACE_RESET_CLEANUP_PENDING':
      return 'Studio records were cleared. Check reset status to finish removing managed uploads.';
    case 'WORKSPACE_RESET_ASSET_CONFIGURATION_REQUIRED':
      return 'Contact Studio X OS support to reconnect the original upload storage before resetting this studio.';
    case 'WORKSPACE_RESET_ASSET_UNAVAILABLE':
      return 'The studio could not verify its hosted uploads. Check reset status before trying again.';
    case 'WORKSPACE_GATE_UNAVAILABLE':
      return 'Studio safety checks are temporarily unavailable. Check reset status again shortly.';
    case 'WORKSPACE_BUSY':
      return 'Another studio operation is in progress. Wait for it to finish, then check reset status.';
    default:
      if (issue?.eligible === false) return issue.msg || 'Studio reset is unavailable. Check your sign-in and try again.';
      if (issue?.status < 500 && issue.message) return issue.message;
      return 'The reset result could not be verified. Check reset status before trying again.';
  }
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
