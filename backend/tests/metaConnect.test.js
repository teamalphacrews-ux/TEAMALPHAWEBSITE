'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const createRouter = require('../routes/metaConnect');
const { createGraphAdapter, createSimulatedProvider, simulatedAssets } = require('../services/metaConnect');

const actor = { owner: true, id: 'owner-a' };
const options = { mode: 'coexistence', history: true, acknowledged: true };
const wizardTest = globalThis[Symbol.for('sx.connect.fixture')] ? test : test.skip;

function fixture(localStore) {
  let time = 1800000000000;
  const all = new Map();
  const env = { NODE_ENV: 'test', STUDIO_CONNECT_SIMULATION: 'true', STUDIO_CONNECT_HISTORY: 'true' };
  const store = localStore || {
    owner: phone => [...all].find(([,d]) => d.connection?.phoneNumberId === phone)?.[0] ?? null,
    read: id => structuredClone(all.get(id) || {}),
    change(id, action) {
      const copy = this.read(id);
      const result = action(copy);
      all.set(id, copy);
      return result;
    },
  };
  const router = createRouter({ store, env, clock: () => time });
  function dispatch(url, body, user = actor, studioId = 'alpha') {
    return new Promise((resolve, reject) => {
      const req = { method: body === undefined ? 'GET' : 'POST', actor: user, studioId, body, url, headers: {} };
      const res = {
        code: 200, set() { return this; }, status(code) { this.code = code; return this; },
        json(data) { resolve({ status: this.code, ...data }); },
      };
      router.handle(req, res, reject);
    });
  }
  return { dispatch, env, store, tick: ms => { time += ms; } };
}

test('Meta Connect routes are unavailable outside the disposable test harness', async () => {
  const f = fixture();
  f.env.NODE_ENV = 'production';
  assert.equal((await f.dispatch('/begin', options)).status, 404);
  f.env.NODE_ENV = 'test';
  f.env.STUDIO_CONNECT_SIMULATION = 'false';
  assert.equal((await f.dispatch('/begin', options)).status, 404);
  assert.deepEqual(f.store.read('alpha'), {});
});

wizardTest('owner-only wizard rejects client tenant IDs, real codes, missing acknowledgement and disabled imports', async () => {
  const f = fixture();
  for (const path of ['/begin', '/finish', '/disconnect']) {
    assert.equal((await f.dispatch(path, {}, { id: 'staff', owner: false })).status, 403);
  }
  assert.equal((await f.dispatch('/begin', { ...options, studioId: 'other' })).status, 400);
  assert.equal((await f.dispatch('/begin', { ...options, acknowledged: false })).code, 'META_ACK');
  assert.equal((await f.dispatch('/begin', { ...options, mode: 'new' })).status, 400);
  assert.equal((await f.dispatch('/finish', { code: 'attempt-to-supply-code' })).status, 400);
  f.env.STUDIO_CONNECT_HISTORY = 'false';
  assert.equal((await f.dispatch('/begin', options)).status, 403);
});

wizardTest('a studio-bound owner can complete once, receive only safe status, disconnect, and reconnect', async () => {
  const f = fixture();
  const { state } = await f.dispatch('/begin', options);
  assert.equal(typeof state, 'string');
  assert.ok(!JSON.stringify(f.store.read('alpha')).includes(state));
  assert.equal((await f.dispatch('/finish', { state }, { ...actor, id: 'other' })).status, 409);
  assert.equal((await f.dispatch('/finish', { state }, actor, 'second')).status, 409);
  const pair = await Promise.all([f.dispatch('/finish', { state }), f.dispatch('/finish', { state })]);
  assert.deepEqual(pair.map(r => r.status).sort(), [200, 409]);
  const connected = await f.dispatch('/');
  assert.ok(connected.connected && connected.simulation && connected.history);
  assert.equal(connected.phoneNumberId, simulatedAssets('alpha').phoneNumberId);
  assert.deepEqual(Object.keys(f.store.read('alpha').connection.requests), ['smb_app_state_sync', 'history']);
  assert.doesNotMatch(JSON.stringify(connected), /token|secret|requests|lease/i);
  assert.equal((await f.dispatch('/finish', { state })).status, 409);
  assert.equal((await f.dispatch('/disconnect', {})).connected, false);
  assert.equal(f.store.owner(connected.phoneNumberId), null);
  const fresh = await f.dispatch('/begin', { ...options, history: false });
  const next = await f.dispatch('/finish', { state: fresh.state });
  assert.equal(next.phoneNumberId, connected.phoneNumberId);
  assert.ok(next.connectedAt > connected.connectedAt);
  assert.deepEqual(f.store.read('alpha').connection.requests, {});
});

wizardTest('expired, superseded, cancelled and conflicting signups never activate a sender', async () => {
  const f = fixture();
  const start = async () => (await f.dispatch('/begin', options)).state;
  const old = await start(), current = await start();
  assert.equal((await f.dispatch('/finish', { state: old })).status, 409);
  f.tick(300000);
  assert.equal((await f.dispatch('/finish', { state: current })).status, 409);
  const cancel = await start();
  assert.equal((await f.dispatch('/finish', { state: cancel, scenario: 'cancel' })).state, 'cancelled');
  assert.equal((await f.dispatch('/finish', { state: cancel })).status, 409);
  const disconnected = await start();
  const finish = f.dispatch('/finish', { state: disconnected });
  await f.dispatch('/disconnect', {});
  assert.equal((await finish).status, 409);
  f.store.owner = () => 'another-studio';
  assert.equal((await f.dispatch('/finish', { state: await start() })).code, 'META_CONFLICT');
  assert.equal((await f.dispatch('/')).connected, false);
});

wizardTest('new-number setup and restricted, billing, ineligible and revoked outcomes fail closed', async () => {
  const f = fixture();
  for (const [scenario, outcome] of [['restricted',409],['ineligible',409],['billing',409],['revoked',403]]) {
    const fresh = await f.dispatch('/begin', { mode: 'new', acknowledged: false, history: false });
    assert.equal((await f.dispatch('/finish', { state: fresh.state })).connected, true);
    const { state } = await f.dispatch('/begin', options);
    assert.equal((await f.dispatch('/finish', { state, scenario })).status, outcome);
    assert.equal((await f.dispatch('/')).connected, false);
    assert.equal((await f.dispatch('/finish', { state })).status, 409);
  }
});

const sender = '99112233', phone = '12025550189', bsuid = 'IN.abc123';
const message = { phoneNumberId: sender, to: phone, type: 'text', text: 'Synthetic enquiry' };
test('Graph adapter constructs fixed-origin requests for phone, BSUID, positional template, media and interactive replies', async () => {
  assert.throws(() => createGraphAdapter(), { code: 'META_TRANSPORT' });
  let body;
  const graph = createGraphAdapter({ transport: async (url, init) => {
    assert.equal(url, 'https://graph.facebook.com/v25.0/' + sender + '/messages');
    assert.equal(init.method, 'POST');
    assert.equal(init.headers.Authorization, 'Bearer dummy-token');
    assert.equal(init.redirect, 'error');
    body = JSON.parse(init.body);
    return Response.json({ messaging_product: 'whatsapp', messages: [{ id: 'wamid.fake' }] });
  } });
  const send = patch => graph.send({ ...message, ...patch }, 'dummy-token');
  assert.deepEqual(await send({}), { id: 'wamid.fake' });
  assert.equal(body.to, phone);
  assert.equal(body.text.preview_url, false);
  await send({ to: bsuid, type: 'template', template: { name: 'quote_ready', language: 'en_IN', parameters: ['test'] } });
  assert.equal(body.recipient, bsuid);
  assert.equal(body.to, undefined);
  assert.equal(body.template.components[0].parameters[0].text, 'test');
  await send({ type: 'document', mediaId: '122223', filename: 'test.pdf' });
  assert.deepEqual(body.document, { filename: 'test.pdf', id: '122223' });
  await send({ type: 'interactive', buttons: [{ id: 'team', title: 'Ask the team' }], replyTo: 'wamid.previous' });
  assert.equal(body.interactive.action.buttons[0].reply.id, 'team');
  assert.equal(body.context.message_id, 'wamid.previous');
  for (const patch of [{ phoneNumberId: '../' }, { to: 'studio' }, { type: 'template' }, { type: 'image', mediaId: 'https://invalid.test' }]) {
    await assert.rejects(send(patch), { code: 'META_INPUT' });
  }
  assert.match((await createSimulatedProvider().send(message)).id, /^wamid\.sim\./);
});

test('Graph transport failures redact all response details and retain ambiguous outcomes', async () => {
  for (const [status, code, ambiguous] of [[429,'META_THROTTLED',false],[502,'META_UNAVAILABLE',true],[401,'META_REVOKED',false],[200,'META_UNAVAILABLE',true]]) {
    const graph = createGraphAdapter({ transport: async () => Response.json({ detail: 'private-token' }, { status }) });
    await assert.rejects(graph.send(message, 'private-token'), err => err.code === code && err.ambiguous === ambiguous && !err.message.includes('private-token'));
  }
  const timeout = createGraphAdapter({ transport: async () => { throw new Error('private-token'); } });
  await assert.rejects(timeout.send(message, 'private-token'), { code: 'META_UNAVAILABLE', ambiguous: true });
});

test('Graph checks selected business, grant, number and eligibility before any subscription or registration', async () => {
  const appId = '811111', assets = simulatedAssets('test');
  let mode, failure, posts;
  const adapter = createGraphAdapter({ appId, appSecret: 'fake', transport: async (url, init) => {
    const path = new URL(url).pathname.split('/').at(-1);
    if (init.method === 'POST') posts.push(path);
    if (path === 'access_token') return Response.json({ access_token: 'testonly' });
    if (path === 'debug_token') return Response.json({ data: { app_id: appId, is_valid: true,
      scopes: failure === 'scope' ? [] : ['whatsapp_business_management', 'whatsapp_business_messaging'] } });
    if (path === assets.businessAccountId) return Response.json({ id: path, account_review_status: 'APPROVED',
      owner_business_info: { id: failure === 'portfolio' ? '90001' : assets.portfolioId } });
    if (path === 'phone_numbers') return Response.json({ data: failure === 'phone' ? [] : [{ id: assets.phoneNumberId }] });
    if (path === assets.phoneNumberId) return Response.json({ id: path, is_on_biz_app: mode === 'coexistence',
      platform_type: mode === 'coexistence' ? 'CLOUD_API' : 'NOT_APPLICABLE', display_phone_number: assets.displayPhone });
    return Response.json({ success: true, request_id: 'fixture' });
  } });
  const verify = () => adapter.onboard({ ...assets, code: 'local', mode, registrationPin: '113355',
    history: mode === 'coexistence', assertAvailable() {} });
  mode = 'coexistence';
  for (failure of ['scope','portfolio','phone']) {
    posts = [];
    await assert.rejects(verify(), { code: failure === 'scope' ? 'META_REVOKED' : 'META_OWNERSHIP' });
    assert.deepEqual(posts, []);
  }
  failure = null;
  await verify();
  assert.deepEqual(posts, ['subscribed_apps','smb_app_data','smb_app_data']);
  posts = [];
  mode = 'new';
  await verify();
  assert.deepEqual(posts, ['subscribed_apps','register']);
});


wizardTest('disposable SQLite preserves one-time signup across a restart and isolates queued jobs on disconnect', async t => {
  const store = require('../services/connectStore').createStore();
  t.after(() => store.close());
  const studio = 'abc123abc123abc123abc123';
  store.seed({ studioId: studio, enabled: true, threads: [], outbox: [] });
  const f = fixture(store);
  const call = (path, body) => f.dispatch(path, body, actor, studio);
  const { state } = await call('/begin', options);
  store.reopen();
  const connected = await call('/finish', { state });
  assert.ok(connected.connected);
  store.reopen();
  assert.equal((await call('/finish', { state })).status, 409);
  assert.equal(store.ownerOfAccount(connected.businessAccountId), studio);
  store.intake([{ fingerprint: 'pending', studio, epoch: String(connected.connectedAt), change: {} }]);
  store.change(studio, data => { data.outbox.push({ state: 'queued' }); });
  await call('/disconnect', {});
  assert.equal(store.read(studio).outbox[0].state, 'cancelled');
  const again = await call('/begin', options);
  assert.ok((await call('/finish', { state: again.state })).connected);
  store.drain(() => assert.fail('Old events must not reach this connection.'));
  assert.equal(store.count('quarantined'), 1);
});
