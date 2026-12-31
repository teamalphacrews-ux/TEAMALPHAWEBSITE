'use strict';

const test = require('node:test');
const { randomBytes } = require('node:crypto');
const assert = require('node:assert/strict');
const { sandbox, verifySandbox } = require('../saas/metaRegistry');
const { offlineMongo } = require('./metaInboxFixture');
const { fixture, configuration, hex, a, b, assets, clockStart, beginPath, finishPath,
  start, finish, message, payload } = require('./metaWorkflowHarness');
const { portfolioId, businessAccountId, phoneNumberId } = assets;

test('only the named disposable loopback replica and matching single-host marker are eligible', async () => {
  const env = configuration();
  assert.ok(sandbox(env));
  for (const override of [{ NODE_ENV: 'production' }, { STUDIO_META_ENABLED: 'false' }, { SAAS_ENABLED: 'false' },
    { STUDIO_CONNECT_SIMULATION: 'true' }, { STUDIO_META_SANDBOX_ID: '' }, { MONGO_URI: '' },
    { MONGO_URI: env.MONGO_URI.replace('127.0.0.1', 'other.invalid') },
    { MONGO_URI: env.MONGO_URI + '&tls=false' }, { MONGO_URI: env.MONGO_URI.replace('test_', 'live_') }])
    assert.equal(sandbox({ ...env, ...override }), null);
  const { mongoose } = offlineMongo(env);
  await verifySandbox(mongoose.connection, env);
  await assert.rejects(verifySandbox(mongoose.connection, { ...env, STUDIO_META_SANDBOX_ID: hex(16) }), { code: 'META_SANDBOX' });
  mongoose.connection.host = 'foreign.invalid';
  await assert.rejects(verifySandbox(mongoose.connection, env), { code: 'META_SANDBOX' });
});

test('commercial JWT, membership, WhatsApp module, studio, account and plan are all required', async () => {
  const { call, env, accounts, workspaces, stores, changes } = fixture();
  assert.equal((await call('/connection', undefined, -1)).status, 404);
  assert.equal((await call('/connection', undefined, 2)).body.canManage, false);
  assert.equal((await call(beginPath, start, 2)).status, 403);
  for (const role of [3, 4]) assert.equal((await call('/connection', undefined, role)).status, 403);
  env.STUDIO_META_WORKSPACES = b._id;
  assert.equal((await call('/connection')).status, 404);
  env.STUDIO_META_WORKSPACES = a._id;
  accounts[0].frozen = true;
  assert.equal((await call(beginPath, start)).status, 403);
  accounts[0].frozen = false;
  workspaces[0].subscriptionStatus = 'expired';
  assert.equal((await call(beginPath, start)).status, 402);
  workspaces[0].subscriptionStatus = 'active';
  changes.paused = true;
  assert.equal((await call(beginPath, start)).status, 503);
  assert.deepEqual(stores.platform.Binding, []);
});

const disconnectPath = '/connection/disconnect';
async function disconnectBody(call, actor = 0) {
  const status = await call('/connection', undefined, actor);
  assert.equal(status.status, 200);
  assert.match(status.body.disconnectRevision, /^[a-f0-9]{64}$/);
  return { revision: status.body.disconnectRevision };
}

test('disconnect confirmation is scoped to the displayed binding and cannot remove a replacement', async () => {
  const { call, connect, stores, calls } = fixture();
  await connect();
  const original = await disconnectBody(call);
  const view = (await call('/connection')).body;
  assert.ok(!JSON.stringify(view).includes(stores.platform.Binding[0].generation));
  assert.equal(view.disconnectRevision, original.revision);
  assert.ok(!Object.hasOwn((await call('/connection', undefined, 2)).body, 'disconnectRevision'));
  assert.equal((await call(disconnectPath, original, 2)).status, 403);
  assert.equal((await call(disconnectPath, original, 5)).status, 200);
  assert.equal((await call(disconnectPath, original)).status, 409);
  await connect();
  const current = await disconnectBody(call);
  assert.notEqual(current.revision, original.revision);
  const before = [...calls];
  assert.equal((await call(disconnectPath, original)).status, 409);
  assert.deepEqual(await disconnectBody(call), current);
  assert.equal(stores[a._id].Credential.length, 1);
  assert.equal((await call('/connection')).body.connected, true);
  assert.deepEqual(calls, before);
});

test('expired owners can remove only the local binding, with no provider calls or inbox deletion', async () => {
  const { connect, call, calls, post, stores, workspaces } = fixture();
  await connect();
  await post(payload([message()]));
  const thread = (await call('/inbox')).body.threads[0];
  const priorCalls = [...calls];
  const active = (await call('/connection')).body;
  const request = { revision: active.disconnectRevision };
  assert.equal(active.canDisconnect, true);
  assert.equal(active.canMarkRead, true);
  assert.equal((await call(disconnectPath + '?ignored=1', request)).status, 400);
  workspaces[0].subscriptionStatus = 'expired';
  const expired = (await call('/connection')).body;
  assert.ok(!Object.hasOwn(expired, 'signupBlocker'));
  assert.equal(expired.canDisconnect, true);
  assert.equal(expired.disconnectRevision, request.revision);
  for (const key of ['canManage', 'canConnect', 'canMarkRead', 'canSend', 'canMedia', 'canTemplates'])
    assert.equal(expired[key], false, key);
  for (const path of [beginPath, finishPath, '/connection/cancel', '/connection/rotate',
    '/threads/' + thread.id + '/send', '/threads/' + thread.id + '/read', disconnectPath + '?studio=' + b._id,
    disconnectPath + '/', disconnectPath + '?']) assert.equal((await call(path, request)).status, 402, path);
  for (const body of [{}, { ...request, studioId: b._id }, { generation: hex(16) }, [],
    { revision: null }, { revision: {} }, { revision: 'A'.repeat(64) }, { revision: 'a'.repeat(63) }])
    assert.equal((await call(disconnectPath, body)).status, 400);
  assert.equal(stores[a._id].Credential.length, 1);
  const result = await call(disconnectPath, request);
  assert.equal(result.status, 200);
  assert.equal(result.body.state, 'disconnected');
  assert.equal(result.body.canDisconnect, false);
  assert.ok(!Object.hasOwn(result.body, 'disconnectRevision'));
  assert.equal(result.body.canManage, false);
  assert.equal(result.body.signupBlocker, 'workspace_read_only');
  assert.equal(stores[a._id].Credential.length, 0);
  assert.equal(stores.platform.Binding.length, 0);
  assert.equal(stores[a._id].Message.length, 1);
  assert.deepEqual(calls, priorCalls);
});

test('read-only removal requires the active unfrozen owner, a lapsed plan and all pilot gates', async () => {
  const { call, connect, stores, accounts, workspaces, changes, env } = fixture();
  await connect();
  const request = await disconnectBody(call);
  const studio = workspaces[0];
  for (const subscription of ['pending', 'past_due', 'invalid', 'trialing']) {
    studio.subscriptionStatus = subscription;
    const view = (await call('/connection')).body;
    assert.equal(view.canDisconnect, false);
    assert.ok(!Object.hasOwn(view, 'disconnectRevision'));
    assert.equal((await call(disconnectPath, request)).status, 402);
  }
  studio.trialEndsAt = new Date(1);
  assert.equal((await call('/connection')).body.canDisconnect, true);
  studio.subscriptionStatus = 'cancelled';
  assert.equal((await call('/connection')).body.canDisconnect, true);
  assert.equal((await call('/connection', undefined, 2)).body.canDisconnect, false);
  for (const [actor, status] of [[-1, 404], [2, 402], [3, 402], [4, 403]])
    assert.equal((await call(disconnectPath, request, actor)).status, status);
  for (const [target, key, value, status] of [
    [accounts[0], 'frozen', true, 403], [accounts[0], 'state', 'inactive', 401],
    [studio, 'state', 'suspended', 401], [studio, 'ownerAccountId', b.ownerAccountId, 402],
    [studio, 'setupStep', 1, 409], [env, 'STUDIO_META_WORKSPACES', b._id, 404],
    [env, 'STUDIO_META_ENABLED', 'false', 402], [env, 'NODE_ENV', 'production', 402],
    [env, 'STUDIO_META_SANDBOX_ID', hex(16), 503], [changes, 'paused', true, 503],
  ]) {
    const previous = target[key];
    target[key] = value;
    assert.equal((await call(disconnectPath, request)).status, status, key);
    target[key] = previous;
  }
  assert.equal(stores[a._id].Credential.length, 1);
  stores.platform.Binding[0].state = 'attention';
  assert.equal((await call('/connection')).body.canDisconnect, true);
  assert.equal((await call(disconnectPath, request)).body.state, 'disconnected');
});

test('an elapsed trial cannot cancel a signup lease or an activation in progress', async () => {
  const { call, begin, workspaces, stores, changes } = fixture();
  await begin();
  const request = await disconnectBody(call);
  Object.assign(workspaces[0], { subscriptionStatus: 'trialing', trialEndsAt: new Date(1) });
  const row = stores.platform.Binding[0];
  for (const state of ['pending', 'verifying', 'activating']) {
    row.state = state;
    row.connectedAt = changes.now;
    const view = (await call('/connection')).body;
    assert.equal(view.canDisconnect, false);
    assert.ok(!Object.hasOwn(view, 'disconnectRevision'));
    assert.equal((await call(disconnectPath, request)).status, 403);
  }
  delete row.expiresAt;
  changes.now += 180000;
  assert.equal((await call('/connection')).body.canDisconnect, true);
  assert.equal((await call(disconnectPath, await disconnectBody(call))).body.state, 'disconnected');
});

test('disconnect rechecks session, sandbox, allowlist and generation before removing a credential', async () => {
  const { connect, call, workspaces, changes, stores, env } = fixture();
  await connect();
  workspaces[0].subscriptionStatus = 'expired';
  const request = await disconnectBody(call);
  changes.beforeEffect = () => { throw Object.assign(new Error(), { code: 'META_ACCESS' }); };
  assert.equal((await call(disconnectPath, request)).status, 403);
  const marker = env.STUDIO_META_SANDBOX_ID;
  changes.beforeEffect = () => { env.STUDIO_META_SANDBOX_ID = hex(16); };
  assert.equal((await call(disconnectPath, request)).status, 503);
  env.STUDIO_META_SANDBOX_ID = marker;
  changes.beforeEffect = () => { env.STUDIO_META_WORKSPACES = b._id; };
  assert.equal((await call(disconnectPath, request)).status, 403);
  env.STUDIO_META_WORKSPACES = a._id;
  const replacement = hex(16);
  changes.beforeEffect = () => { stores.platform.Binding[0].generation = replacement; };
  assert.equal((await call(disconnectPath, request)).status, 409);
  assert.equal(stores.platform.Binding[0].generation, replacement);
  assert.equal(stores[a._id].Credential.length, 1);
});

test('lease binds one owner session, studio and mode, expires, cancels and cannot be replayed', async () => {
  const { begin, call, changes, stores, calls } = fixture();
  const lease = await begin();
  assert.equal(lease.version, 'v4');
  assert.equal(lease.expiresAt, clockStart + 300000);
  assert.ok(!JSON.stringify(stores).includes(lease.state));
  assert.equal((await call(beginPath, start)).status, 409);
  for (const actor of [1, 5]) assert.equal((await call(finishPath, finish(lease.state), actor)).status, 409);
  assert.equal((await call(finishPath, finish(lease.state, { studioId: b._id }))).status, 400);
  assert.equal((await call(finishPath, finish(lease.state, { mode: 'new', portfolioId, phoneNumberId }))).status, 409);
  assert.equal((await call('/connection/cancel', { state: lease.state })).body.state, 'disconnected');
  assert.equal((await call(finishPath, finish(lease.state))).status, 409);
  const expired = await begin();
  changes.now += 300000;
  assert.equal((await call(finishPath, finish(expired.state))).status, 409);
  assert.deepEqual(calls, []);
  const { state } = await begin();
  const attempts = await Promise.all([call(finishPath, finish(state)), call(finishPath, finish(state))]);
  assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409]);
  assert.equal(calls.filter(k => k === 'access_token').length, 1);
});

test('only a blocked disconnected owner sees a coarse signup reason and begin still rejects direct calls', async () => {
  for (const [signupBlocker, edit] of [
    ['existing_channel', { SAAS_STUDIO_CHANNELS: JSON.stringify({ [a._id]: { whatsapp: assets } }) }],
    ['test_run', { STUDIO_META_TEST_RUN: 'true', STUDIO_META_SIGNUP_ENABLED: 'false' }],
    ['signup_disabled', { STUDIO_META_SIGNUP_ENABLED: 'false' }],
    ['server_configuration', { SAAS_STUDIO_CHANNELS: '{' }],
    ['server_configuration', { SAAS_STUDIO_CHANNELS: JSON.stringify({ [b._id]: { whatsapp: { phoneNumberId } } }) }],
    ['server_configuration', { STUDIO_META_GRAPH_ENABLED: 'false' }],
    ['server_configuration', { STUDIO_META_VERIFY_TOKEN: '' }],
    ['server_configuration', { STUDIO_META_CONFIG_ID: 'invalid' }],
    ['server_configuration', { STUDIO_META_KEY_ID: 'unknown' }],
  ]) {
    const { call, env, calls, stores } = fixture();
    const ready = (await call('/connection')).body;
    assert.equal(ready.canConnect, true);
    assert.ok(!Object.hasOwn(ready, 'signupBlocker'));
    Object.assign(env, edit);
    const { body } = await call('/connection');
    assert.deepEqual(body, { ...ready, canConnect: false, signupBlocker,
      canHistory: edit.STUDIO_META_TEST_RUN ? false : ready.canHistory });
    const admin = (await call('/connection', undefined, 2)).body;
    assert.equal(admin.canConnect, false);
    assert.ok(!Object.hasOwn(admin, 'signupBlocker'));
    assert.equal((await call(beginPath, start)).status, 503);
    assert.deepEqual(stores.platform.Binding, []);
    assert.deepEqual(calls, []);
  }
});

test('signup explanations respect workspace and lifecycle boundaries', async () => {
  const { call, env, workspaces, begin, calls } = fixture();
  env.SAAS_STUDIO_CHANNELS = JSON.stringify({ [b._id]: { whatsapp: assets } });
  assert.equal((await call('/connection', undefined, 1)).body.signupBlocker, 'existing_channel');
  assert.equal((await call('/connection')).body.canConnect, true);
  workspaces[0].subscriptionStatus = 'expired';
  assert.equal((await call('/connection')).body.signupBlocker, 'workspace_read_only');
  assert.equal((await call(beginPath, start)).status, 402);
  workspaces[0].subscriptionStatus = 'active';
  const lease = await begin();
  env.STUDIO_META_SIGNUP_ENABLED = 'false';
  const pending = (await call('/connection')).body;
  assert.equal(pending.state, 'pending');
  assert.ok(!Object.hasOwn(pending, 'signupBlocker'));
  assert.equal((await call(finishPath, finish(lease.state))).status, 503);
  assert.deepEqual(calls, []);
});

test('signup gates, distinct owner acknowledgement, history permission and active sender conflicts fail closed', async () => {
  const { call, env, calls, begin } = fixture();
  assert.equal((await call(beginPath, { ...start, acknowledged: false })).status, 400);
  assert.equal((await call(beginPath, { ...start, mode: 'new', history: true })).status, 400);
  env.STUDIO_META_HISTORY_ENABLED = 'false';
  assert.equal((await call(beginPath, { ...start, history: true })).status, 400);
  env.STUDIO_META_GRAPH_ENABLED = 'false';
  assert.equal((await call('/connection')).body.canConnect, false);
  assert.equal((await call(beginPath, start)).status, 503);
  env.STUDIO_META_GRAPH_ENABLED = 'true';
  env.SAAS_STUDIO_CHANNELS = '{';
  assert.equal((await call(beginPath, start)).status, 503);
  env.SAAS_STUDIO_CHANNELS = JSON.stringify({ [b._id]: { whatsapp: assets } });
  const { state } = await begin();
  assert.equal((await call(finishPath, finish(state))).status, 409);
  assert.ok(!calls.includes('subscribed_apps'));
});

test('encrypted per-studio grant, unique global reservation, key rollover and local disconnect', async () => {
  const { connect, stores, begin, calls, call, env, post } = fixture();
  await connect();
  const route = stores.platform.Binding[0];
  assert.equal(route._id, a._id);
  assert.equal(route.expiresAt, undefined);
  assert.ok(!JSON.stringify(stores).match(/fake-token-never-disclose|synthetic-once|stateHash|sessionHash/));
  const credentials = stores[a._id].Credential;
  assert.equal(credentials.length, 1);
  assert.match(credentials[0].sealed, /^v1\.first\./);
  assert.equal(stores[b._id].Credential.length, 0);
  const { state } = await begin(1);
  assert.equal((await call(finishPath, finish(state), 1)).status, 409);
  assert.equal(calls.filter(k => k === 'subscribed_apps').length, 1);
  assert.equal(stores[b._id].Credential.length, 0);
  assert.equal((await call('/inbox', undefined, 1)).status, 409);
  const next = randomBytes(32).toString('base64');
  env.STUDIO_META_KEYS = JSON.stringify({ ...JSON.parse(env.STUDIO_META_KEYS), next });
  env.STUDIO_META_KEY_ID = 'next';
  assert.equal((await call('/connection/rotate', {}, 2)).status, 403);
  assert.deepEqual((await call('/connection/rotate', {})).body, { ok: true });
  env.STUDIO_META_KEYS = JSON.stringify({ next });
  assert.equal((await call('/connection')).body.connected, true);
  await post(payload([message()]));
  assert.equal((await call(disconnectPath, await disconnectBody(call))).body.state, 'disconnected');
  assert.equal(stores[a._id].Credential.length, 0);
  assert.equal(stores.platform.Binding.length, 0);
  await post(payload([message('Late arrival', 'late')]));
  assert.equal(stores[a._id].Message.length, 1);
  await connect();
  assert.deepEqual((await call('/inbox')).body.threads, []);
});

test('new-number verification and registration are separate from coexistence and history', async () => {
  const { begin, call, changes, calls } = fixture();
  changes.newNumber = true;
  const lease = await begin(0, { ...start, mode: 'new' });
  const result = await call(finishPath, finish(lease.state, { mode: 'new', phoneNumberId, portfolioId }));
  assert.equal(result.body.state, 'active');
  assert.deepEqual(calls.slice(-2), ['subscribed_apps', 'register']);
  assert.ok(!calls.includes('smb_app_data'));
});

test('uncertain activation is quarantined and cannot silently rerun', async () => {
  const { begin, call, changes, calls, stores } = fixture();
  changes.fail = 'smb_app_data';
  const { state } = await begin(0, { ...start, history: true });
  assert.equal((await call(finishPath, finish(state))).status, 502);
  assert.equal(stores.platform.Binding[0].state, 'attention');
  assert.equal((await call(finishPath, finish(state))).status, 409);
  assert.equal((await call('/connection')).body.canSend, false);
  assert.equal((await call('/inbox')).status, 409);
  assert.equal(calls.filter(k => k === 'smb_app_data').length, 1);
  assert.ok(!calls.includes('register'));
});

test('raw bytes and exact asset routing protect the webhook, including revocation events', async () => {
  const { call, connect, env, post, stores, changes } = fixture();
  const challenge = '/webhook?hub.mode=subscribe&hub.challenge=199&hub.verify_token=';
  assert.equal((await call(challenge + 'wrong', undefined, -1)).status, 403);
  assert.equal((await call(challenge + env.STUDIO_META_VERIFY_TOKEN, undefined, -1)).body, '199');
  assert.equal((await post(payload([message()]), 'sha256=' + hex(32))).status, 401);
  assert.equal((await post('{')).status, 400);
  await connect();
  const wrongPhone = message();
  wrongPhone.value.metadata.phone_number_id = '114441';
  await post(payload([wrongPhone]));
  await post(payload([message()], '123456'));
  assert.equal(stores[a._id].Message.length, 0);
  changes.paused = true;
  assert.equal((await post(payload([message()]))).status, 503);
  changes.paused = false;
  const raw = JSON.stringify(payload([message()]), null, 2);
  assert.equal((await post(raw)).status, 200);
  assert.equal((await post(raw)).status, 200);
  assert.equal(stores[a._id].Message.length, 1);
  assert.equal(stores[b._id].Message.length, 0);
  const revoke = { field: 'account_update', value: { event: 'PARTNER_REMOVED', waba_info: { waba_id: businessAccountId } } };
  await post(payload([revoke], '1344321'));
  assert.equal((await call('/connection')).body.state, 'attention');
  assert.equal((await call('/inbox')).status, 409);
});

test('signed revocation survives an allowlist removal, a conflicting sender or paused integrations', async () => {
  for (const scenario of ['disabled', 'conflict', 'paused']) {
    const { env, stores, connect, post, changes, call } = fixture();
    await connect();
    if (scenario === 'disabled') env.STUDIO_META_WORKSPACES = b._id;
    if (scenario === 'conflict') env.WHATSAPP_PHONE_NUMBER_ID = phoneNumberId;
    if (scenario === 'paused') changes.paused = true;
    const revoke = { field: 'account_update', value: { event: 'ACCOUNT_OFFBOARDED' } };
    const stale = payload([revoke]);
    stale.entry[0].time -= 10;
    assert.equal((await post(stale)).status, 200);
    assert.equal((await post(payload([revoke]), 'sha256=' + hex(32))).status, 401);
    assert.equal(stores.platform.Binding[0].state, 'active');
    assert.equal((await post(payload([revoke]))).status, 200);
    assert.equal(stores.platform.Binding[0].state, 'attention');
    env.STUDIO_META_WORKSPACES = a._id;
    delete env.WHATSAPP_PHONE_NUMBER_ID;
    changes.paused = false;
    await post(payload([message()]));
    assert.deepEqual(stores[a._id].Message, []);
    assert.equal((await call('/inbox')).status, 409);
  }
});

test('a failed revocation write withholds the affected account’s content until signed redelivery', async () => {
  const { registry, stores, connect, post } = fixture();
  await connect();
  const batch = payload([message('Do not retain'), message('STOP', 'wamid.stop')]);
  const revoke = { field: 'account_update', value: { event: 'PARTNER_REMOVED',
    waba_info: { waba_id: businessAccountId } } };
  batch.entry.push(payload([revoke], '1344321').entry[0]);
  const persist = registry.attention;
  registry.attention = async () => { throw new Error('storage unavailable'); };
  assert.equal((await post(batch)).status, 503);
  assert.equal(stores.platform.Binding[0].state, 'active');
  const tenant = stores[a._id];
  assert.deepEqual(tenant.Thread, []);
  assert.deepEqual(tenant.Message, []);
  registry.attention = persist;
  assert.equal((await post(batch)).status, 200);
  assert.equal(stores.platform.Binding[0].state, 'attention');
  assert.deepEqual(tenant.Message, []);
  assert.deepEqual(tenant.Thread, []);
  assert.equal(tenant.Suppression.length, 1);
});

test('suspended, expired and unreadable grants retain only opt-out hashes and reject ordinary intake', async () => {
  for (const scenario of ['suspended', 'expired', 'unreadable']) {
    const { connect, changes, workspaces, stores, call, post, env } = fixture();
    if (scenario === 'expired') changes.assetsResponse = url => {
      if (url.pathname.endsWith('/debug_token')) return Response.json({ data: {
        app_id: env.STUDIO_META_APP_ID, is_valid: true, expires_at: changes.now / 1000 + 2,
        scopes: ['whatsapp_business_management', 'whatsapp_business_messaging'],
      } });
    };
    await connect();
    const keys = env.STUDIO_META_KEYS;
    if (scenario === 'expired') changes.now += 2000;
    if (scenario === 'suspended') workspaces[0].state = 'suspended';
    if (scenario === 'unreadable') env.STUDIO_META_KEYS = JSON.stringify({ first: randomBytes(32).toString('base64') });
    const optOut = message('STOP', 'wamid.optout');
    optOut.value.contacts = [{ wa_id: '12025550100', profile: { name: 'Hidden client' } }];
    assert.equal((await post(payload([message('Do not retain'), optOut]))).status, 200);
    const tenant = stores[a._id];
    assert.deepEqual(tenant.Thread, []);
    assert.deepEqual(tenant.Message, []);
    assert.equal(tenant.Suppression.length, 1);
    assert.doesNotMatch(JSON.stringify(tenant.Suppression), /12025550100|STOP|Hidden client|wamid/);
    assert.deepEqual(stores[b._id].Suppression, []);
    if (scenario === 'expired') {
      assert.equal(stores.platform.Binding[0].state, 'attention');
      assert.equal((await call(disconnectPath, await disconnectBody(call))).status, 200);
      await connect();
    }
    workspaces[0].state = 'active';
    env.STUDIO_META_KEYS = keys;
    const next = message('Later inquiry', 'wamid.later');
    next.value.messages[0].timestamp = String(changes.now / 1000);
    const batch = payload([next]);
    batch.entry[0].time = changes.now / 1000;
    assert.equal((await post(batch)).status, 200);
    assert.equal(tenant.Message.length, 1);
    assert.equal(tenant.Thread[0].blocked, true);
  }
});

test('stale activation cannot receive content or complete after a delayed provider response', async () => {
  for (const incoming of [true, false]) {
    const { changes, begin, call, stores, calls, post } = fixture();
    const { state } = await begin(0, { ...start, history: true });
    changes.onCall = async path => {
      if (path !== 'subscribed_apps') return;
      changes.now += 180000;
      if (incoming) await post(payload([message()]));
    };
    assert.equal((await call(finishPath, finish(state))).status, 409);
    assert.equal(stores.platform.Binding[0].state, 'attention');
    assert.deepEqual(stores[a._id].Message, []);
    assert.ok(!calls.includes('smb_app_data'));
  }
});

test('revocation in a mixed callback stops content before storage while preserving a signed STOP', async () => {
  const { connect, post, stores } = fixture();
  await connect();
  const revoke = { field: 'account_update', value: { event: 'ACCOUNT_DELETED' } };
  assert.equal((await post(payload([message('Ignore'), message('STOP', 'wamid.optout'), revoke]))).status, 200);
  assert.equal(stores.platform.Binding[0].state, 'attention');
  assert.equal(stores[a._id].Suppression.length, 1);
  assert.deepEqual(stores[a._id].Message, []);
  assert.deepEqual(stores[a._id].Thread, []);
});

test('shared inbox can mark read and reply once, with send switch and STOP enforced on the server', async () => {
  const { call, connect, calls, post, env } = fixture();
  await connect();
  await post(payload([message()]));
  const inbox = (await call('/inbox', undefined, 2)).body;
  assert.equal(inbox.studio.id, a._id);
  assert.equal(inbox.actor.owner, false);
  const [thread] = inbox.threads;
  assert.equal(thread.unread, 1);
  const path = '/threads/' + thread.id;
  assert.equal((await call(path + '/read', {}, 2)).body.ok, true);
  const input = { text: 'Is the venue confirmed?', requestId: hex(10), version: thread.version };
  env.STUDIO_META_SEND_ENABLED = 'false';
  const status = (await call('/connection', undefined, 2)).body;
  assert.equal(status.canMarkRead, true);
  assert.equal(status.canSend, false);
  assert.equal(status.canDisconnect, false);
  assert.equal((await call(path + '/send', input, 2)).status, 403);
  env.STUDIO_META_SEND_ENABLED = 'true';
  assert.equal((await call(path + '/send', { ...input, to: '12025550123' }, 2)).status, 400);
  assert.equal((await call(path + '/send', input, 2)).body.status, 'accepted');
  assert.equal((await call(path + '/send', input, 2)).body.duplicate, true);
  await post(payload([message('STOP', 'wamid.stop')]));
  const latest = (await call('/inbox')).body.threads[0];
  assert.equal(latest.blocked, true);
  assert.equal((await call(path + '/send', { ...input, version: latest.version, requestId: hex(12) })).status, 409);
  assert.equal(calls.filter(p => p === 'messages').length, 1);
});

test('disconnect after claim prevents the outbound call even with a previously valid session', async () => {
  const { call, connect, calls, post, changes } = fixture();
  await connect();
  await post(payload([message()]));
  const thread = (await call('/inbox')).body.threads[0];
  const request = await disconnectBody(call);
  changes.beforeEffect = () => { delete changes.beforeEffect; return call(disconnectPath, request); };
  const result = await call('/threads/' + thread.id + '/send',
    { text: 'Synthetic', version: thread.version, requestId: hex(12) });
  assert.equal(result.body.status, 'failed');
  assert.ok(!calls.includes('messages'));
});

test('a browser session can complete an abbreviated coexistence callback and consume only consented history', async () => {
  const { signupSession } = await import('../../frontend/src/utils/metaSignupSession.js');
  const { commercialClient, connectionStatus } = await import('../../frontend/src/utils/metaCommercial.js');
  const { call, post, calls, stores, env } = fixture();
  const api = commercialClient({ base: 'https://studio.invalid', token: 'owner', role: 'owner' }, {
    localStorage: { getItem: () => 'owner' },
    fetch: async (url, init) => {
      assert.equal(init.headers.Authorization, 'Bearer owner');
      const path = new URL(url).pathname.replace(/^\/api\/studio-connect/, '');
      const response = await call(path, init.body && JSON.parse(init.body));
      return Response.json(response.body, { status: response.status });
    },
  });
  const lease = await api(beginPath, { ...start, history: true });
  const popup = {};
  const flow = signupSession({ ...lease, popup, clock: () => clockStart, finish: data => api(finishPath, data) });
  flow.login({ authResponse: { code: 'synthetic-once' } });
  const result = await flow.message({ origin: 'https://www.facebook.com', source: popup, data: JSON.stringify({
    type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', data: { waba_id: businessAccountId },
  }) });
  assert.equal(connectionStatus(result).connected, true);
  assert.equal(result.history, true);
  assert.doesNotMatch(JSON.stringify(result), /fixture-request/);
  assert.equal(stores.platform.Binding[0].historyRequest, 'fixture-request');
  assert.deepEqual(calls.slice(-3), ['subscribed_apps', 'smb_app_data', 'smb_app_data']);
  const imported = message('Older message', 'wamid.history').value.messages[0];
  imported.timestamp = String(clockStart / 1000 - 7200);
  const history = payload([{ field: 'history', value: { messaging_product: 'whatsapp',
    metadata: { phone_number_id: phoneNumberId }, history: [{ threads: [{ id: imported.from, messages: [imported] }] }] } }]);
  env.STUDIO_META_HISTORY_ENABLED = 'false';
  await post(history);
  assert.deepEqual((await api('/inbox')).threads, []);
  env.STUDIO_META_HISTORY_ENABLED = 'true';
  await post(history);
  const [thread] = (await api('/inbox')).threads;
  assert.equal(thread.messages[0].text, 'Older message');
  assert.equal(thread.windowUntil, 0);
  assert.equal(thread.unread, 0);
});

test('a missing encryption key or a tampered envelope cannot expose the inbox or issue a reply', async () => {
  const { connect, call, env, stores, calls } = fixture();
  await connect();
  const stored = stores[a._id].Credential[0];
  const original = stored.sealed;
  stored.sealed += 'z';
  assert.equal((await call('/connection')).body.state, 'attention');
  assert.equal((await call('/inbox')).status, 503);
  stored.sealed = original;
  env.STUDIO_META_KEYS = JSON.stringify({ second: randomBytes(32).toString('base64') });
  env.STUDIO_META_KEY_ID = 'second';
  assert.equal((await call('/connection')).body.canSend, false);
  assert.equal((await call('/inbox')).status, 503);
  assert.ok(!calls.includes('messages'));
  assert.equal((await call(disconnectPath, await disconnectBody(call))).body.state, 'disconnected');
});

test('an owner disconnect during subscription prevents both sync calls and any stale reactivation', async () => {
  const { changes, begin, call, stores, calls } = fixture();
  const { state } = await begin(0, { ...start, history: true });
  changes.onCall = async path => {
    if (path === 'subscribed_apps') assert.equal((await call(disconnectPath, await disconnectBody(call))).status, 200);
  };
  assert.equal((await call(finishPath, finish(state))).status, 409);
  assert.equal(stores.platform.Binding.length, 0);
  assert.equal(stores[a._id].Credential.length, 0);
  assert.ok(!calls.includes('smb_app_data'));
});

test('a paused or invalidated workspace cannot receive cross-reset callbacks or reuse its route', async () => {
  const { workspaces, stores, call, post, connect } = fixture();
  await connect();
  const stale = payload([message()]);
  stale.entry[0].time -= 30;
  await post(stale);
  assert.deepEqual(stores[a._id].Thread, []);
  workspaces[0].resetRevision++;
  await post(payload([message()]));
  assert.deepEqual(stores[a._id].Thread, []);
  assert.equal((await call('/inbox')).status, 409);
});

test('consent can be withdrawn during send authorization and ambiguous acceptance is never retried', async () => {
  const { connect, post, call, calls, changes } = fixture();
  await connect();
  await post(payload([message()]));
  const thread = (await call('/inbox')).body.threads[0];
  const path = '/threads/' + thread.id + '/send';
  const input = { text: 'Test reply', version: thread.version, requestId: hex(16) };
  changes.fail = 'messages';
  assert.equal((await call(path, input)).body.status, 'unknown');
  delete changes.fail;
  assert.equal((await call(path, input)).body.duplicate, true);
  changes.beforeEffect = () => post(payload([message('STOP', 'wamid.latest')]));
  assert.equal((await call(path, { ...input, requestId: hex(16), version: input.version + 1 })).body.status, 'failed');
  assert.equal(calls.filter(path => path === 'messages').length, 1);
});

test('a lease is pinned to the original signup version, app and Login for Business configuration', async () => {
  for (const edit of [{ STUDIO_META_SIGNUP_VERSION: 'v5' }, { STUDIO_META_APP_ID: '232323' }, { STUDIO_META_CONFIG_ID: '424242' }]) {
    const { begin, call, env, calls, stores } = fixture();
    const lease = await begin();
    const current = await call('/connection');
    assert.equal(current.body.pendingExpiresAt, lease.expiresAt);
    assert.equal((await call('/connection', undefined, 2)).body.pendingExpiresAt, undefined);
    assert.doesNotMatch(JSON.stringify(current.body), /setupHash|stateHash|sessionHash/);
    Object.assign(env, edit);
    assert.equal((await call(finishPath, finish(lease.state))).status, 409);
    assert.deepEqual(calls, []);
    assert.equal((await call('/connection/cancel', { state: lease.state })).body.state, 'disconnected');
    assert.equal(stores.platform.Binding.length, 0);
  }
  for (const invalid of [{ STUDIO_META_SIGNUP_VERSION: 'v5-public-preview' }, { STUDIO_META_SIGNUP_VERSION: 'v3' },
    { STUDIO_META_TEST_RUN: 'true' }]) {
    const { call, env, stores } = fixture();
    Object.assign(env, invalid);
    assert.equal((await call('/connection')).body.canConnect, false);
    assert.equal((await call(beginPath, start)).status, 503);
    assert.deepEqual(stores.platform.Binding, []);
  }
});

test('a revoked owner, expired verification or changed setup cannot commit a sender after the final provider call', async () => {
  for (const scenario of ['revoked', 'expired', 'changed']) {
    const { begin, changes, calls, call, stores, env } = fixture();
    const lease = await begin();
    if (scenario === 'revoked') changes.beforeEffect = () => { throw Object.assign(new Error(), { code: 'META_ACCESS' }); };
    if (scenario === 'expired') changes.beforeEffect = () => { changes.now += 300001; };
    if (scenario === 'changed') changes.onCall = path => {
      if (path === 'subscribed_apps') env.STUDIO_META_CONFIG_ID = '424242';
    };
    const result = await call(finishPath, finish(lease.state));
    assert.equal(result.status, scenario === 'revoked' ? 403 : 409);
    assert.equal((await call('/connection')).body.canSend, false);
    if (scenario === 'changed') {
      assert.equal(stores.platform.Binding[0].state, 'attention');
      assert.equal(stores.platform.Binding[0].setupHash, undefined);
      assert.equal(calls.filter(p => p === 'subscribed_apps').length, 1);
    } else {
      assert.deepEqual(calls, []);
      assert.deepEqual(stores.platform.Binding, []);
      assert.deepEqual(stores[a._id].Credential, []);
    }
  }
});

test('v5 signup routes two different studios independently and disconnecting one leaves the other connected', async () => {
  const { signupSession } = await import('../../frontend/src/utils/metaSignupSession.js');
  const { simulatedAssets } = require('../services/metaConnect');
  const { env, call, changes, begin, stores, post, calls, workspaces } = fixture();
  env.STUDIO_META_SIGNUP_VERSION = 'v5';
  env.STUDIO_META_TEST_STUDIOS = JSON.stringify(Object.fromEntries([a, b].map(studio => {
    const { portfolioId, businessAccountId, phoneNumberId } = simulatedAssets(studio._id);
    return [studio._id, { portfolioId, businessAccountId, phoneNumberId, recipient: '12025550100' }];
  })));
  const abbreviated = await begin();
  assert.equal((await call(finishPath, finish(abbreviated.state))).status, 400);
  const wrong = await begin(1);
  assert.equal((await call(finishPath, finish(wrong.state, { phoneNumberId, portfolioId }), 1)).status, 503);
  assert.deepEqual(calls, []);
  for (const [actor, studio] of [a, b].entries()) {
    const ids = simulatedAssets(studio._id);
    changes.assets = ids;
    changes.newNumber = actor === 1;
    const lease = await begin(actor, { ...start, mode: actor ? 'new' : 'coexistence' });
    assert.equal(lease.version, 'v5');
    const popup = {};
    const flow = signupSession({ ...lease, popup, clock: () => changes.now,
      finish: data => call(finishPath, data, actor), stopped: assert.fail });
    flow.login({ authResponse: { code: 'synthetic-once' } });
    const result = await flow.message({ origin: 'https://www.facebook.com', source: popup, data: JSON.stringify({
      type: 'WA_EMBEDDED_SIGNUP', event: actor ? 'FINISH' : 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
      data: { business_id: ids.portfolioId, phone_number_id: ids.phoneNumberId, messaging_account_ids: [ids.businessAccountId],
        is_on_biz_app: !actor, primary_waac_ids: [] },
    }) });
    assert.equal(result.body.state, 'active');
    assert.equal(result.body.displayPhone, ids.displayPhone);
    assert.equal(stores[studio._id].Credential.length, 1);
    const inbound = message('Synthetic for studio ' + actor);
    inbound.value.metadata.phone_number_id = ids.phoneNumberId;
    assert.equal((await post(payload([inbound], ids.businessAccountId))).status, 200);
  }
  assert.equal(calls.filter(path => path === 'subscribed_apps').length, 2);
  assert.equal(calls.filter(path => path === 'register').length, 1);
  assert.notEqual(stores[a._id].Credential[0].sealed, stores[b._id].Credential[0].sealed);
  const first = (await call('/inbox')).body.threads;
  const second = (await call('/inbox', undefined, 1)).body.threads;
  assert.deepEqual(first.flatMap(thread => thread.messages.map(m => m.text)), ['Synthetic for studio 0']);
  assert.deepEqual(second.flatMap(thread => thread.messages.map(m => m.text)), ['Synthetic for studio 1']);
  assert.equal((await call('/threads/' + first[0].id + '/read', {}, 1)).status, 404);
  workspaces[0].subscriptionStatus = 'expired';
  assert.equal((await call(disconnectPath, await disconnectBody(call, 1))).status, 409);
  assert.equal((await call(disconnectPath, await disconnectBody(call))).body.state, 'disconnected');
  assert.equal((await call('/connection', undefined, 1)).body.connected, true);
  assert.deepEqual((await call('/inbox', undefined, 1)).body.threads, second);
  assert.equal(stores[a._id].Credential.length, 0);
  assert.equal(stores[b._id].Credential.length, 1);
});

test('a plan change, freeze or revoked owner session during confirmation cannot remove the credential', async () => {
  const revoke = {
    frozen: h => { h.accounts[0].frozen = true; },
    revoked: h => { h.sessionRows[0].revokedAt = new Date(); },
    timedOut: h => { h.sessionRows[0].expiresAt = new Date(1); },
    passwordReset: h => { h.accounts[0].credentialVersion = 1; },
    suspended: h => { h.workspaces[0].state = 'suspended'; },
    changedOwner: h => { h.workspaces[0].ownerAccountId = b.ownerAccountId; },
    pastDue: h => { h.workspaces[0].subscriptionStatus = 'past_due'; },
  };
  for (const [name, change] of Object.entries(revoke)) {
    const h = fixture();
    await h.connect();
    h.workspaces[0].subscriptionStatus = 'expired';
    const { disconnectRevision: revision } = (await h.call('/connection')).body;
    assert.match(revision, /^[a-f0-9]{64}$/);
    let checked = false;
    h.changes.beforeEffect = () => { checked = true; change(h); };
    const saved = h.stores[a._id].Credential[0]._id;
    assert.equal((await h.call(disconnectPath, { revision })).status, 403, name);
    assert.ok(checked, name);
    assert.equal(h.stores.platform.Binding[0].generation, saved, name);
    assert.equal(h.stores[a._id].Credential[0]._id, saved, name);
  }
});
