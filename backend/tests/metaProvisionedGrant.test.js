'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { createMetaGrant } = require('../services/metaGrant');
const { GRAPH_VERSION, createGraphAdapter } = require('../services/metaConnect');

const appId = '8818877', portfolioId = '710001', businessAccountId = '720001', phoneNumberId = '730001';
const displayPhone = '+1 202 555 0199', recipient = '12025550100';
const scopes = ['whatsapp_business_management', 'whatsapp_business_messaging'];
const identity = { studioId: '1'.repeat(24), generation: '2'.repeat(32), mode: 'test', history: false };
const input = { studioId: identity.studioId, generation: identity.generation, token: 'synthetic-dashboard-token' };
const reply = { to: recipient, type: 'text', text: 'Offline test reply' };
const blocked = { code: 'META_CONFIGURATION', ambiguous: false };
const subscription = { whatsapp_business_api_data: { id: appId, name: 'StudioXOS QA' } };

function fixture(dashboard = false) {
  let now = 1800000000000;
  const env = {
    NODE_ENV: 'development', SAAS_ENABLED: 'true', STUDIO_META_ENABLED: 'true',
    STUDIO_META_SANDBOX_ID: 'a'.repeat(32), STUDIO_META_TEST_RUN: 'true', STUDIO_META_GRAPH_ENABLED: 'true',
    MONGO_URI: 'mongodb://127.0.0.1:30001/test_platform_aaaaaaaaaaaaaaaa?replicaSet=platform_aaaaaaaaaaaaaaaa',
    STUDIO_META_APP_ID: appId, STUDIO_META_APP_SECRET: 'synthetic-app-secret',
    STUDIO_META_KEY_ID: 'local', STUDIO_META_KEYS: JSON.stringify({ local: randomBytes(32).toString('base64') }),
    STUDIO_META_WORKSPACES: identity.studioId, STUDIO_META_TEST_STUDIO_ID: identity.studioId,
    STUDIO_META_TEST_PORTFOLIO_ID: portfolioId, STUDIO_META_TEST_WABA_ID: businessAccountId,
    STUDIO_META_TEST_PHONE_NUMBER_ID: phoneNumberId, STUDIO_META_TEST_RECIPIENT: recipient,
    STUDIO_META_SEND_ENABLED: 'true', STUDIO_META_SIGNUP_ENABLED: 'false',
    STUDIO_META_HISTORY_ENABLED: 'false', STUDIO_META_COEXISTENCE_ENABLED: 'false',
    ...(dashboard && { STUDIO_META_DASHBOARD_PROOF: 'confirmed' }),
  };
  const grant = { is_valid: true, app_id: appId, expires_at: now / 1000 + 120, scopes,
    granular_scopes: scopes.map(scope => ({ scope, target_ids: [businessAccountId] })) };
  const responses = {
    debug_token: { data: grant },
    [businessAccountId]: { id: businessAccountId, name: 'Test Messaging Account',
      account_review_status: 'APPROVED', owner_business_info: { id: portfolioId } },
    SANDBOX: { data: [{ id: phoneNumberId }] }, LIVE: { data: [] },
    [phoneNumberId]: { id: phoneNumberId, display_phone_number: displayPhone,
      is_on_biz_app: false, platform_type: 'CLOUD_API' },
    subscribed_apps: { data: [subscription] },
    messages: { messaging_product: 'whatsapp', contacts: [{ input: recipient }], messages: [{ id: 'wamid.offline' }] },
  };
  const calls = [];
  if (dashboard) {
    responses.SANDBOX = { data: [] };
    responses.LIVE = { data: [{ id: phoneNumberId }] };
    responses.ALL = { data: [{ id: phoneNumberId, account_mode: 'LIVE' }], paging: { cursors: { after: 'fixture' } } };
    responses[phoneNumberId].display_phone_number = '+1 555-010-0000';
    responses.subscribed_apps.data.push({ whatsapp_business_api_data: { id: '999999', name: 'Fictional listener' } });
  }
  const transport = async (href, init) => {
    const url = new URL(href);
    const path = url.pathname.split('/').at(-1);
    calls.push({ url, path, ...init });
    const key = path === 'phone_numbers' ? JSON.parse(url.searchParams.get('filtering'))?.[0].value ?? 'ALL' : path;
    const value = responses[key];
    if (typeof value === 'function') return value();
    return Response.json(value);
  };
  const create = (config = env) => createMetaGrant({ env: config, transport, clock: () => now });
  const provider = create();
  const verify = () => provider.verifyTestSender(input);
  const connection = async () => ({ ...identity, ...await verify() });
  return { env, calls, grant, responses, create, provider, verify, connection, transport, tick: ms => { now += ms; } };
}

test('a synthetic dashboard lookalike cannot match the fixed proof during grant creation or before POST', async () => {
  const { env, verify, calls, transport } = fixture(true);
  await assert.rejects(verify(), { code: 'META_OWNERSHIP' });
  const graph = createGraphAdapter({ appId, appSecret: env.STUDIO_META_APP_SECRET, dashboardEnv: env, transport });
  await assert.rejects(graph.send({ ...reply, phoneNumberId }, input.token, assert.fail), { code: 'META_OWNERSHIP' });
  const reads = ['debug_token', businessAccountId, 'phone_numbers', 'phone_numbers', 'phone_numbers',
    phoneNumberId, 'subscribed_apps'];
  assert.deepEqual(calls.map(call => call.path), [...reads, ...reads]);
  assert.ok(calls.every(call => call.method === 'GET' && call.url.pathname.startsWith('/v27.0/')));
  assert.equal(calls[4].url.searchParams.get('fields'), 'id,account_mode');
  assert.equal(calls[4].url.searchParams.has('filtering'), false);
});

test('dashboard confirmation cannot relax the owner, exact phone, account mode or subscription checks', async () => {
  for (const [key, change, expected] of [
    [businessAccountId, { name: 'Test WhatsApp Business Account' }, 2],
    [businessAccountId, { owner_business_info: { id: '999999' } }, 2],
    ['SANDBOX', { data: [{ id: phoneNumberId }] }, 3],
    ['LIVE', { data: [{ id: '999999' }] }, 4],
    ['LIVE', { data: [{ id: phoneNumberId }, { id: '999999' }] }, 4],
    ['ALL', { data: [{ id: phoneNumberId }] }, 5],
    ['ALL', { data: [{ id: phoneNumberId, account_mode: 'SANDBOX' }] }, 5],
    ['ALL', { paging: { next: 'https://example.invalid/more' } }, 5],
    [phoneNumberId, { id: '999999' }, 6],
    ['subscribed_apps', { data: [subscription] }, 7],
    ['subscribed_apps', { data: [subscription, subscription] }, 7],
    ['subscribed_apps', { data: [subscription, subscription, subscription] }, 7],
    ['subscribed_apps', { paging: { next: 'https://example.invalid/more' } }, 7],
  ]) {
    const { verify, calls, responses } = fixture(true);
    Object.assign(responses[key], change);
    await assert.rejects(verify(), { code: 'META_OWNERSHIP' });
    assert.equal(calls.length, expected);
    assert.ok(calls.every(call => call.method === 'GET'));
  }
});

test('dashboard proof cannot be enabled for signup or applied to an ordinary sealed sender', async () => {
  const { connection, create, env, calls } = fixture();
  const active = await connection();
  const approved = { ...env, STUDIO_META_DASHBOARD_PROOF: 'confirmed' };
  for (const extra of [{ STUDIO_META_TEST_RUN: 'false' }, { STUDIO_META_SIGNUP_ENABLED: 'true' },
    { STUDIO_META_DASHBOARD_PROOF: true }, { STUDIO_META_DASHBOARD_PROOF: 'true' }]) {
    assert.throws(() => create({ ...approved, ...extra }), blocked);
  }
  await assert.rejects(create(approved).send(active, reply, assert.fail), { code: 'META_CREDENTIALS' });
  assert.equal(calls.length, 6);
});

test('developer test grant performs six read-only checks and never registers or subscribes the sender', async () => {
  const { provider, connection, calls, env } = fixture();
  const active = await connection();
  const { sealed, ...binding } = active;
  assert.deepEqual(binding, { ...identity, portfolioId, businessAccountId, phoneNumberId, displayPhone });
  assert.match(sealed, /^v1\.local\./);
  assert.doesNotMatch(JSON.stringify(active), /synthetic|registrationPin|access_token/);
  assert.equal(provider.check(active), true);
  await assert.rejects(provider.activate(active), blocked);
  await assert.rejects(provider.verify({ ...identity, mode: 'new', code: 'synthetic', portfolioId,
    businessAccountId, phoneNumberId }), blocked);
  assert.deepEqual(calls.map(c => c.path), ['debug_token', businessAccountId, 'phone_numbers', 'phone_numbers',
    phoneNumberId, 'subscribed_apps']);
  assert.equal(calls.at(-1).url.href, 'https://graph.facebook.com/' + GRAPH_VERSION + '/' + businessAccountId + '/subscribed_apps');
  assert.equal(calls.at(-1).body, undefined);
  for (const call of calls) {
    assert.equal(call.method, 'GET');
    assert.equal(call.redirect, 'error');
    assert.equal(call.url.origin, 'https://graph.facebook.com');
    assert.ok(call.url.pathname.startsWith('/' + GRAPH_VERSION + '/'));
    assert.equal(call.headers.Authorization, 'Bearer ' + (call.path === 'debug_token'
      ? appId + '|' + env.STUDIO_META_APP_SECRET : input.token));
  }
  assert.equal(calls[0].url.searchParams.get('input_token'), input.token);
  assert.ok(calls[1].url.searchParams.get('fields').split(',').includes('name'));
  for (const [index, value] of [[2, 'SANDBOX'], [3, 'LIVE']]) {
    assert.equal(calls[index].url.pathname, '/' + GRAPH_VERSION + '/' + businessAccountId + '/phone_numbers');
    assert.deepEqual(JSON.parse(calls[index].url.searchParams.get('filtering')),
      [{ field: 'account_mode', operator: 'EQUAL', value }]);
  }
});

test('server-only verification rejects non-disposable configurations, wrong identities and client-selected assets', async () => {
  const { env, calls, create, provider } = fixture();
  for (const override of [
    { NODE_ENV: 'production' }, { MONGO_URI: 'mongodb://127.0.0.1:27017/studio' },
    { STUDIO_META_SANDBOX_ID: undefined }, { STUDIO_META_TEST_RUN: undefined }, { STUDIO_META_TEST_RUN: true },
    { STUDIO_CONNECT_SIMULATION: 'true' }, { STUDIO_LOCAL_PREVIEW: 'true' }, { STUDIO_META_GRAPH_ENABLED: 'false' },
    { STUDIO_META_SIGNUP_ENABLED: 'true' }, { STUDIO_META_HISTORY_ENABLED: 'true' },
    { STUDIO_META_COEXISTENCE_ENABLED: 'true' }, { STUDIO_META_TEST_PHONE_NUMBER_ID: '*' },
    { STUDIO_META_WORKSPACES: identity.studioId + ',' + '7'.repeat(24) },
  ]) await assert.rejects(async () => create({ ...env, ...override }).verifyTestSender(input), blocked);
  for (const change of [{ token: '' }, { token: 'bad token' }, { generation: '' }, { mode: 'new' }, { phoneNumberId }]) {
    await assert.rejects(provider.verifyTestSender({ ...input, ...change }), { code: 'META_INPUT' });
  }
  await assert.rejects(provider.verifyTestSender({ ...input, studioId: '8'.repeat(24) }), blocked);
  assert.equal(calls.length, 0);
});

test('a temporary dashboard credential needs exact app and WABA scope on both permissions', async () => {
  for (const change of [
    { is_valid: false }, { app_id: '999999' }, { expires_at: undefined }, { expires_at: 0 }, { expires_at: 1 },
    { data_access_expires_at: 1 }, { scopes: [scopes[0]] }, { granular_scopes: undefined },
    { granular_scopes: [{ scope: scopes[1], target_ids: [businessAccountId] }] },
    { granular_scopes: scopes.map(scope => ({ scope })) },
    { granular_scopes: scopes.map(scope => ({ scope, target_ids: [businessAccountId, '999999'] })) },
  ]) {
    const { grant, verify, calls } = fixture();
    Object.assign(grant, change);
    await assert.rejects(verify(), { code: 'META_REVOKED' });
    assert.deepEqual(calls.map(c => c.path), ['debug_token']);
  }
});

test('a test account name alone cannot qualify a live, unverified, mixed or ambiguous phone', async () => {
  for (const [key, change, code = 'META_OWNERSHIP'] of [
    [businessAccountId, { owner_business_info: { id: '999999' } }],
    [businessAccountId, { id: '999999' }], [businessAccountId, { name: 'Studio' }],
    [businessAccountId, { account_review_status: 'REJECTED' }, 'META_RESTRICTED'],
    ['SANDBOX', { data: [] }], ['SANDBOX', { data: [{ id: '999999' }] }],
    ['SANDBOX', { data: [{ id: phoneNumberId, account_mode: 'LIVE' }] }],
    ['SANDBOX', { data: [{ id: phoneNumberId }, { id: '999999' }] }],
    ['SANDBOX', { paging: { next: 'https://example.invalid/' } }],
    ['LIVE', { data: [{ id: phoneNumberId }] }], ['LIVE', { data: [{ id: '999999' }] }],
    ['LIVE', { data: undefined }], ['LIVE', { paging: { next: 'https://example.invalid/' } }],
    [phoneNumberId, { id: '999999' }], [phoneNumberId, { display_phone_number: input.token }],
    [phoneNumberId, { platform_type: 'NOT_APPLICABLE' }, 'META_INELIGIBLE'],
    [phoneNumberId, { account_mode: 'LIVE' }, 'META_INELIGIBLE'],
    [phoneNumberId, { is_on_biz_app: true }, 'META_INELIGIBLE'],
  ]) {
    const { responses, verify, calls } = fixture();
    Object.assign(responses[key], change);
    await assert.rejects(verify(), { code });
    assert.ok(calls.every(c => c.method === 'GET'));
  }
});

test('test sender rejects ambiguous or overridden app subscriptions both at setup and before sending', async () => {
  const other = { whatsapp_business_api_data: { id: '999999' } };
  for (const data of [
    {}, { data: {} }, { data: [] }, { data: [null] }, { data: [{ id: appId }] },
    { data: [other] }, { data: [subscription, other] }, { data: [subscription, subscription] },
    { data: [{ ...subscription, override_callback_uri: 'https://other.invalid/hook' }] },
    { data: [{ ...subscription, override_callback_uri: '' }] },
    { data: [subscription], paging: { next: 'https://other.invalid/next' } },
    { data: [subscription], paging: { previous: 'https://other.invalid/previous' } },
  ]) {
    const first = fixture();
    first.responses.subscribed_apps = data;
    await assert.rejects(first.verify(), { code: 'META_OWNERSHIP' });
    assert.equal(first.calls.length, 6);
    assert.ok(first.calls.every(call => call.method === 'GET'));
    const second = fixture();
    const active = await second.connection();
    second.responses.subscribed_apps = data;
    await assert.rejects(second.provider.send(active, reply), { code: 'META_OWNERSHIP' });
    assert.equal(second.calls.length, 7);
    assert.ok(second.calls.every(call => call.method === 'GET'));
  }
});

test('test sender stops on a failed subscription read, expired grant or changed consent during the final GET', async () => {
  for (const reason of ['network', 'expired', 'disabled', 'policy']) {
    const { connection, provider, responses, calls, tick, env } = fixture();
    const active = await connection();
    let fetched = false;
    responses.subscribed_apps = () => {
      if (reason === 'network') throw new Error(input.token);
      if (reason === 'expired') tick(120000);
      if (reason === 'disabled') env.STUDIO_META_SEND_ENABLED = 'false';
      fetched = true;
      return Response.json({ data: [subscription] });
    };
    const codes = { network: 'META_UNAVAILABLE', expired: 'META_REVOKED', disabled: 'META_CONFIGURATION',
      policy: 'META_INBOX_POLICY' };
    await assert.rejects(provider.send(active, reply, async () => {
      assert.ok(fetched);
      if (reason === 'policy') throw Object.assign(new Error('Blocked'), { code: 'META_INBOX_POLICY' });
    }), error => error.code === codes[reason] && !error.message.includes(input.token));
    assert.equal(calls.length, 7);
    assert.ok(calls.every(call => call.method === 'GET'));
  }
});

test('verified grant stays bound to one disposable marker and recipient across rotation and restart', async () => {
  const { connection, env, calls, provider, create, responses, tick, grant } = fixture();
  responses[businessAccountId].name = 'Test WhatsApp Business Account';
  grant.data_access_expires_at = grant.expires_at - 90;
  const active = await connection();
  active.sealed = provider.rotate(active);
  for (const override of [{ STUDIO_META_SANDBOX_ID: 'c'.repeat(32) }, { STUDIO_META_TEST_RECIPIENT: '12025550101' }]) {
    assert.throws(() => create({ ...env, ...override }).check(active), { code: 'META_CREDENTIALS' });
  }
  for (const change of [{ mode: 'new' }, { history: true }]) {
    await assert.rejects(provider.send({ ...active, ...change }, reply), { code: 'META_INPUT' });
  }
  await assert.rejects(provider.send({ ...active, phoneNumberId: '999999' }, reply), blocked);
  await assert.rejects(provider.send(active, { ...reply, to: '12025550101' }), blocked);
  env.STUDIO_META_SEND_ENABLED = 'false';
  await assert.rejects(provider.send(active, reply), blocked);
  env.STUDIO_META_SEND_ENABLED = 'true';
  assert.deepEqual(await create().send(active, reply), { id: 'wamid.offline' });
  env.STUDIO_META_TEST_RUN = 'false';
  await assert.rejects(provider.send(active, reply), blocked);
  env.STUDIO_META_TEST_RUN = 'true';
  tick(30000);
  await assert.rejects(provider.send(active, reply), { code: 'META_REVOKED' });
  assert.equal(calls.length, 8);
  assert.equal(calls.at(-2).url.href, calls[5].url.href);
  assert.equal(calls.at(-2).method, 'GET');
  assert.equal(calls.at(-1).method, 'POST');
  assert.equal(calls.at(-1).url.pathname, '/' + GRAPH_VERSION + '/' + phoneNumberId + '/messages');
  assert.equal(JSON.parse(calls.at(-1).body).to, recipient);
});

test('verification stops on configuration drift and suppresses failure details containing secrets', async () => {
  const { env, calls, responses, verify, grant } = fixture();
  responses.debug_token = () => {
    env.STUDIO_META_TEST_WABA_ID = '999999';
    return Response.json({ data: grant });
  };
  await assert.rejects(verify(), { code: 'META_UNAVAILABLE' });
  assert.equal(calls.length, 1);
  env.STUDIO_META_TEST_WABA_ID = businessAccountId;
  responses.debug_token = () => { throw new Error(input.token + env.STUDIO_META_APP_SECRET); };
  await assert.rejects(verify(), error => {
    assert.doesNotMatch(JSON.stringify(error) + error.stack, /synthetic/);
    return error.code === 'META_UNAVAILABLE';
  });
});
