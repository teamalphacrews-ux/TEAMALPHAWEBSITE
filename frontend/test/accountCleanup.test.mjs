import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmedDeletionScopes, clearAccountStorage } from '../src/utils/accountCleanup.js';
import { verifyStoredSession } from '../src/utils/authSession.js';
import { createDraftVault, draftScope } from '../src/offline/draftVault.js';

const accountId = 'a'.repeat(24), userId = 'b'.repeat(24), workspaceId = 'c'.repeat(24);
const second = { workspaceId: 'd'.repeat(24), userId: 'e'.repeat(24) };
const otherId = 'f'.repeat(24);
const user = { id: userId, role: 'admin', accountId, workspace: { id: workspaceId } };
const session = { token: 'test-session', user };
const result = { deleted: true, accountId, scopes: [{ workspaceId, userId }, second] };
function storage(values = {}) {
  const items = new Map(Object.entries(values));
  return {
    get length() { return items.size; },
    key: index => [...items.keys()][index],
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, value),
    removeItem: key => items.delete(key),
  };
}
const signedIn = (member = user) => storage({ token: session.token, user: JSON.stringify(member) });

test('older sign-ins acquire the verified account ID and cannot silently change accounts', async () => {
  const fetcher = async () => ({ ok: true, status: 200, json: async () => ({ ...user, workspace: { id: workspaceId, setupRequired: false } }) });
  const old = { ...session, user: { ...user, accountId: undefined } };
  const refreshed = await verifyStoredSession(old, { fetcher });
  assert.equal(refreshed.user.accountId, accountId);
  const mismatch = await verifyStoredSession({ ...session, user: { ...user, accountId: otherId } }, { fetcher });
  assert.equal(mismatch.status, 'expired');
});

test('only confirmation for the same token, global account and studio member can start cleanup', () => {
  const local = signedIn();
  const confirm = response => confirmedDeletionScopes(session.token, response, session, local);
  assert.deepEqual([...confirm(result)], [[workspaceId, userId], [second.workspaceId, second.userId]]);
  for (const value of [null, {}, { ...result, deleted: 'true' }, { ...result, accountId: otherId },
    ...[null, [], [second], [null], [{ workspaceId, userId: otherId }], [...result.scopes, { workspaceId, userId: otherId }],
      [...result.scopes, { workspaceId: '', userId }], [...result.scopes, { workspaceId, userId: null }]].map(scopes => ({ ...result, scopes }))]) {
    assert.equal(confirm(value), null);
  }
  assert.equal(confirmedDeletionScopes('old-token', result, session, local), null);
  for (const member of [{ ...user, isPreview: true }, { ...user, id: otherId }, { ...user, accountId: otherId },
    { ...user, role: 'client' }, { ...user, workspace: { id: otherId } }]) {
    assert.equal(confirmedDeletionScopes(session.token, result, session, signedIn(member)), null);
    assert.equal(confirmedDeletionScopes(session.token, result, { ...session, user: member }, signedIn(member)), null);
  }
  local.setItem('token', 'replacement');
  assert.equal(confirm(result), null);
  assert.equal(local.getItem('token'), 'replacement');
  assert.equal(local.getItem('user'), JSON.stringify(user));
});

test('deletion clears only the confirmed memberships and their draft encryption keys', async () => {
  const local = signedIn(), tab = storage();
  const scopes = confirmedDeletionScopes(session.token, result, session, local);
  const records = new Map();
  const vault = createDraftVault({ adapter: {
    get: key => records.get(key), set: (key, value) => records.set(key, value),
    list: () => [...records.values()], delete: key => records.delete(key),
  } });
  const own = draftScope(user), another = second.userId + ':' + second.workspaceId, unrelated = otherId + ':' + workspaceId;
  for (const scope of [own, another, unrelated]) {
    await vault.save(scope, 'quotation', 'new', { clientName: 'Example' });
    const [member, studio] = scope.split(':');
    for (const key of ['studio-data-epoch:' + member, 'teamalpha-studio-preferences:' + member,
      'teamalpha-studio-preferences:' + member + ':epoch-2:pending', 'studio-native-push-enabled:' + scope,
      'studioxos-pinned-projects:' + studio + ':' + member, 'studioxos-pinned-projects::' + member,
      'teamalpha-notification-alerts:' + member]) local.setItem(key, 'saved');
    tab.setItem('studio-os:wabb-attempt:' + JSON.stringify([member, '', '']), 'saved');
  }
  const cleanup = clearAccountStorage(scopes, local, vault.purge, () => tab);
  assert.equal(local.getItem('token'), null);
  assert.equal(local.getItem('user'), null);
  local.setItem('token', 'new-sign-in');
  assert.equal(await cleanup, true);
  assert.equal(local.getItem('token'), 'new-sign-in');
  assert.equal(local.length, 8);
  for (let index = 0; index < local.length; index++) assert.ok(local.key(index) === 'token' || local.key(index).includes(otherId));
  assert.equal(tab.length, 1);
  assert.ok(tab.key(0).includes(otherId));
  assert.deepEqual([...records.keys()], [unrelated + ':key', unrelated + ':draft:quotation:new']);
  assert.equal((await vault.read(unrelated, 'quotation')).value.clientName, 'Example');
});

test('device storage errors are reported after sign-out and all scopes are attempted', async () => {
  const local = signedIn(), scopes = confirmedDeletionScopes(session.token, result, session, local);
  const purged = [];
  const success = await clearAccountStorage(scopes, local, scope => {
    purged.push(scope);
    if (scope === draftScope(user)) throw new Error('IndexedDB unavailable');
  }, () => storage());
  assert.equal(success, false);
  assert.deepEqual(purged, [draftScope(user), second.userId + ':' + second.workspaceId]);
  assert.equal(local.length, 0);
});
