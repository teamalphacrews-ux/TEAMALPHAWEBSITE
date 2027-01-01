'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { runInWorkspace, workspaceDatabase } = require('../saas/tenantContext');
const { createMetaGrant } = require('../services/metaGrant');
const { requiresTestPins } = require('../services/metaTestGuard');
const { simulatedAssets, GRAPH_VERSION } = require('../services/metaConnect');
const { subscriberEnv } = require('./metaSubscriberFixture');

const studioId = 'a'.repeat(24), other = 'b'.repeat(24);
const workspace = _id => ({ _id, databaseName: workspaceDatabase(_id) });
const studio = fn => runInWorkspace(workspace(studioId), fn);
const assets = simulatedAssets(studioId);
const { businessAccountId, phoneNumberId, portfolioId } = assets;
const identity = { studioId, generation: '1'.repeat(32), mode: 'coexistence', history: false };
const signup = { ...identity, businessAccountId, phoneNumberId, portfolioId, code: 'synthetic-code' };
const text = { type: 'text', to: '12025550161', text: 'Fixture reply' };
const scopes = ['whatsapp_business_management', 'whatsapp_business_messaging'];
const granular = scopes.map(scope => ({ scope, target_ids: [businessAccountId] }));
const denied = { code: 'META_CONFIGURATION' };

function fixture(overrides) {
  const env = subscriberEnv(overrides);
  const calls = [];
  const replies = {
    access_token: { access_token: 'synthetic-bearer' },
    debug_token: { data: { app_id: env.STUDIO_META_APP_ID, is_valid: true, scopes, granular_scopes: granular } },
    [businessAccountId]: { id: businessAccountId, name: 'Fixture Business', account_review_status: 'APPROVED',
      owner_business_info: { id: portfolioId } },
    phone_numbers: { data: [{ id: phoneNumberId, account_mode: 'LIVE' }] },
    [phoneNumberId]: { id: phoneNumberId, display_phone_number: assets.displayPhone,
      is_on_biz_app: true, platform_type: 'CLOUD_API', status: 'CONNECTED' },
    subscribed_apps: { success: true },
    message_templates: { data: [] },
    messages: { messaging_product: 'whatsapp', messages: [{ id: 'wamid.synthetic' }] },
  };
  const transport = async (href, init) => {
    const url = new URL(href);
    assert.equal(url.origin, 'https://graph.facebook.com');
    assert.equal(init.redirect, 'error');
    assert.ok(url.pathname.startsWith('/' + GRAPH_VERSION + '/'));
    const path = url.pathname.split('/').at(-1);
    calls.push({ path, method: init.method, query: url.searchParams });
    return Response.json(replies[path]);
  };
  const provider = createMetaGrant({ env, studioId, transport });
  const connected = async () => ({ ...identity, ...await provider.verify(signup) });
  return { env, provider, transport, connected, replies, calls };
}

test('subscriber grants verify the selected LIVE number and only subscribe after reservation', () => studio(async () => {
  const { provider, env, connected, calls } = fixture();
  assert.equal(requiresTestPins(env), false);
  const connection = await connected();
  assert.equal(provider.check(connection), true);
  assert.doesNotMatch(JSON.stringify(connection), /synthetic-bearer|synthetic-code/);
  assert.deepEqual(calls.map(c => c.path), ['access_token', 'debug_token', businessAccountId, 'phone_numbers', phoneNumberId]);
  assert.equal(calls[3].query.get('fields'), 'id,account_mode');
  assert.equal(JSON.parse(calls[3].query.get('filtering'))[0].value, 'LIVE');
  assert.equal(calls[4].query.get('fields'), 'id,display_phone_number,is_on_biz_app,platform_type,status');
  await assert.rejects(provider.activate(connection), denied);
  await assert.rejects(provider.activate(connection, () => { throw new Error('reservation removed'); }), /removed/);
  let checked = 0;
  await provider.activate(connection, () => { checked++; });
  assert.equal(checked, 1);
  await assert.rejects(provider.send(connection, text, () => {}), denied);
  assert.deepEqual(calls.filter(c => c.method === 'POST').map(c => c.path), ['subscribed_apps']);
}));

for (const status of [undefined, 'OFFLINE', 'DISCONNECTED', 'PENDING']) {
  test(`subscriber verification rejects a LIVE phone with ${status ?? 'missing'} status before subscription`, () => studio(async () => {
    const { provider, replies, calls } = fixture();
    if (status === undefined) delete replies[phoneNumberId].status;
    else replies[phoneNumberId].status = status;
    await assert.rejects(provider.verify(signup), { code: 'META_INELIGIBLE' });
    assert.equal(calls.at(-1).path, phoneNumberId);
    assert.ok(calls.every(c => c.method === 'GET'));
  }));
}

test('subscriber grants cannot cross workspace, app environment, DB, test or pilot boundaries', () => studio(async () => {
  const { provider, env, transport, connected, calls } = fixture();
  const connection = await connected();
  for (const change of [{ studioId: other }, { history: true }, { mode: 'test' }, { mode: 'new' }]) {
    assert.throws(() => provider.check({ ...connection, ...change }), denied);
    await assert.rejects(provider.verify({ ...signup, ...change }), change.mode === 'test' ? { code: 'META_INPUT' } : denied);
  }
  for (const change of [{ generation: '2'.repeat(32) }, { phoneNumberId: '881899' }, { businessAccountId: '882233' }]) {
    assert.throws(() => provider.check({ ...connection, ...change }), { code: 'META_CREDENTIALS' });
  }
  for (const change of [{ STUDIO_META_PLATFORM_DB: 'other_platform', MONGO_URI: 'mongodb+srv://db.invalid/other_platform' },
    { API_PUBLIC_URL: 'https://other.invalid' }, { NODE_ENV: 'development', STUDIO_META_ROLLOUT: undefined }]) {
    const foreign = createMetaGrant({ env: { ...env, ...change }, studioId, transport });
    assert.throws(() => foreign.check(connection), { code: 'META_CREDENTIALS' });
  }
  for (const change of [{ STUDIO_META_TEST_RUN: 'true' }, { STUDIO_META_TEST_RECIPIENT: text.to },
    { STUDIO_META_ROLLOUT: undefined }, { STUDIO_META_HISTORY_ENABLED: 'true' },
    { STUDIO_META_SIGNUP_VERSION: 'v4' }, { STUDIO_META_MEDIA_ENABLED: 'true' }]) {
    const bad = { ...env, ...change };
    assert.equal(requiresTestPins(bad, transport), true);
    assert.throws(() => createMetaGrant({ env: bad, studioId, transport }), denied);
  }
  await assert.rejects(provider.verifyTestSender({ studioId, token: 'synthetic' }), denied);
  for (const context of [workspace(other), null]) runInWorkspace(context, () => {
    assert.throws(() => createMetaGrant({ env, studioId, transport }), denied);
    assert.throws(() => provider.check(connection), denied);
  });
  assert.equal(calls.length, 5);
}));

test('subscriber permissions must each explicitly target the one selected WABA', () => studio(async () => {
  for (const value of [undefined, [], [granular[0]], [...granular, granular[0]],
    [granular[0], { scope: scopes[1], target_ids: [businessAccountId, '700001'] }],
    [granular[0], { scope: scopes[1] }]]) {
    const { provider, replies, calls } = fixture();
    replies.debug_token.data.granular_scopes = value;
    await assert.rejects(provider.verify(signup), { code: 'META_REVOKED' });
    assert.equal(calls.length, 2);
  }
  for (const [key, value] of [[businessAccountId, { name: 'Test Messaging Account' }],
    ['phone_numbers', { data: [{ id: phoneNumberId, account_mode: 'SANDBOX' }] }],
    ['phone_numbers', { data: [{ id: phoneNumberId }] }], [phoneNumberId, { account_mode: 'SANDBOX' }]]) {
    const { provider, replies, calls } = fixture();
    Object.assign(replies[key], value);
    await assert.rejects(provider.verify(signup), e => ['META_OWNERSHIP', 'META_INELIGIBLE'].includes(e.code));
    assert.ok(calls.every(c => c.method === 'GET'));
  }
}));

test('every subscriber network boundary honors release changes and send policy', () => studio(async () => {
  const { provider, env, connected, calls } = fixture({ STUDIO_META_SEND_ENABLED: 'true', STUDIO_META_TEMPLATES_ENABLED: 'true' });
  const connection = await connected();
  await assert.rejects(provider.send(connection, text), denied);
  await assert.rejects(provider.send(connection, { ...text, phoneNumberId: '797797' }, () => {}), { code: 'META_INPUT' });
  assert.equal(calls.length, 5);
  let checks = 0;
  assert.deepEqual(await provider.templates(connection, () => { checks++; }), []);
  await provider.send(connection, text, () => { checks++; });
  assert.equal(checks, 3);
  assert.deepEqual(calls.slice(5).map(c => c.path), ['message_templates', 'messages']);
  await assert.rejects(provider.send(connection, text, () => { env.STUDIO_META_SEND_ENABLED = 'false'; }), denied);
  assert.equal(calls.length, 7);
  const changed = fixture();
  const wire = async (...args) => {
    const result = await changed.transport(...args);
    changed.env.STUDIO_META_CONFIG_ID = '123456';
    return result;
  };
  const exchange = createMetaGrant({ env: changed.env, studioId, transport: wire });
  await assert.rejects(exchange.verify(signup), { code: 'META_UNAVAILABLE' });
  assert.equal(changed.calls.length, 1);
}));
