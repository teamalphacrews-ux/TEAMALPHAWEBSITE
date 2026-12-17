import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanSessionToken, draftScopeToPurge, isCurrentSession, sessionIdentity, shouldRedirectExpiredSession, verifyStoredSession } from '../src/utils/authSession.js';
import { canDeleteWorkspaceModule, canWriteWorkspaceModule, isWorkspaceAccountFrozen, isWorkspaceSubscriptionReadOnly } from '../src/utils/workspaceActions.js';

const id = '507f1f77bcf86cd799439011';
const session = { token: 'synthetic-session', user: { id, role: 'admin', firstName: 'Old name', workspace: { id: 'workspace-a' } } };
const response = (status, profile) => ({ status, ok: status >= 200 && status < 300, json: async () => profile });

test('verified module grants replace stale cached access and owner flags', async () => {
  const cached = { ...session, user: { ...session.user, moduleAccess: null, studioOwner: true, owner: true, canManageTeam: true } };
  const grants = ['projects'];
  const result = await verifyStoredSession(cached, { fetcher: async () => response(200, { _id: id, role: 'admin', moduleAccess: grants, studioOwner: false, canManageTeam: false }) });
  assert.deepEqual(result.user.moduleAccess, ['projects']);
  assert.notEqual(result.user.moduleAccess, grants);
  assert.equal(result.user.studioOwner, false);
  assert.equal(result.user.owner, undefined);
  assert.equal(result.user.canManageTeam, false);
  assert.equal(cached.user.studioOwner, true);
  const malformed = await verifyStoredSession(session, { fetcher: async () => response(200, { _id: id, role: 'admin', moduleAccess: 'finance' }) });
  assert.deepEqual(malformed.user.moduleAccess, []);
});

test('session verification preserves workspace context and stores only verified public identity fields', async () => {
  let sent;
  const result = await verifyStoredSession(session, { api: 'https://api.example.test', fetcher: async (url, options) => {
    sent = { url, options }; return response(200, { _id: id, role: 'admin', firstName: 'Verified', lastName: '', email: 'owner@example.test', cloudPassword: 'never-store', googleRefreshToken: 'never-store' });
  } });
  assert.equal(sent.url, 'https://api.example.test/api/auth/me');
  assert.equal(sent.options.headers.Authorization, 'Bearer synthetic-session');
  assert.equal(result.status, 'valid');
  assert.equal(result.user.firstName, 'Verified');
  assert.deepEqual(result.user.workspace, session.user.workspace);
  assert.equal(result.user.cloudPassword, undefined);
  assert.equal(result.user.googleRefreshToken, undefined);
});

test('invalid or ended sessions expire but transient failures preserve the saved sign-in', async () => {
  for (const status of [401, 403]) assert.equal((await verifyStoredSession(session, { fetcher: async () => response(status) })).status, 'expired');
  for (const profile of [null, { _id: id, role: 'client' }, { _id: 'other-account', role: 'admin' }]) assert.equal((await verifyStoredSession(session, { fetcher: async () => response(200, profile) })).status, 'expired');
  for (const status of [429, 500, 503]) assert.equal((await verifyStoredSession(session, { fetcher: async () => response(status) })).status, 'unavailable');
  assert.equal((await verifyStoredSession(session, { fetcher: async () => { throw new TypeError('Network unavailable'); } })).status, 'unavailable');
  assert.equal(session.token, 'synthetic-session');
});

test('verified account freezes keep the session readable and restore actions after unfreezing', async () => {
  const profile = { id, role: 'admin', workspaceRole: 'owner', workspace: { ...session.user.workspace, setupRequired: false } };
  const verify = (user, frozen) => verifyStoredSession({ ...session, user }, {
    fetcher: async () => response(200, { ...profile, frozen }),
  });
  const locked = await verify(session.user, true);
  assert.equal(locked.status, 'valid');
  assert.equal(isWorkspaceAccountFrozen(locked.user), true);
  assert.equal(canWriteWorkspaceModule(locked.user, 'contacts'), false);
  assert.equal(canDeleteWorkspaceModule(locked.user, 'invoices'), false);
  assert.equal(isWorkspaceSubscriptionReadOnly(locked.user.workspace), false);
  const restored = await verify(locked.user, false);
  assert.equal(isWorkspaceAccountFrozen(restored.user), false);
  assert.equal(canWriteWorkspaceModule(restored.user, 'contacts'), true);
  assert.equal(canDeleteWorkspaceModule(restored.user, 'invoices'), true);
  assert.equal(isWorkspaceAccountFrozen({ ...locked.user, isPreview: true }), false);
  assert.equal(canWriteWorkspaceModule({ role: 'admin', frozen: true }, 'contacts'), true);
});

test('verified subscription changes update record creation access after a reload', async () => {
  const expired = { ...session.user.workspace, planId: 'starter', state: 'active', subscriptionStatus: 'trialing', status: 'trialing', trialEndsAt: '2000-01-01T00:00:00.000Z' };
  const cached = { ...session, user: { ...session.user, workspaceRole: 'owner', workspace: expired } };
  const profile = { id, role: 'admin', workspaceRole: 'owner', workspace: { ...expired, setupRequired: false, planId: 'scale', subscriptionStatus: 'active', status: 'active' } };
  assert.equal(isWorkspaceSubscriptionReadOnly(cached.user.workspace), true);
  assert.equal(canWriteWorkspaceModule(cached.user, 'contacts'), false);

  const refreshed = await verifyStoredSession(cached, { fetcher: async () => response(200, profile) });
  assert.deepEqual(refreshed.user.workspace, { ...profile.workspace, role: 'owner' });
  assert.equal(isWorkspaceSubscriptionReadOnly(refreshed.user.workspace), false);
  assert.equal(canWriteWorkspaceModule(refreshed.user, 'contacts'), true);
  assert.equal(cached.user.workspace.subscriptionStatus, 'trialing');

  const lapsed = await verifyStoredSession({ ...cached, user: refreshed.user }, { fetcher: async () => response(200, {
    ...profile, workspace: { ...profile.workspace, subscriptionStatus: 'past_due', status: 'past_due' },
  }) });
  assert.equal(isWorkspaceSubscriptionReadOnly(lapsed.user.workspace), true);
  assert.equal(canWriteWorkspaceModule(lapsed.user, 'contacts'), false);
});

test('a delayed failure from a former sign-in cannot invalidate the current session', async () => {
  let resolve;
  const pending = verifyStoredSession(session, { fetcher: () => new Promise(done => { resolve = done; }) });
  const current = { ...session, token: 'new-session' };
  resolve(response(401));
  assert.equal((await pending).status, 'expired');
  assert.equal(isCurrentSession(sessionIdentity(session), current, current), false);
  assert.equal(isCurrentSession(sessionIdentity(session), session, current), false);
  assert.equal(isCurrentSession(sessionIdentity(session), session, session), true);
});

test('a verification between the two storage writes cannot expire or overwrite the completed switch', async () => {
  const mixed = { ...session, token: 'second-token' };
  const expected = sessionIdentity(mixed);
  for (const newUser of [
    { ...session.user, id: 'second-owner' },
    { ...session.user, workspace: { id: 'workspace-b' } },
  ]) {
    const next = { token: mixed.token, user: newUser };
    const profile = { _id: newUser.id, role: newUser.role, workspace: { ...newUser.workspace, setupRequired: true } };
    let respond;
    const pending = verifyStoredSession(mixed, { fetcher: () => new Promise(resolve => { respond = resolve; }) });
    respond(response(200, profile));
    assert.equal((await pending).status, 'expired', 'the mixed pair cannot be used to open a workspace');
    assert.notEqual(expected, sessionIdentity(next), 'the completed pair requires its own verification');
    assert.equal(isCurrentSession(expected, mixed, next), false, 'the storage listener may not have fired yet');
    assert.equal(isCurrentSession(expected, next, mixed), false, 'an outdated storage read cannot confirm the pending request');
    assert.equal(isCurrentSession(expected, next, next), false, 'the previous response has no effect on the new sign-in');
    assert.equal((await verifyStoredSession(next, { fetcher: async () => response(200, profile) })).status, 'valid');
    assert.equal(isCurrentSession(sessionIdentity(next), next, next), true);
    assert.equal(isCurrentSession(sessionIdentity(next), next, { token: null, user: null }), false);
  }
  assert.equal(sessionIdentity(session), sessionIdentity({ ...session, user: {
    ...session.user, firstName: 'Updated name', workspace: { ...session.user.workspace, setupRequired: false },
  } }), 'saving details in the same studio does not restart authentication');
});

test('sample previews stay local, and missing sessions make no backend request', async () => {
  const fetcher = () => assert.fail('must not call the live backend');
  const preview = { ...session, user: { ...session.user, isPreview: true } };
  assert.deepEqual(await verifyStoredSession(preview, { fetcher }), { status: 'valid', user: preview.user });
  assert.equal((await verifyStoredSession({ token: null, user: null }, { fetcher })).status, 'missing');
  assert.equal(cleanSessionToken('"token"'), 'token');
  for (const value of ['', 'undefined', 'null', undefined]) assert.equal(cleanSessionToken(value), null);
});

test('expired administrator sessions redirect protected pages but leave public client links open', async () => {
  const result = await verifyStoredSession(session, { fetcher: async () => response(401) });
  assert.equal(result.status, 'expired');
  for (const path of ['/admin', '/admin/calendar', '/admin/invoices/new']) assert.equal(shouldRedirectExpiredSession(path), true);
  for (const path of ['/', '/auth', '/quote/public-token', '/invoice/public-token', '/administration']) assert.equal(shouldRedirectExpiredSession(path), false);
});

test('a stalled verification stops waiting, while navigation cancellation has a separate outcome', async () => {
  const fetcher = (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
  assert.equal((await verifyStoredSession(session, { fetcher, timeoutMs: 5 })).status, 'unavailable');
  const controller = new AbortController();
  const pending = verifyStoredSession(session, { fetcher, signal: controller.signal });
  controller.abort();
  assert.equal((await pending).status, 'cancelled');
});

test('expiry in another tab preserves shared drafts until a deliberate logout or verified account switch', async () => {
  const ownerScope = id + ':legacy', otherScope = '507f1f77bcf86cd799439012:legacy';
  const purged = [];
  const apply = (nextScope, options) => { const scope = draftScopeToPurge(ownerScope, nextScope, options); if (scope) purged.push(scope); };
  // Token and user removals arrive as separate storage events in another tab.
  apply(''); apply('');
  // An intermediate account write is not proof of a successful new sign-in.
  apply(otherScope);
  assert.deepEqual(purged, []);
  const verified = await verifyStoredSession(session, { fetcher: async () => response(200, { _id: id, role: 'admin' }) });
  apply(ownerScope, { verified: verified.status === 'valid' });
  assert.deepEqual(purged, [], 're-signing into the same account keeps its drafts');
  apply(otherScope, { verified: true });
  assert.deepEqual(purged, [ownerScope], 'a verified account switch clears the prior account');
  assert.equal(draftScopeToPurge(ownerScope, '', { explicitLogout: true }), ownerScope);
  assert.equal(draftScopeToPurge('', '', { explicitLogout: true }), '');
});
