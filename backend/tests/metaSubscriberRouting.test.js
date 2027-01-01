'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { allowed } = require('../services/metaOnboarding');
const { connectionMode, forgetSandboxRoute } = require('../saas/metaRegistry');
const { runInWorkspace } = require('../saas/tenantContext');
const { subscriberEnv } = require('./metaSubscriberFixture');
const { fixture, configuration, a, b, assets, start, finish, beginPath, finishPath,
  message, payload } = require('./metaWorkflowHarness');

test('subscriber routing accepts only canonical workspace IDs and cannot fall back to pilot configuration', () => {
  const pilot = configuration(), env = subscriberEnv();
  assert.equal(connectionMode(pilot), 'sandbox');
  assert.equal(connectionMode({ ...pilot, STUDIO_META_ROLLOUT: '' }), 'sandbox');
  assert.equal(connectionMode({ ...env, STUDIO_META_ROLLOUT: '' }), null);
  assert.equal(connectionMode(env), 'subscribers');
  const other = 'c'.repeat(24);
  assert.equal(allowed(pilot, other), false);
  assert.equal(allowed(env, other), true);
  for (const invalid of [null, undefined, 12, [], [a._id], 'A'.repeat(24), '*', other + ' ', a._id + ',' + b._id])
    assert.equal(allowed(env, invalid), false);
  for (const mixed of [{ ...pilot, STUDIO_META_ROLLOUT: 'subscribers' }, { ...pilot, STUDIO_META_ROLLOUT: 'invalid' },
    { ...env, STUDIO_META_WORKSPACES: a._id }, { ...env, STUDIO_META_SANDBOX_ID: pilot.STUDIO_META_SANDBOX_ID }]) {
    assert.equal(connectionMode(mixed), null);
    assert.equal(allowed(mixed, a._id), false);
  }
});

test('subscriber callback challenge is accessible before the owner can start signup', async () => {
  const { env, call, stores, calls } = fixture(subscriberEnv({ STUDIO_META_CALLBACK_VERIFIED: 'false' }));
  const path = '/webhook?hub.mode=subscribe&hub.challenge=1234&hub.verify_token=';
  assert.equal((await call(path + 'wrong', undefined, -1)).status, 403);
  assert.deepEqual(await call(path + env.STUDIO_META_VERIFY_TOKEN, undefined, -1), { status: 200, body: '1234' });
  const view = (await call('/connection')).body;
  assert.equal(view.subscriberMode, true);
  assert.equal(view.studioId, a._id);
  assert.equal(view.canReadInbox, false);
  assert.equal(view.canConnect, false);
  assert.equal(view.signupBlocker, 'server_configuration');
  assert.equal((await call(beginPath, start)).status, 503);
  env.STUDIO_META_CALLBACK_VERIFIED = 'true';
  env.STUDIO_META_COEXISTENCE_ENABLED = 'false';
  assert.equal((await call('/connection')).body.signupBlocker, 'signup_disabled');
  assert.equal((await call(beginPath, start)).status, 400);
  assert.deepEqual(stores.platform.Binding, []);
  assert.deepEqual(calls, []);
});

test('only a verified eligible owner can begin coexistence for the authenticated studio', async () => {
  const { begin, call, env, calls, stores, workspaces } = fixture(subscriberEnv());
  assert.equal((await call('/connection', undefined, -1)).status, 404);
  assert.equal((await call(beginPath, start, 2)).status, 403);
  assert.equal((await call('/connection', undefined, 3)).status, 403);
  for (const extra of [{ studioId: a._id }, { mode: 'new' }, { history: true }])
    assert.equal((await call(beginPath, { ...start, ...extra }, 1)).status, 400);
  workspaces[1].setupStep = 1;
  assert.equal((await call(beginPath, start, 1)).status, 409);
  delete workspaces[1].setupStep;
  workspaces[1].subscriptionStatus = 'trialing';
  workspaces[1].trialEndsAt = new Date(Date.now() + 60000);
  const view = (await call('/connection', undefined, 1)).body;
  assert.equal(view.canConnect, true);
  assert.equal(view.canHistory, false);
  assert.equal(view.studioId, b._id);
  const lease = await begin(1);
  assert.equal(lease.subscriberMode, true);
  assert.equal(lease.studioId, b._id);
  const ids = { portfolioId: assets.portfolioId, phoneNumberId: assets.phoneNumberId };
  assert.equal((await call(finishPath, finish(lease.state, { ...ids, mode: 'new' }), 1)).status, 400);
  env.STUDIO_META_CALLBACK_VERIFIED = 'false';
  assert.equal((await call(finishPath, finish(lease.state, ids), 1)).status, 503);
  assert.equal(stores.platform.Binding[0].state, 'pending');
  assert.deepEqual(calls, []);
});

test('subscriber registry rechecks its own database and never retargets a running session', async () => {
  const { call, registry, mongoose, env, stores } = fixture(subscriberEnv());
  await registry.ready();
  const connection = mongoose.connection;
  connection.getClient().options.tls = false;
  assert.equal((await call(beginPath, start)).status, 503);
  connection.getClient().options.tls = true;
  connection.db.databaseName = 'wrong_database';
  await assert.rejects(registry.check(), { status: 503 });
  connection.db.databaseName = connection.name;
  env.MONGO_URI = 'mongodb+srv://other.invalid/fixture_platform';
  await assert.rejects(registry.check(), { status: 503 });
  assert.deepEqual(stores.platform.Binding, []);
});

test('a subscriber reset removes only its own route in the verified transaction, even with the UI off', async () => {
  const { mongoose, env } = fixture(subscriberEnv());
  const connection = mongoose.connection, client = connection.getClient();
  const session = { inTransaction: () => true, client };
  const deleted = [];
  connection.db.collection = name => ({ deleteOne: async (query, options) => {
    assert.equal(options.session, session);
    deleted.push({ name, query });
  } });
  const reset = (id, txn = session) => forgetSandboxRoute(id, txn, env, connection);
  env.STUDIO_META_ENABLED = 'false';
  await assert.rejects(reset(a._id, { ...session, client: {} }));
  await assert.rejects(reset(a._id, { ...session, inTransaction: () => false }));
  await assert.rejects(reset([a._id]));
  await assert.rejects(runInWorkspace(b, () => reset(a._id)));
  client.options.tls = false;
  await assert.rejects(reset(a._id));
  client.options.tls = true;
  await runInWorkspace(a, () => reset(a._id));
  assert.deepEqual(deleted, [{ name: 'saas_meta_bindings', query: { _id: a._id } }]);
});

test('subscriber callbacks exclude history and an expired owner can only check or remove the connection', async () => {
  const { call, begin, workspaces, calls, stores, post } = fixture(subscriberEnv());
  const lease = await begin();
  const result = await call(finishPath, finish(lease.state, {
    phoneNumberId: assets.phoneNumberId, portfolioId: assets.portfolioId,
  }));
  assert.equal(result.body.state, 'active');
  assert.equal(result.body.canReadInbox, true);
  assert.equal((await call('/connection', undefined, 2)).body.canReadInbox, true);
  assert.ok(!calls.includes('register') && !calls.includes('smb_app_data'));
  for (const field of ['history', 'smb_app_state_sync'])
    assert.equal((await post(payload([{ ...message(), field }]))).status, 200);
  assert.deepEqual(stores[a._id].Message, []);
  assert.equal((await post(payload([message()]))).status, 200);
  assert.equal(stores[a._id].Message.length, 1);
  workspaces[0].subscriptionStatus = 'expired';
  const status = (await call('/connection')).body;
  assert.equal(status.canDisconnect, true);
  assert.equal(status.canReadInbox, false);
  assert.equal((await call('/connection', undefined, 2)).body.canReadInbox, false);
  assert.equal((await call('/inbox')).status, 403);
  assert.equal((await call('/inbox', undefined, 2)).status, 403);
  const disconnect = revision => call('/connection/disconnect', { revision });
  const removed = await disconnect(status.disconnectRevision);
  assert.equal(removed.body.state, 'disconnected');
  assert.equal(removed.body.canReadInbox, false);
  assert.deepEqual(stores[a._id].Credential, []);
  assert.deepEqual(stores.platform.Binding, []);
});

async function linkSubscriber(h, portfolioId = assets.portfolioId) {
  const { state } = await h.begin();
  return h.call(finishPath, finish(state, { portfolioId, phoneNumberId: assets.phoneNumberId }));
}

test('the app owner cannot be onboarded as a subscriber or bypass the check with a different portfolio ID', async () => {
  const h = fixture(subscriberEnv({ STUDIO_META_PROVIDER_PORTFOLIO_ID: assets.portfolioId }));
  const rejected = await linkSubscriber(h);
  assert.equal(rejected.status, 409);
  assert.match(rejected.body.message, /app owner/);
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.stores.platform.Binding, []);
  const spoof = await linkSubscriber(h, '91191001');
  assert.equal(spoof.status, 409);
  assert.equal(h.calls.at(-1), assets.businessAccountId);
  assert.ok(!h.calls.includes('subscribed_apps'));
  assert.deepEqual(h.stores.platform.Binding, []);
  assert.deepEqual(h.stores[a._id].Credential, []);
});

test('changing the provider portfolio invalidates pending signup and blocks intake for a conflicting old grant', async () => {
  const pending = fixture(subscriberEnv());
  const { state } = await pending.begin();
  pending.env.STUDIO_META_PROVIDER_PORTFOLIO_ID = '81111111';
  assert.equal((await pending.call(finishPath, finish(state, {
    portfolioId: assets.portfolioId, phoneNumberId: assets.phoneNumberId,
  }))).status, 409);
  assert.deepEqual(pending.calls, []);
  const h = fixture(subscriberEnv());
  assert.equal((await linkSubscriber(h)).body.connected, true);
  const before = h.calls.length;
  h.env.STUDIO_META_PROVIDER_PORTFOLIO_ID = assets.portfolioId;
  assert.equal((await h.call('/inbox')).status, 409);
  const view = (await h.call('/connection')).body;
  assert.equal(view.canSend, false);
  assert.equal(view.canDisconnect, true);
  assert.equal(view.connectionRevision, undefined);
  assert.equal((await h.post(payload([message(), message('STOP', 'wamid.stop')]))).status, 200);
  assert.deepEqual(h.stores[a._id].Message, []);
  assert.deepEqual(h.stores[a._id].Thread, []);
  assert.equal(h.calls.length, before);
});

test('subscriber inbox revision is shared with authorised readers only and rotates on same-number reconnect', async () => {
  const h = fixture(subscriberEnv());
  const first = (await linkSubscriber(h)).body;
  assert.match(first.connectionRevision, /^[a-f0-9]{64}$/);
  assert.notEqual(first.connectionRevision, first.disconnectRevision);
  for (const actor of [0, 2]) {
    const status = (await h.call('/connection', undefined, actor)).body;
    assert.equal(status.connectionRevision, first.connectionRevision);
    assert.equal((await h.call('/inbox', undefined, actor)).body.connectionRevision, first.connectionRevision);
    if (actor === 2) assert.equal(status.disconnectRevision, undefined);
  }
  const disconnect = revision => h.call('/connection/disconnect', { revision });
  assert.equal((await disconnect(first.connectionRevision)).status, 409);
  assert.equal((await disconnect(first.disconnectRevision)).body.state, 'disconnected');
  const second = (await linkSubscriber(h)).body;
  assert.equal(second.connected, true);
  assert.notEqual(second.connectionRevision, first.connectionRevision);
  assert.equal((await h.call('/inbox')).body.connectionRevision, second.connectionRevision);
  h.workspaces[0].subscriptionStatus = 'expired';
  for (const actor of [0, 2])
    assert.equal((await h.call('/connection', undefined, actor)).body.connectionRevision, undefined);
});

test('a concurrent connection change discards the pending subscriber inbox page', async () => {
  const h = fixture(subscriberEnv());
  assert.equal((await linkSubscriber(h)).body.connected, true);
  await h.post(payload([message('Private fixture')]));
  const get = h.registry.get.bind(h.registry);
  let reads = 0;
  h.registry.get = async id => {
    const current = await get(id);
    return ++reads === 2 ? { ...current, generation: '9'.repeat(32) } : current;
  };
  const stale = await h.call('/inbox');
  assert.equal(stale.status, 409);
  assert.equal(stale.body.threads, undefined);
  assert.doesNotMatch(JSON.stringify(stale.body), /Private fixture/);
});
