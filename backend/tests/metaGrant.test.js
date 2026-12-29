'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { createMetaGrant } = require('../services/metaGrant');
const { GRAPH_VERSION, simulatedAssets } = require('../services/metaConnect');

const studioId = '0123456789abcd0123456789';
const assets = simulatedAssets(studioId);
const { phoneNumberId, businessAccountId } = assets;
const identity = { studioId, generation: 'a'.repeat(32), mode: 'coexistence' };
const code = 'synthetic-code';
const token = 'synthetic-business-token';
const secret = 'synthetic-app-secret';
const appId = '8818877';
const message = { type: 'text', to: '12025550100', text: 'Offline test' };
const scopes = ['whatsapp_business_management', 'whatsapp_business_messaging'];
const key = () => randomBytes(32).toString('base64');

function fixture(mode = 'coexistence') {
  const env = { STUDIO_META_APP_ID: appId, STUDIO_META_APP_SECRET: secret,
    STUDIO_META_KEY_ID: 'old', STUDIO_META_KEYS: JSON.stringify({ old: key() }) };
  const calls = [];
  const responses = {
    access_token: { access_token: token, token_type: 'bearer' },
    debug_token: { data: { app_id: appId, is_valid: true, scopes,
      granular_scopes: scopes.map(scope => ({ scope, target_ids: [businessAccountId] })) } },
    [businessAccountId]: { id: businessAccountId, owner_business_info: { id: assets.portfolioId }, account_review_status: 'APPROVED' },
    phone_numbers: { data: [{ id: phoneNumberId }] },
    [phoneNumberId]: { id: phoneNumberId, display_phone_number: assets.displayPhone,
      is_on_biz_app: mode === 'coexistence', platform_type: mode === 'coexistence' ? 'CLOUD_API' : 'NOT_APPLICABLE' },
    subscribed_apps: { success: true },
    register: { success: true },
    smb_app_data: { request_id: 'synthetic-id' },
    messages: { messaging_product: 'whatsapp', messages: [{ id: 'wamid.synthetic' }] },
  };
  let now = 1800000000000;
  const clock = () => now;
  const transport = async (href, init) => {
    const url = new URL(href);
    const path = url.pathname.split('/').at(-1);
    calls.push({ url, path, ...init });
    const response = responses[path];
    if (response instanceof Error) throw response;
    return response instanceof Response ? response : Response.json(response);
  };
  const provider = createMetaGrant({ env, transport, clock });
  async function verified() {
    const details = await provider.verify({ ...identity, ...assets, mode, code });
    return { ...identity, mode, history: false, ...details };
  }
  return { env, calls, responses, clock, tick: advance => { now += advance; }, transport, provider, verified };
}

test('server-side verification uses fixed Graph GETs, derives unambiguous coexistence assets, then activates separately', async () => {
  const { provider, calls } = fixture();
  const verified = await provider.verify({ ...identity, businessAccountId, code });
  const { sealed, ...publicAssets } = verified;
  assert.deepEqual(publicAssets, assets);
  assert.match(sealed, /^v1\.old\./);
  assert.doesNotMatch(JSON.stringify(verified), /synthetic-/);
  assert.deepEqual(calls.map(c => c.path), ['access_token', 'debug_token', businessAccountId, 'phone_numbers', phoneNumberId]);
  for (const call of calls) {
    assert.equal(call.method, 'GET');
    assert.equal(call.url.origin, 'https://graph.facebook.com');
    assert.ok(call.url.pathname.startsWith('/' + GRAPH_VERSION + '/'));
    assert.equal(call.redirect, 'error');
    assert.equal(call.cache, 'no-store');
  }
  assert.deepEqual(Object.fromEntries(calls[0].url.searchParams), { client_id: appId, client_secret: secret, code });
  assert.equal(calls[1].url.searchParams.get('input_token'), token);
  assert.equal(calls[1].headers.Authorization, 'Bearer ' + appId + '|' + secret);
  const active = { ...identity, ...verified, history: true };
  const activated = await provider.activate(active);
  assert.deepEqual(activated.requests, { smb_app_state_sync: 'synthetic-id', history: 'synthetic-id' });
  assert.deepEqual(calls.slice(5).map(c => c.path), ['subscribed_apps', 'smb_app_data', 'smb_app_data']);
  assert.deepEqual(await provider.send(active, message), { id: 'wamid.synthetic' });
  assert.equal(calls.at(-1).url.pathname, '/' + GRAPH_VERSION + '/' + phoneNumberId + '/messages');
  for (const call of calls.slice(2)) {
    assert.equal(call.headers.Authorization, 'Bearer ' + token);
    assert.ok(!call.url.href.includes(token));
  }
});

test('new-number PIN survives key rotation and restart without becoming a database field', async () => {
  const { env, calls, clock, transport, verified } = fixture('new');
  const connection = await verified();
  assert.equal(calls.length, 5);
  const current = key();
  const overlap = { ...env, STUDIO_META_KEY_ID: 'current',
    STUDIO_META_KEYS: JSON.stringify({ ...JSON.parse(env.STUDIO_META_KEYS), current }) };
  const rotating = createMetaGrant({ env: overlap, clock, transport });
  const sealed = rotating.rotate(connection);
  assert.match(sealed, /^v1\.current\./);
  assert.notEqual(sealed, rotating.rotate(connection));
  const restarted = createMetaGrant({ env: { ...overlap, STUDIO_META_KEYS: JSON.stringify({ current }) }, clock, transport });
  await assert.rejects(restarted.activate(connection), { code: 'META_CREDENTIALS' });
  await assert.rejects(restarted.activate({ ...connection, sealed, history: true }), { code: 'META_INPUT' });
  assert.equal(calls.length, 5);
  const result = await restarted.activate({ ...connection, sealed });
  assert.deepEqual(result, { requests: {} });
  assert.deepEqual(calls.slice(5).map(c => c.path), ['subscribed_apps', 'register']);
  const body = JSON.parse(calls.at(-1).body);
  assert.match(body.pin, /^\d{6}$/);
  assert.equal(body.messaging_product, 'whatsapp');
  assert.doesNotMatch(JSON.stringify({ connection, sealed, result }), /"pin"|"registrationPin"|"token"/);
});

test('authentication binds each reservation to its studio, generation, mode, Meta app, business, WABA and number', async () => {
  const { provider, env, transport, clock, calls, verified } = fixture();
  const connection = await verified();
  const malformed = [
    { studioId: 'b'.repeat(24) }, { generation: 'c'.repeat(32) }, { mode: 'new' },
    { portfolioId: '123456' }, { businessAccountId: '555555' }, { phoneNumberId: '889999' },
    { sealed: 'plaintext' }, { sealed: connection.sealed + '.' }, { sealed: connection.sealed + '=' },
    ...[0, 1, 2, 3, 4].map(i => {
      const parts = connection.sealed.split('.');
      parts[i] = (parts[i][0] === 'A' ? 'B' : 'A') + parts[i].slice(1);
      return { sealed: parts.join('.') };
    }),
  ];
  for (const change of malformed) {
    await assert.rejects(provider.send({ ...connection, ...change }, message), { code: 'META_CREDENTIALS' });
    await assert.rejects(provider.activate({ ...connection, ...change }), { code: 'META_CREDENTIALS' });
  }
  const otherApp = createMetaGrant({ env: { ...env, STUDIO_META_APP_ID: '8833399' }, transport, clock });
  await assert.rejects(otherApp.send(connection, message), { code: 'META_CREDENTIALS' });
  await assert.rejects(provider.send(connection, { ...message, phoneNumberId: '123456' }), { code: 'META_INPUT' });
  assert.equal(calls.length, 5);
});

test('invalid grants, mismatched asset lists and unsafe new-number registration cannot trigger a POST', async () => {
  for (const [name, change, expected] of [
    ['debug_token', { data: { app_id: '888888', is_valid: true, scopes } }, 'META_REVOKED'],
    ['debug_token', { data: { app_id: appId, is_valid: true, scopes, expires_at: 1 } }, 'META_REVOKED'],
    ['debug_token', { data: { app_id: appId, is_valid: true, scopes,
      granular_scopes: [{ scope: scopes[0], target_ids: ['999999'] }] } }, 'META_REVOKED'],
    ['phone_numbers', { data: [{ id: phoneNumberId }, { id: '555555' }] }, 'META_OWNERSHIP'],
    ['phone_numbers', { data: [{ id: phoneNumberId }], paging: { next: 'https://invalid.example' } }, 'META_OWNERSHIP'],
    [phoneNumberId, { id: phoneNumberId, display_phone_number: token }, 'META_OWNERSHIP'],
  ]) {
    const { provider, calls, responses } = fixture();
    responses[name] = change;
    await assert.rejects(provider.verify({ ...identity, businessAccountId, code }), { code: expected });
    assert.ok(calls.every(c => c.method === 'GET'));
  }
  const { calls, verified, responses } = fixture('new');
  responses[phoneNumberId].platform_type = 'ON_PREMISE';
  await assert.rejects(verified(), { code: 'META_INELIGIBLE' });
  assert.ok(calls.every(c => c.method === 'GET'));
});

test('grant deadlines block activation and messaging, including after rotation', async () => {
  const { provider, responses, calls, verified, tick, clock } = fixture();
  responses.access_token.expires_in = 3600;
  responses.debug_token.data.expires_at = clock() / 1000 + 120;
  responses.debug_token.data.data_access_expires_at = clock() / 1000 + 30;
  const connection = await verified();
  connection.sealed = provider.rotate(connection);
  assert.equal(provider.check(connection), true);
  tick(30000);
  assert.throws(() => provider.check(connection), { code: 'META_REVOKED' });
  await assert.rejects(provider.send(connection, message), { code: 'META_REVOKED' });
  await assert.rejects(provider.activate(connection), { code: 'META_REVOKED' });
  assert.equal(calls.length, 5);
});

test('disconnect or expiry before each remote side effect stops the remaining onboarding steps', async () => {
  for (const mode of ['new', 'coexistence']) {
    for (let stop = 1; stop <= (mode === 'new' ? 2 : 3); stop++) {
      const { provider, calls, verified } = fixture(mode);
      const connection = { ...await verified(), history: mode === 'coexistence' };
      let attempts = 0;
      await assert.rejects(provider.activate(connection, async () => {
        if (++attempts === stop) throw new Error('Connection was superseded');
      }), /Connection was superseded/);
      assert.equal(calls.filter(c => c.method === 'POST').length, stop - 1);
    }
  }
  const { provider, calls, verified, responses, tick } = fixture();
  responses.access_token.expires_in = 10;
  const connection = await verified();
  await assert.rejects(provider.activate(connection, async () => tick(10000)), { code: 'META_REVOKED' });
  assert.equal(calls.length, 5);
});

test('provider rejects absent keys and disabled transports, never relays parser errors or upstream details', async () => {
  const { env, transport, responses, verified, provider } = fixture();
  for (const overrides of [
    { STUDIO_META_KEYS: undefined }, { STUDIO_META_KEYS: 'synthetic-key-malformed' },
    { STUDIO_META_KEYS: JSON.stringify({ old: randomBytes(31).toString('base64') }) },
    { STUDIO_META_KEY_ID: 'missing' }, { STUDIO_META_APP_SECRET: '' },
  ]) {
    assert.throws(() => createMetaGrant({ env: { ...env, ...overrides }, transport }), error => {
      assert.doesNotMatch(error.message, /synthetic/);
      return error.code === 'META_CONFIGURATION';
    });
  }
  for (const options of [{ NODE_ENV: 'production', STUDIO_META_GRAPH_ENABLED: 'true' },
    { NODE_ENV: 'development' }, { NODE_ENV: 'development', STUDIO_META_GRAPH_ENABLED: 'true', STUDIO_CONNECT_SIMULATION: 'true' }]) {
    assert.throws(() => createMetaGrant({ env: { ...env, ...options } }), { code: 'META_CONFIGURATION' });
  }
  const connection = await verified();
  responses.access_token = new Error([code, secret, token].join(' '));
  responses.messages = Response.json({ error: { message: token } }, { status: 500 });
  for (const op of [verified, () => provider.send(connection, message)]) {
    await assert.rejects(op(), error => {
      assert.doesNotMatch(error.stack + JSON.stringify(error), /synthetic/);
      return error.code === 'META_UNAVAILABLE';
    });
  }
});
