'use strict';

const assert = require('node:assert/strict');
const { randomBytes, createHmac } = require('node:crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const { verifySandbox, createMetaRegistry, registryModels } = require('../saas/metaRegistry');
const { createWorkspaceMiddleware } = require('../saas/access');
const { runInWorkspace, currentWorkspace, workspaceDatabase } = require('../saas/tenantContext');
const { createMetaInbox } = require('../services/metaInbox');
const { createMetaBusiness, revalidate } = require('../routes/metaBusiness');
const { tokenHash, createSessionVerifier } = require('../services/studioSecurity');
const { simulatedAssets } = require('../services/metaConnect');
const { createAuth } = require('../middleware/auth');
const { once } = require('node:events');
const http = require('node:http');
const { offlineMongo } = require('./metaInboxFixture');

const hex = size => randomBytes(size).toString('hex');
const workspace = (_id, ownerAccountId) => ({
  _id, databaseName: workspaceDatabase(_id), name: 'Synthetic ' + _id[0], state: 'active',
  ownerAccountId, subscriptionStatus: 'active', resetRevision: 0,
});
const a = workspace('a'.repeat(24), '1'.repeat(24)), b = workspace('b'.repeat(24), '2'.repeat(24));
const assets = simulatedAssets(a._id);
const { businessAccountId, phoneNumberId } = assets;
const start = { mode: 'coexistence', acknowledged: true, history: false };
const finish = (state, values = {}) => ({ mode: 'coexistence', state, code: 'synthetic-once', businessAccountId, ...values });
// Keep TTL records in the current replica clock range. Webhooks use whole seconds.
const clockStart = Math.floor(Date.now() / 1000) * 1000;
const beginPath = '/connection/begin', finishPath = '/connection/finish';
const message = (text = 'Wedding plans', id = 'wamid.one') => ({ field: 'messages', value: {
  messaging_product: 'whatsapp', metadata: { phone_number_id: phoneNumberId },
  messages: [{ id, timestamp: String(clockStart / 1000), type: 'text', text: { body: text }, from: '12025550100' }],
} });
const payload = (changes, id = businessAccountId) => ({
  object: 'whatsapp_business_account', entry: [{ id, time: clockStart / 1000, changes }],
});
function configuration() {
  const replica = 'platform_' + hex(8);
  return {
    MONGO_URI: 'mongodb://127.0.0.1:30001/test_' + replica + '?replicaSet=' + replica,
    STUDIO_META_SANDBOX_ID: hex(16), NODE_ENV: 'development', SAAS_ENABLED: 'true',
    STUDIO_META_ENABLED: 'true', STUDIO_META_WORKSPACES: a._id + ',' + b._id,
    STUDIO_META_APP_ID: '8811890', STUDIO_META_CONFIG_ID: '9922891', STUDIO_META_APP_SECRET: hex(32),
    STUDIO_META_VERIFY_TOKEN: hex(32), STUDIO_META_KEYS: JSON.stringify({ first: randomBytes(32).toString('base64') }),
    STUDIO_META_KEY_ID: 'first', JWT_SECRET: hex(32), STUDIO_META_GRAPH_ENABLED: 'true',
    STUDIO_META_SIGNUP_ENABLED: 'true', STUDIO_META_COEXISTENCE_ENABLED: 'true',
    STUDIO_META_SEND_ENABLED: 'true', STUDIO_META_HISTORY_ENABLED: 'true',
  };
}

function fixture(env = configuration()) {
  const { mongoose, models, attach, stores, indexes } = offlineMongo(env);
  const { Binding, Credential } = registryModels(mongoose);
  attach({ Binding });
  for (const studio of [a, b]) runInWorkspace(studio, () => attach({ ...models, Credential }));
  const registry = createMetaRegistry({ env, mongoose });
  return workflow({ env, mongoose, models, registry, stores, indexes, request: require('../scripts/connectRequest') });
}

// Stand up an HTTP listener only for a verified, newly owned replica test.
// Never point the HTTP client at a URI supplied by the caller or the environment.
async function createHarness({ env, mongoose, registry, t, subscriber = false }) {
  const { optedIn } = require('./metaReplicaFixture');
  assert.ok(optedIn && t?.after && mongoose === require('mongoose'));
  await verifySandbox(mongoose.connection, env);
  await registry.ready();
  const server = http.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const { address, port } = server.address();
  assert.equal(address, '127.0.0.1');
  const request = async (_demo, path, body, _session, headers) => {
    if (!server.listening || server.address()?.port !== port) throw new Error('Test server closed');
    const raw = typeof body === 'string' ? body : JSON.stringify(body);
    const response = await fetch('http://127.0.0.1:' + port + '/api/studio-connect' + path, {
      method: raw === undefined ? 'GET' : 'POST', redirect: 'error',
      headers: { ...headers, ...(raw !== undefined && { 'Content-Type': 'application/json' }) },
      body: raw, signal: AbortSignal.timeout(15000),
    });
    return { status: response.status, body: response.headers.get('content-type')?.includes('application/json')
      ? await response.json() : await response.text() };
  };
  // Only carry the verified marker and database name into this test. No real
  // app configuration or secrets are used when testing the MongoDB path.
  // Exercise subscriber routing with fake Graph and the already verified
  // disposable registry. No connection is opened to a subscriber database.
  const synthetic = subscriber ? require('./metaSubscriberFixture').subscriberEnv() :
    { ...configuration(), MONGO_URI: env.MONGO_URI, STUDIO_META_SANDBOX_ID: env.STUDIO_META_SANDBOX_ID };
  const harness = workflow({ env: synthetic, mongoose, registry, request });
  server.on('request', harness.app);
  return harness;
}

function workflow({ env, mongoose, models, registry, stores, indexes, request }) {
  const changes = { now: clockStart }, calls = [];
  const clock = () => changes.now;
  const inbox = createMetaInbox({ models, clock });
  const workspaces = [structuredClone(a), structuredClone(b)];
  const users = [], accounts = [], memberships = [];
  function login(studio, role, moduleAccess, owner = false) {
    const accountId = role === 'owner' ? studio.ownerAccountId : hex(12);
    const localUserId = hex(12);
    accounts.push({ _id: accountId, firstName: role, state: 'active' });
    memberships.push({ accountId, workspaceId: studio._id, localUserId, state: 'active', role });
    users.push({ _id: localUserId, id: localUserId, role: 'admin', studioOwner: owner, moduleAccess });
    return () => jwt.sign({ workspaceId: studio._id, accountId, user: { id: localUserId, role: 'admin' },
      sid: hex(12) }, env.JWT_SECRET);
  }
  const owner = login(a, 'owner', null, true);
  const sessions = [owner(), login(b, 'owner', null, true)(), login(a, 'admin', ['whatsapp'])(),
    login(a, 'admin', ['finance'])(), login(a, 'staff', null)(), owner()];
  // Exercise the same signed-session and role checks at entry and immediately
  // before a side effect. Only the records are synthetic. Session lifetime is
  // independent of the messaging clock used for reply-window tests.
  const sessionRows = sessions.map(token => {
    const decoded = jwt.verify(token, env.JWT_SECRET);
    const now = Date.now();
    return { _id: decoded.sid, user: decoded.user.id, tokenHash: tokenHash(token),
      createdAt: new Date(now), lastSeenAt: new Date(now), expiresAt: new Date(now + 3600000) };
  });
  const User = { findById: id => ({ select: async () => users.find(u => u._id === id) }) };
  const verifySession = createSessionVerifier({
    Session: { findOne: async filter => sessionRows.find(row => row.tokenHash === filter.tokenHash) },
    getConfig: async () => ({ absoluteSessionHours: 1, idleTimeoutMinutes: 30 }),
  });
  const auth = createAuth({ env, User, verifySession });
  const lookup = rows => ({ findOne: async filter => rows.find(row =>
    Object.entries(filter).every(([key, value]) => value === row[key])) });
  const directory = { Workspace: lookup(workspaces), Account: lookup(accounts), Membership: lookup(memberships) };
  const transport = async (href, options) => {
    const url = new URL(href);
    if (changes.assetsResponse) {
      const synthetic = await changes.assetsResponse(url, options);
      if (synthetic !== undefined) return synthetic;
    }
    assert.equal(url.origin, 'https://graph.facebook.com');
    const path = url.pathname.split('/').at(-1);
    calls.push(path);
    if (changes.onCall) await changes.onCall(path);
    if (changes.fail === path) throw new Error('sensitive-transport-detail');
    const selected = changes.assets || assets;
    const { businessAccountId, phoneNumberId, portfolioId } = selected;
    const answers = {
      access_token: { access_token: 'fake-token-never-disclose' },
      debug_token: { data: { app_id: env.STUDIO_META_APP_ID, is_valid: true,
        scopes: ['whatsapp_business_management', 'whatsapp_business_messaging'] } },
      [businessAccountId]: { id: businessAccountId, owner_business_info: { id: portfolioId }, account_review_status: 'APPROVED' },
      phone_numbers: { data: [{ id: phoneNumberId }] },
      [phoneNumberId]: { id: phoneNumberId, display_phone_number: selected.displayPhone,
        is_on_biz_app: !changes.newNumber, platform_type: changes.newNumber ? 'NOT_APPLICABLE' : 'CLOUD_API' },
      subscribed_apps: { success: true }, register: { success: true }, smb_app_data: { request_id: 'fixture-request' },
      messages: { messaging_product: 'whatsapp', messages: [{ id: 'wamid.sent' }] },
    };
    if (env.STUDIO_META_ROLLOUT === 'subscribers') {
      const grant = answers.debug_token.data;
      grant.granular_scopes = grant.scopes.map(scope => ({ scope, target_ids: [businessAccountId] }));
      answers.phone_numbers.data[0].account_mode = 'LIVE';
      answers[phoneNumberId].status = 'CONNECTED';
    }
    if (path === 'messages') assert.equal(JSON.parse(options.body).to, '12025550100');
    return Response.json(answers[path]);
  };
  const gate = { async withShared(work, flags) {
    assert.ok(currentWorkspace());
    assert.deepEqual(flags, { integrations: true, rejectPaused: true });
    if (changes.paused) throw new Error('sensitive-transport-detail');
    return work();
  } };
  const api = createMetaBusiness({ env, auth, registry, inbox, transport, clock, gate,
    scanMedia: async bytes => changes.scanMedia ? changes.scanMedia(bytes) : 'clean',
    recheck: async (req, actor, disconnect) => {
      if (changes.beforeEffect) await changes.beforeEffect();
      await revalidate(req, actor, disconnect, { env, models: directory, User, verifySession });
    },
    workspaceFor: async id => workspaces.find(w => w._id === id) });
  const app = express();
  app.use('/api/studio-connect/webhook', api.webhook);
  const body = express.json();
  const { isMessageSend } = require('../routes/metaBusiness');
  app.use((req, res, next) => isMessageSend(req) ? next() : body(req, res, next));
  app.use('/api', createWorkspaceMiddleware({ models: directory, env }));
  app.use('/api/studio-connect', api.management);
  const call = async (path, body, actor = 0, extra = {}) => {
    const response = await request({ app, keys: [] }, path, body, 0, {
      ...(sessions[actor] && { authorization: 'Bearer ' + sessions[actor] }), ...extra,
    });
    const output = JSON.stringify(response);
    assert.doesNotMatch(output, /fake-token-never-disclose|sensitive-transport-detail|synthetic-once|stateHash|sessionHash|sealed/);
    assert.ok(!output.includes(env.STUDIO_META_APP_SECRET));
    return response;
  };
  const post = (data, signature) => {
    const raw = typeof data === 'string' ? data : JSON.stringify(data);
    const mac = createHmac('sha256', env.STUDIO_META_APP_SECRET).update(raw).digest('hex');
    return call('/webhook', raw, -1, { 'x-hub-signature-256': signature || 'sha256=' + mac });
  };
  const begin = async (actor = 0, input = start) => {
    const reply = await call(beginPath, input, actor);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    return reply.body;
  };
  const connect = async () => {
    const { state } = await begin();
    const result = await call(finishPath, finish(state));
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.state, 'active');
  };
  return { app, env, stores, changes, calls, call, post, connect, begin, workspaces, accounts, registry, indexes, mongoose, sessionRows,
    actorId: index => jwt.verify(sessions[index], env.JWT_SECRET).user.id };
}

module.exports = { createHarness, fixture, configuration, hex, a, b, assets, clockStart, beginPath, finishPath,
  start, finish, message, payload };
