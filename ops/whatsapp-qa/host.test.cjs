'use strict';

// Only run with the isolated image. Docker disables external networking.
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomBytes, createHmac } = require('node:crypto');
const { loadSettings, createIngress } = require('../../backend/scripts/whatsappQaHost.cjs');
const key = () => randomBytes(32).toString('hex');
const until = () => new Date(Date.now() + 30 * 60 * 1000).toISOString();
const hook = '/api/studio-connect/webhook';
const query = token => hook + '?hub.mode=subscribe&hub.challenge=7813&hub.verify_token=' + encodeURIComponent(token);
const config = { verifyToken: key(), validUntil: until() };
const settings = value => loadSettings(JSON.stringify(value));

async function serve(t, opts) {
  const logs = [];
  const server = createIngress({ ...opts, log: s => logs.push(s) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const request = (path, init) => fetch('http://127.0.0.1:' + server.address().port + path,
    { ...init, redirect: 'error', signal: AbortSignal.timeout(10000) });
  return { request, logs, suffix: logs[0].split(' ').at(-1) };
}

test('host refuses old settings, alternate destinations and missing consent', () => {
  for (const bad of [null, {}, { ...config, validUntil: new Date(0).toISOString() },
    { ...config, validUntil: new Date(Date.now() + 36000000).toISOString() },
    { ...config, verifyToken: 'short' }, { ...config, webhookPort: 3000 },
    { ...config, MONGO_URI: 'mongodb://invalid.test' }, { ...config, allowOneTestReply: false }]) {
    assert.throws(() => settings(bad));
  }
  assert.equal(settings(config).config, undefined);
});

test('dashboard confirmation requires the complete private input and preserves the fixed port', () => {
  const { syntheticConfig } = require('../../backend/tests/metaRoundTripFixture');
  const { webhookPort, ...input } = syntheticConfig();
  const consent = { ...input, ...config, confirmDashboardTest: true };
  assert.equal(settings(consent).config.confirmDashboardTest, true);
  assert.equal(settings(consent).config.webhookPort, 19443);
  for (const bad of [{ ...config, confirmDashboardTest: true }, { ...consent, allowOneTestReply: false },
    { ...consent, confirmDashboardTest: 'true' }, { ...consent, confirmDashboardTest: false },
    { ...consent, webhookPort }, { ...consent, recipient: undefined }]) assert.throws(() => settings(bad));
});

test('no management access, no restart replay and verification alone cannot start a send', async t => {
  const launch = () => assert.fail('Must not start a test');
  const idle = await serve(t, { launch });
  assert.equal(await (await idle.request('/healthz')).text(), 'ok');
  assert.equal((await idle.request(query(config.verifyToken))).status, 403);
  const initial = await serve(t, { settings: settings(config), launch });
  const token = config.verifyToken + '.' + initial.suffix;
  assert.equal((await initial.request('/api/studio-connect/inbox')).status, 404);
  assert.equal((await initial.request(query(token) + '&hub.mode=subscribe')).status, 403);
  assert.equal((await initial.request(hook, { method: 'POST' })).status, 403);
  assert.equal(await (await initial.request(query(token))).text(), '7813');
  assert.equal((await initial.request(query(token))).status, 403);
  assert.equal((await initial.request(hook, { method: 'POST' })).status, 403);
  const next = await serve(t, { settings: settings(config), launch });
  assert.equal((await next.request(query(token))).status, 403);
  assert.ok(!initial.logs.join('').includes(config.verifyToken));
});

test('Meta mirrored challenge fields must be complete, unique and identical', async t => {
  const host = await serve(t, { settings: settings(config), launch: () => assert.fail('verification only') });
  const token = config.verifyToken + '.' + host.suffix;
  const mirrored = query(token) + '&hub_mode=subscribe&hub_challenge=7813&hub_verify_token=' + token;
  for (const bad of [mirrored.replace('hub_challenge=7813', 'hub_challenge=123'),
    mirrored.replace('hub_mode=', 'other='), mirrored.replace('hub_verify_token=', 'hub_verify_token=bad'),
    mirrored + '&extra=1', query(token) + '&hub_mode=subscribe', mirrored.replace('hub_mode=', 'hub.mode=')]) {
    assert.equal((await host.request(bad)).status, 403);
  }
  assert.equal(await (await host.request(mirrored)).text(), '7813');
  assert.equal((await host.request(mirrored)).status, 403);
});

test('separate pair mode verifies exactly two deliveries and three messages on disposable MongoDB', {
  timeout: 90000,
}, async t => {
  const { isolatedRegistry } = require('../../backend/tests/metaReplicaFixture');
  const { harness } = require('../../backend/tests/metaRoundTripFixture');
  const { verifyPair } = require('../../backend/scripts/metaDirectCheck.cjs');
  const db = await isolatedRegistry(t);
  const pair = {};
  const h = await harness(t, db, undefined, undefined, pair);
  const { webhookPort, ...input } = h.config;
  const consent = { ...input, validUntil: until() };
  assert.deepEqual(settings(consent).config, h.config);
  assert.throws(() => settings({ ...consent, allowOneTestReply: true }));
  assert.throws(() => settings({ ...consent, allowTestMediaAndTemplate: 'true' }));
  const result = await h.run(prompt => h.post({ messages: [h.inbound(prompt)] }),
    id => h.post({ statuses: [h.status(id, 'delivered')] }));
  assert.equal(pair.uploads, 1);
  assert.equal(pair.checks, 2);
  assert.deepEqual(h.sent.map(m => m.type), ['image', 'template']);
  const { Message } = require('../../backend/models/MetaInbox').metaInboxModels(db.mongoose);
  const tenant = db.mongoose.connection.getClient().db(h.session.studio.databaseName);
  await verifyPair(tenant.collection(Message.collection.name), db.mongoose.connection.db.collection(Message.collection.name),
    { threadId: result.threadId }, h.session.prompt, result.receipts);
});

test('private callback preserves signed bytes through StudioXOS, one delivery and MongoDB readback', {
  timeout: 90000,
}, async t => {
  const { isolatedRegistry } = require('../../backend/tests/metaReplicaFixture');
  const { harness } = require('../../backend/tests/metaRoundTripFixture');
  const { listen } = require('../../backend/tests/metaRoundTrip');
  const db = await isolatedRegistry(t);
  const { replyInInbox } = require('../../frontend/.vite/connect/metaLiveInbox.cjs');
  assert.equal(typeof replyInInbox, 'function');
  const h = await harness(t, db, undefined, replyInInbox);
  const { webhookPort, ...testConfig } = h.config;
  await listen(h.session.webhook, webhookPort, t);
  let launches = 0, finish;
  const host = await serve(t, {
    settings: settings({ ...testConfig, validUntil: until() }),
    launch(input, ready, done) {
      assert.deepEqual(input, h.config);
      launches++;
      ready(h.session.prompt.slice(-12));
      finish = done;
    },
  });
  const token = h.config.verifyToken + '.' + host.suffix;
  assert.equal((await host.request(query('wrong'))).status, 403);
  assert.equal(await (await host.request(query(token))).text(), '7813');
  assert.equal((await host.request(query(token))).status, 403);
  assert.equal(launches, 1);
  assert.equal((await host.request('/api/studio-connect/connection')).status, 404);
  assert.equal((await host.request(hook + '?extra=1', { method: 'POST' })).status, 404);
  async function post(input, tamper = false) {
    const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [
      { id: h.config.wabaId, changes: [{ field: 'messages', value: {
        messaging_product: 'whatsapp', metadata: { phone_number_id: h.config.phoneNumberId }, ...input,
      } }] },
    ] }, null, 2);
    const signature = createHmac('sha256', h.config.appSecret).update(body).digest('hex');
    const r = await host.request(hook, { method: 'POST', headers: {
      'content-type': 'application/json', 'x-hub-signature-256': 'sha256=' + signature,
    }, body: tamper ? body + ' ' : body });
    assert.equal(r.status, tamper ? 401 : 200);
  }
  const result = await h.run(async prompt => {
    const data = { messages: [h.inbound(prompt)] };
    await post(data, true);
    await post(data);
    await post(data);
  }, () => post({ statuses: [h.status('wamid.out', 'delivered')] }));
  assert.equal(h.sent.length, 1);
  assert.equal(result.status, 'delivered');
  const { Message } = require('../../backend/models/MetaInbox').metaInboxModels(db.mongoose);
  const tenant = db.mongoose.connection.getClient().db(h.session.studio.databaseName);
  assert.equal(await tenant.collection(Message.collection.name).countDocuments({ threadId: result.threadId }), 2);
  finish(true);
  assert.equal((await host.request(hook, { method: 'POST' })).status, 403);
  for (const value of [h.config.token, h.config.appSecret, h.config.verifyToken, h.config.recipient, h.session.prompt]) {
    assert.ok(!host.logs.join('').includes(value));
  }
});

test('dashboard mode accepts a single signed Meta fixture into an isolated inbox with no send route', {
  timeout: 100000,
}, async t => {
  const creds = { sampleOnly: true, appSecret: randomBytes(16).toString('hex'), validUntil: until() };
  for (const props of [{ token: key() }, { allowOneTestReply: true }, { verifyToken: key() }, { appSecret: 'bad' }]) {
    assert.throws(() => settings({ ...creds, ...props }));
  }
  const { request, logs } = await serve(t, {
    settings: settings(creds),
    launch: () => assert.fail('Phone workflow cannot be used'),
    forward: () => assert.fail('No external or private relay'),
  });
  assert.equal((await request(query(key()))).status, 403);
  const post = (text, tamper) => {
    const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: '0', changes: [
      { field: 'messages', value: { messaging_product: 'whatsapp',
        metadata: { phone_number_id: 'test-only' }, contacts: [{ profile: { name: 'Discarded' } }],
        messages: [{ id: 'ABGGFlA5Fpa', timestamp: '1660000000', from: '12025550100', type: 'text', text: { body: text } }] } },
    ] }] });
    const signature = createHmac('sha256', creds.appSecret).update(body).digest('hex');
    return request(hook, { method: 'POST', body: tamper ? body + ' ' : body, headers: {
      'content-type': 'application/json', 'x-hub-signature-256': 'sha256=' + signature,
    } });
  };
  const text = 'this is a text message';
  assert.equal((await post(text, true)).status, 401);
  assert.equal((await post('unrelated')).status, 422);
  assert.equal((await post(text)).status, 200);
  assert.equal((await post(text)).status, 403);
  const end = Date.now() + 90000;
  while (logs.length < 3 && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 200));
  assert.ok(logs.at(-1).includes('Disposable MongoDB closed.'));
  for (const sensitive of [creds.appSecret, text, '12025550100', 'Discarded']) {
    assert.ok(!logs.join('').includes(sensitive));
  }
});
