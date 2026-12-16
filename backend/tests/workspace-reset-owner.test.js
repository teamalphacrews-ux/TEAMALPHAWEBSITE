const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const models = require('../saas/models');
const gate = require('../services/studioArchiveGate');
const assets = require('../saas/workspaceResetAssets');
const { runInWorkspace, workspaceDatabase } = require('../saas/tenantContext');
const { getReviewStatus, resetWorkspace } = require('../saas/workspaceReset');

const actorId = 'a'.repeat(24), sessionId = 'b'.repeat(24), workspaceId = 'c'.repeat(24);
const accountId = 'd'.repeat(24);
function owner() {
  return {
    account: { _id: accountId },
    workspace: { _id: workspaceId, databaseName: workspaceDatabase(workspaceId), ownerAccountId: accountId },
    membership: { state: 'active', role: 'owner', accountId, workspaceId, localUserId: actorId },
    decoded: { sid: sessionId },
  };
}

test('only the signed-in owner of this workspace can read maintenance diagnostics', async t => {
  const identity = owner();
  const inspect = t.mock.method(gate, 'maintenanceReview', async () => ({
    state: 'unconfirmed', unconfirmedOperations: 1, code: 'WORKSPACE_UNCERTAIN_READERS', retryAfterSeconds: 5,
  }));
  await runInWorkspace(identity.workspace, async () => {
    for (const changed of [
      { membership: { ...identity.membership, role: 'admin' } },
      { workspace: { ...identity.workspace, _id: 'e'.repeat(24) } },
      { decoded: { sid: 'f'.repeat(24) } },
    ]) {
      await assert.rejects(getReviewStatus({ ...identity, ...changed }, actorId, sessionId),
        { status: 403, code: 'WORKSPACE_RESET_OWNER_REQUIRED' });
    }
    assert.equal(inspect.mock.callCount(), 0);
    const status = await getReviewStatus(identity, actorId, sessionId);
    assert.equal(status.eligible, false);
    assert.equal(status.code, 'WORKSPACE_UNCERTAIN_READERS');
    assert.deepEqual(status.maintenance, {
      state: 'unconfirmed', supportReference: workspaceId + '/0', unconfirmedOperations: 1, retryAfterSeconds: 5,
    });
  });
});

test('password rotation during admission invalidates both reset and upload cleanup before any change', async t => {
  const session = {};
  const database = {
    listCollections: () => ({ toArray: async () => [] }),
    collection: () => assert.fail('a stale owner cannot change studio data'),
  };
  t.mock.method(mongoose.connection, 'getClient', () => ({ db: () => database }));
  t.mock.method(mongoose.connection, 'transaction', callback => callback(session));
  t.mock.method(assets, 'inventoryResetAssets', async () => ({ assets: [] }));
  t.mock.method(gate, 'withExclusive', callback => callback({}));
  t.mock.method(gate, 'assertExclusive', async () => ({}));
  t.mock.method(models.ResetAsset, 'findOne', () => assert.fail('a stale owner cannot start upload cleanup'));
  t.mock.method(models.Workspace, 'updateOne', () => assert.fail('a stale owner cannot reset the studio'));
  const accountLookup = t.mock.method(models.Account, 'findOne', (where, projection) => {
    assert.deepEqual(where, { _id: accountId, state: 'active' });
    assert.deepEqual(projection, { credentialVersion: 1 });
    return { session: () => ({ lean: async () => ({ credentialVersion: 2 }) }) };
  });
  for (const cleanup of [false, true]) {
    const identity = owner();
    identity.workspace.resetCleanupPending = cleanup;
    if (cleanup) identity.decoded.credentialVersion = 1;
    await runInWorkspace(identity.workspace, () => assert.rejects(
      resetWorkspace(identity, actorId, sessionId, { revision: 0, confirmation: 'RESET' }),
      { status: 401, code: 'WORKSPACE_RESET_SESSION_REQUIRED' },
    ));
  }
  assert.equal(accountLookup.mock.callCount(), 2);
});
