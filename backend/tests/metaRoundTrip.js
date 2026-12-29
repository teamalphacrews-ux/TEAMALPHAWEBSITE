'use strict';

// Opt-in QA only. The public-facing listener has ONLY the existing signed
// webhook. The private management listener is a different, random local port.
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');
const { createWorkspaceMiddleware, resolveSession, readToken } = require('../saas/access');
const { currentWorkspace, runInWorkspace, workspaceDatabase } = require('../saas/tenantContext');
const { createAuth } = require('../middleware/auth');
const { createMetaBusiness } = require('../routes/metaBusiness');
const { createMetaGrant } = require('../services/metaGrant');
const { createMetaInbox } = require('../services/metaInbox');
const { createMetaTestGuard } = require('../services/metaTestGuard');
const { webhookReady } = require('../services/metaOnboarding');
const { events } = require('../services/metaInboxEvents');
const { authorizePair, pairFor, drafts, sampleText } = require('../services/metaTestPair');
const { sandbox } = require('../saas/metaRegistry');

const hex = n => randomBytes(n).toString('hex');
const ensure = ok => { if (!ok) throw new Error('Test condition was not met.'); };
const base = '/api/studio-connect';
const reply = 'StudioXOS test reply. Your WhatsApp message reached the test inbox.';
const inputs = ['appId', 'appSecret', 'portfolioId', 'wabaId', 'phoneNumberId', 'recipient',
  'verifyToken', 'token', 'webhookPort'];

function settings(db, config, studioId) {
  const pair = config?.allowTestMediaAndTemplate === true;
  const consent = pair ? 'allowTestMediaAndTemplate' : 'allowOneTestReply';
  ensure(config && Object.getPrototypeOf(config) === Object.prototype &&
    Object.keys(config).length === inputs.length + 1 + (Object.hasOwn(config, 'confirmDashboardTest') &&
      config.confirmDashboardTest === true ? 1 : 0) && inputs.every(k => Object.hasOwn(config, k)) &&
    Object.hasOwn(config, consent) && config[consent] === true && Number.isInteger(config.webhookPort) &&
    config.webhookPort >= 1024 && config.webhookPort <= 65535 &&
    typeof config.appId === 'string' && /^\d{5,30}$/.test(config.appId) &&
    typeof config.token === 'string' && /^[\x21-\x7e]{16,10000}$/.test(config.token) &&
    config.token !== config.verifyToken && config.token !== config.appSecret);
  const env = Object.freeze({
    NODE_ENV: 'development', SAAS_ENABLED: 'true', STUDIO_META_ENABLED: 'true',
    STUDIO_META_SANDBOX_ID: db.STUDIO_META_SANDBOX_ID, MONGO_URI: db.MONGO_URI,
    STUDIO_META_WORKSPACES: studioId, STUDIO_META_TEST_STUDIO_ID: studioId,
    STUDIO_META_APP_ID: config.appId, STUDIO_META_APP_SECRET: config.appSecret,
    STUDIO_META_TEST_PORTFOLIO_ID: config.portfolioId, STUDIO_META_TEST_WABA_ID: config.wabaId,
    STUDIO_META_TEST_PHONE_NUMBER_ID: config.phoneNumberId, STUDIO_META_TEST_RECIPIENT: config.recipient,
    STUDIO_META_VERIFY_TOKEN: config.verifyToken, STUDIO_META_TEST_RUN: 'true',
    ...(Object.hasOwn(config, 'confirmDashboardTest') && { STUDIO_META_DASHBOARD_PROOF: 'confirmed' }),
    STUDIO_META_GRAPH_ENABLED: 'true', STUDIO_META_SEND_ENABLED: 'true',
    STUDIO_META_SIGNUP_ENABLED: 'false', STUDIO_META_HISTORY_ENABLED: 'false', STUDIO_META_COEXISTENCE_ENABLED: 'false',
    JWT_SECRET: hex(32), STUDIO_META_KEY_ID: 'qa',
    STUDIO_META_KEYS: JSON.stringify({ qa: randomBytes(32).toString('base64') }),
  });
  ensure(sandbox(env) && webhookReady(env));
  if (pair) authorizePair(env);
  createMetaTestGuard(env);
  return env;
}

// Synthetic identity, private to one run. Use the regular JWT, membership,
// workspace and module checks. No user lookup outside the test directory.
function testSession(env, studio) {
  const localUserId = hex(12), sid = hex(12);
  const accountId = studio.ownerAccountId, workspaceId = studio._id;
  const user = { _id: localUserId, role: 'admin', studioOwner: true };
  const lookup = row => ({ findOne: async query => Object.entries(query).every(([k, v]) => row[k] === v) ? row : null });
  const models = {
    Account: lookup({ _id: accountId, state: 'active', firstName: 'QA' }), Workspace: lookup(studio),
    Membership: lookup({ accountId, workspaceId, localUserId, role: 'owner', state: 'active' }),
  };
  const token = jwt.sign({ workspaceId, accountId, sid, user: { id: localUserId, role: 'admin' } },
    env.JWT_SECRET, { expiresIn: '15m' });
  const auth = createAuth({ env,
    User: { findById: id => ({ select: async () => id === localUserId ? user : null }) },
    verifySession: async input => { ensure(input.token === token && input.decoded.sid === sid); return { _id: sid }; },
  });
  const recheck = async (req, actor) => {
    ensure(readToken(req) === token && actor.id === localUserId && actor.owner && actor.studioId === workspaceId);
    const session = await resolveSession(token, { models, env });
    ensure(session?.membership.role === 'owner' && session.decoded.sid === sid);
  };
  return { auth, token, recheck, middleware: createWorkspaceMiddleware({ models, env }),
    user: { id: localUserId, workspace: { id: workspaceId, role: 'owner' } } };
}

// The route verifies the HMAC and resolves the tenant before calling receive.
// Keep only a fresh nonce-bearing message, any opt-out, and matching statuses.
// Never persist the sender's profile or other testers' conversations.
function scopedInbox(inbox, env, prompt) {
  const pair = pairFor(env);
  let closed = false, attempted = 0;
  const target = env.STUDIO_META_TEST_RECIPIENT;
  const guard = createMetaTestGuard(env);
  return {
    ...inbox,
    async receive(binding, change, fence) {
      guard.assets(binding);
      if (binding.mode !== 'test' || change.field !== 'messages') return;
      const value = change.value;
      const messages = [], statuses = [];
      for (const item of Array.isArray(value.messages) ? value.messages : []) {
        if (item?.from !== target) continue;
        const [parsed] = events(binding, { ...change, value: { ...value, messages: [item], statuses: [] } }, Date.now());
        if (!parsed || parsed.phone !== target) continue;
        if (parsed.stop || item.type !== 'text' || item.text?.body !== prompt) closed = true;
        if (!parsed.stop && (closed || parsed.at < binding.connectedAt || parsed.at > Date.now() + 1000)) continue;
        messages.push({ id: item.id, timestamp: item.timestamp, from: target,
          ...(parsed.participant !== target && { from_user_id: parsed.participant }),
          type: 'text', text: { body: parsed.stop ? 'STOP' : prompt } });
      }
      for (const item of Array.isArray(value.statuses) ? value.statuses : []) {
        if (item?.recipient_id === target && Number(item.timestamp) * 1000 + 999 >= binding.connectedAt) statuses.push(item);
      }
      if (messages.length || statuses.length) await inbox.receive(binding, { field: 'messages', value: {
        messaging_product: 'whatsapp', metadata: value.metadata, messages, statuses,
      } }, fence);
    },
    async send(binding, thread, input, send) {
      guard.assets(binding);
      ensure(!closed && binding.mode === 'test');
      if (pair) pair.authorize(binding, input);
      else ensure(!attempted && input.text === reply);
      // Each permitted item gets one opportunity, including on timeout.
      return inbox.send(binding, thread, input, (body, check) => {
        ensure(!closed && attempted < (pair ? 2 : 1));
        attempted++;
        guard.destination(body.to);
        return send(body, async () => {
          await check();
          ensure(!closed);
        });
      });
    },
  };
}

async function prepare({ registry, env: db, models }, config, transport, fixedId) {
  const studioId = fixedId || hex(12);
  const env = settings(db, config, studioId);
  const studio = Object.freeze({ _id: studioId, ownerAccountId: hex(12), name: 'StudioXOS test',
    databaseName: workspaceDatabase(studioId), state: 'active', subscriptionStatus: 'active', resetRevision: 0 });
  const prompt = 'StudioXOS test ' + hex(6);
  const inbox = scopedInbox(createMetaInbox({ models }), env, prompt);
  const generation = hex(16);
  const session = testSession(env, studio);
  await registry.ready();
  await runInWorkspace(studio, async () => {
    await inbox.ready();
    ensure(!await registry.get(studioId));
    const proof = { sessionHash: hex(32), stateHash: hex(32) };
    const now = Date.now();
    await registry.begin(studioId, { ...proof, mode: 'test', generation, history: false,
      state: 'pending', acknowledgedAt: now, expiresAt: new Date(now + 300000) }, now);
    await registry.claim(studioId, proof, now);
    const grant = createMetaGrant({ env, transport });
    const { sealed, ...assets } = await grant.verifyTestSender({ studioId, generation, token: config.token });
    await registry.check();
    await registry.reserve(studioId, generation, assets, sealed, Date.now());
    // Local state transition only. No Meta number registration or subscription.
    await registry.activate(studioId, generation);
  });
  const routes = createMetaBusiness({ registry, env, inbox, transport, auth: session.auth, recheck: session.recheck,
    workspaceFor: async id => id === studioId ? studio : null,
    gate: { async withShared(work) {
      ensure(currentWorkspace()?._id === studioId);
      await registry.check();
      return work();
    } } });
  const webhook = express(), management = express();
  for (const app of [webhook, management]) { app.disable('x-powered-by'); app.set('env', 'production'); }
  webhook.use(base + '/webhook', routes.webhook);
  management.use(express.json({ limit: '8kb' }));
  management.use('/api', session.middleware);
  management.use(base, routes.management);
  for (const app of [webhook, management]) {
    app.use((_req, res) => res.status(404).end());
    app.use((_err, _req, res, _next) => res.status(400).end());
  }
  return { prompt, studio, management, webhook, user: session.user, jwt: session.token, paired: !!pairFor(env) };
}

async function listen(app, port, t) {
  const server = http.createServer({ requestTimeout: 20000, headersTimeout: 10000 }, app);
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  ensure(server.address().address === '127.0.0.1');
  return 'http://127.0.0.1:' + server.address().port;
}

async function runInbox(session, recipient, request, { announce, signal, pollMs = 1500, replyInInbox, progress = () => {} }) {
  const { commercialClient, connectionStatus, commercialInbox, replyBody } =
    await import('../../frontend/src/utils/metaCommercial.js');
  // This origin is private to the test client. The adapter may only forward
  // to the management server the runner just started, never the public hook.
  const origin = 'https://studio.invalid';
  const api = commercialClient({ base: origin, role: 'owner', token: session.jwt }, {
    localStorage: { getItem: key => key === 'token' ? session.jwt : null },
    fetch(url, init) {
      ensure(url.startsWith(origin + base + '/') && init.headers.Authorization === 'Bearer ' + session.jwt);
      return request(url.slice(origin.length), init);
    },
  });
  async function waitFor(probe) {
    while (true) {
      signal.throwIfAborted();
      const result = await probe();
      if (result) return result;
      await delay(pollMs, undefined, { signal });
    }
  }
  const status = connectionStatus(await api('/connection'));
  ensure(status.connected && status.canSend && status.mode === 'test' && !status.history);
  const read = async () => (await commercialInbox(api, session.user, 1, signal)).rows;
  ensure((await read()).length === 0);
  await announce(session.prompt);
  const thread = await waitFor(async () => {
    const rows = await read();
    if (!rows.length) return;
    const [row] = rows;
    ensure(rows.length === 1 && row.phone === recipient && !row.blocked && !row.identityReview &&
      row.messages.length === 1 && row.messages[0].direction === 'in' &&
      row.messages[0].origin === 'live' && row.messages[0].status === 'received' &&
      row.messages[0].text === session.prompt);
    return row;
  });
  const path = '/threads/' + thread.id;
  if (session.paired) {
    await api(path + '/read', {}, signal);
    const receipts = [];
    let version = thread.version;
    for (const draft of drafts()) {
      const kind = draft.attachment ? 'image' : 'template';
      const expected = draft.attachment ? '[' + draft.attachment.filename + ']' : sampleText;
      signal.throwIfAborted();
      progress(kind, 'submitting');
      const submission = await api(path + '/send', { ...draft, requestId: hex(16), version }, signal);
      ensure(!submission.duplicate && ['accepted', 'sent', 'delivered', 'read'].includes(submission.status));
      progress(kind, 'accepted');
      await waitFor(async () => {
        const [row] = await read();
        ensure(row?.id === thread.id && row.unread === 0 && !row.blocked && !row.identityReview &&
          row.messages.length === receipts.length + 2 && row.version === version + 1);
        const item = row.messages.find(m => m.id === submission.id);
        ensure(item?.direction === 'out' && item.origin === 'api' && item.kind === kind &&
          item.text === expected && ['accepted', 'sent', 'delivered', 'read'].includes(item.status));
        return ['delivered', 'read'].includes(item.status);
      });
      progress(kind, 'delivered');
      receipts.push({ kind, id: submission.id });
      version++;
    }
    ensure(receipts.length === 2 && receipts[0].id !== receipts[1].id);
    return { threadId: thread.id, receipts };
  }
  const body = replyBody(thread, { text: reply, version: thread.version }, status.canSend);
  ensure(body);
  signal.throwIfAborted();
  let result;
  if (replyInInbox) {
    // The component sees an inert session. Forward only reads of this inbox
    // and a single read acknowledgement and fixed reply on this thread.
    let marked = false, submitted = false;
    result = await replyInInbox({
      user: session.user, prompt: session.prompt, threadId: thread.id, reply, signal,
      async request(route, init) {
        signal.throwIfAborted();
        ensure(init.headers.Authorization === 'Bearer inbox-component');
        if (init.method === 'GET') {
          ensure([base + '/connection', base + '/inbox'].includes(route) && !init.body);
        } else {
          ensure(init.method === 'POST' && !submitted);
          if (route === base + path + '/read') {
            ensure(!marked && init.body === '{}');
            marked = true;
          } else {
            const data = JSON.parse(init.body);
            ensure(marked && route === base + path + '/send' && data.text === reply &&
              data.version === body.version && Object.keys(data).sort().join() === 'requestId,text,version');
            submitted = true;
          }
        }
        return request(route, { ...init, headers: { ...init.headers, Authorization: 'Bearer ' + session.jwt } });
      },
    });
    ensure(marked && submitted);
  } else {
    await api(path + '/read', {}, signal);
    result = await api(path + '/send', { ...body, requestId: hex(16) }, signal);
  }
  ensure(!result.duplicate && ['accepted', 'sent', 'delivered', 'read'].includes(result.status));
  const receipt = await waitFor(async () => {
    const [row] = await read();
    ensure(row?.id === thread.id && row.unread === 0 && row.messages.length === 2);
    const outbound = row.messages.find(m => m.id === result.id);
    ensure(outbound?.origin === 'api' && outbound.direction === 'out' && outbound.text === reply &&
      ['accepted', 'sent', 'delivered', 'read'].includes(outbound.status));
    return ['delivered', 'read'].includes(outbound.status) && outbound;
  });
  return { threadId: thread.id, messageId: receipt.id, status: receipt.status };
}

module.exports = { settings, prepare, runInbox, listen, reply };
