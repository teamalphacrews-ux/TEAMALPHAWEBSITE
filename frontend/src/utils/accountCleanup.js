import { draftScope, deviceDrafts } from '../offline/draftVault.js';
import { isCurrentSession, sessionIdentity } from './authSession.js';

const validId = value => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);

// Check both sources of identity. Another tab may have signed in before this
// tab receives the storage event. Never normalize or rewrite that new session.
export function confirmedDeletionScopes(expectedToken, result, current, storage) {
  const user = current?.user;
  if (!expectedToken || current?.token !== expectedToken || user?.role !== 'admin' || user.isPreview ||
    result?.deleted !== true || !validId(result.accountId) || result.accountId !== user.accountId ||
    !Array.isArray(result.scopes)) return null;
  let stored;
  try {
    stored = { token: storage.getItem('token'), user: JSON.parse(storage.getItem('user')) };
  } catch { return null; }
  if (stored.user?.role !== 'admin' || stored.user.accountId !== result.accountId ||
    !isCurrentSession(sessionIdentity(current), current, stored)) return null;

  const scopes = new Map();
  for (const scope of result.scopes) {
    if (!validId(scope?.userId) || !validId(scope?.workspaceId)) return null;
    const { userId, workspaceId } = scope;
    if (scopes.has(workspaceId) && scopes.get(workspaceId) !== userId) return null;
    scopes.set(workspaceId, userId);
  }
  const studioId = user.workspace?._id || user.workspace?.id, memberId = user._id || user.id;
  if (!validId(studioId) || !validId(memberId) || scopes.get(studioId) !== memberId) return null;
  return scopes;
}

// Only the server-confirmed memberships belong to the deleted account. Other
// accounts may still have encrypted drafts and preferences on this device.
export async function clearAccountStorage(scopes, storage, purgeDrafts = deviceDrafts.purge, tabStorage = () => sessionStorage) {
  const keys = new Set(['token', 'user']);
  const members = new Set(scopes.values());
  const drafts = [];
  for (const [workspaceId, userId] of scopes) {
    const scope = draftScope({ id: userId, workspace: workspaceId });
    if (!scope) continue; // A blank scope would purge every account's drafts.
    drafts.push(scope);
    keys.add('studio-native-push-enabled:' + scope);
    keys.add('studioxos-pinned-projects:' + workspaceId + ':' + userId);
    // StudioProjects also used an empty workspace slot for workspace.id.
    keys.add('studioxos-pinned-projects::' + userId);
    for (const prefix of ['studio-data-epoch:', 'teamalpha-notification-alerts:', 'teamalpha-sidebar-compact:',
      'studioxos-task-view:', 'studioxos-project-view:', 'gallery_unlocked_', 'gallery_id_']) keys.add(prefix + userId);
  }

  let complete = true;
  for (const key of keys) {
    try { storage.removeItem(key); } catch { complete = false; }
  }
  try {
    for (let index = storage.length - 1; index >= 0; index--) {
      const key = storage.key(index);
      if (key?.startsWith('teamalpha-studio-preferences:') && members.has(key.split(':')[1])) storage.removeItem(key);
    }
  } catch { complete = false; }
  try {
    const tab = tabStorage();
    for (let index = tab.length - 1; index >= 0; index--) {
      const key = tab.key(index);
      const member = /^studio-os:wabb-attempt:\["([a-f\d]{24})",/i.exec(key)?.[1];
      if (members.has(member)) tab.removeItem(key);
    }
    tab.removeItem('studio-os-login-welcome');
  } catch { complete = false; }
  const results = await Promise.allSettled(drafts.map(async scope => purgeDrafts(scope)));
  return complete && results.every(result => result.status === 'fulfilled');
}
