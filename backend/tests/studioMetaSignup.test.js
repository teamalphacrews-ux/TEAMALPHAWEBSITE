const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac, randomBytes, randomUUID } = require('node:crypto');
const express = require('express');

const settings = '/api/studio/settings/enquiry-form';
const callback = '/api/studio-whatsapp/webhook';
const appId = '127000000000005', configId = '127000000000006', version = 'v23.0';
const businessAccountId = '127000000000007', phoneNumberId = '127000000000008';
const appSecret = randomUUID(), accessToken = randomUUID();
const vaultKey = randomBytes(32).toString('base64');

function graphFixture(t) {
  const local = global.fetch;
  const state = { calls: 0, writes: [], subscribed: false, status: 'CONNECTED', businessApp: true, posts: [] };
  const { byTemplate } = require('../utils/whatsappRules');
  const reply = data => Response.json({ data });
  t.mock.method(global, 'fetch', async (url, options) => {
    const { origin, pathname, searchParams } = new URL(url);
    if (origin !== 'https://graph.facebook.com') return local(url, options);
    state.calls++;
    assert.equal(options.redirect, 'error');
    assert.ok(pathname.startsWith('/' + version + '/'));
    const path = pathname.slice(version.length + 2);
    if (path === 'oauth/access_token') {
      assert.equal(options.method, 'GET');
      assert.equal(searchParams.get('client_id'), appId);
      assert.equal(searchParams.get('client_secret'), appSecret);
      assert.equal(searchParams.get('code'), state.code);
      return Response.json({ access_token: accessToken });
    }
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer ' + accessToken);
    if (options.method === 'POST') {
      const body = JSON.parse(options.body);
      if (path === businessAccountId + '/subscribed_apps') {
        state.writes.push('subscribe');
        state.subscribed = true;
        return Response.json({ success: true });
      }
      if (path === phoneNumberId + '/smb_app_data') {
        assert.equal(body.messaging_product, 'whatsapp');
        state.writes.push(body.sync_type);
        return Response.json({ messaging_product: 'whatsapp', request_id: randomUUID() });
      }
      assert.equal(path, phoneNumberId + '/messages');
      state.posts.push(body);
      return Response.json({ messages: [{ id: 'wamid.' + randomUUID() }] });
    }
    assert.equal(options.method, 'GET');
    if (path === businessAccountId + '/phone_numbers') {
      const numbers = [{ id: phoneNumberId, status: state.status }];
      if (state.multiple) numbers.push({ id: '127000000000009', status: 'CONNECTED' });
      return reply(numbers);
    }
    if (path === phoneNumberId) return Response.json({ id: phoneNumberId, platform_type: 'CLOUD_API',
      is_on_biz_app: state.businessApp, display_phone_number: '+1 202 555 0194' });
    if (path === businessAccountId + '/subscribed_apps') {
      return reply(state.subscribed ? [{ whatsapp_business_api_data: { id: appId } }] : []);
    }
    assert.equal(path, businessAccountId + '/message_templates');
    const name = searchParams.get('name');
    const config = require('../services/workspaceChannels').channelConfig().whatsapp;
    const [key] = [...byTemplate.keys()].filter(alias => config[alias] === name);
    const text = Array.from({ length: byTemplate.get(key).count }, (_, i) => 'Item {{' + (i + 1) + '}}.').join(' ');
    return reply([{ name, status: 'APPROVED', language: 'en_US', category: 'UTILITY', components: [{ type: 'BODY', text }] }]);
  });
  return state;
}

test('direct Meta signup is owner-only, unique across studios and usable by later jobs and signed callbacks', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Requires a disposable local Mongo replica set',
}, async t => {
  const server = await require('../integration/supportFixture.cjs').fixture(t, ({ app }) => {
    const intake = require('../routes/enquiryForms');
    const access = require('../saas/access').createWorkspaceMiddleware();
    const gate = require('../services/studioArchiveGate').middleware();
    const workspace = require('../saas/publicTokens').createPublicWorkspaceMiddleware();
    app.use(callback, require('../routes/studioWhatsAppWebhook'));
    app.use(settings, express.json(), access, gate, intake.manage);
    app.use('/api/enquiry-forms', express.json(), access, workspace, gate, intake.publicForm);
  });
  const first = await server.studio('Fictional Studio', 'Tara');
  const second = await server.studio('Fictional Second', 'Nila');
  const { Workspace, Membership, CalendarBinding } = require('../saas/models');
  const studios = await Promise.all([first, second].map(owner => Workspace.findByIdAndUpdate(
    owner.scope.workspaceId, { $set: { planId: 'scale' } }, { returnDocument: 'after' })));
  Object.assign(process.env, { API_PUBLIC_URL: 'https://api.example.test', FRONTEND_URL: 'https://studio.example.test',
    SAAS_WHATSAPP_APP_ID: appId, SAAS_WHATSAPP_APP_SECRET: appSecret, SAAS_WHATSAPP_VERIFY_TOKEN: randomUUID(),
    SAAS_WHATSAPP_CONFIG_ID: configId, SAAS_WHATSAPP_GRAPH_VERSION: version, SAAS_WHATSAPP_VAULT_KEY: vaultKey });
  assert.equal(process.env.SAAS_STUDIO_CHANNELS, undefined);
  const graph = graphFixture(t);
  const call = async (owner, path = settings, body, status = 200, method = body ? 'POST' : 'GET') => {
    const headers = { 'Content-Type': 'application/json' };
    if (owner) headers.Authorization = 'Bearer ' + owner.session.token;
    const response = await fetch(server.base + path, { method, headers, body: body && JSON.stringify(body) });
    const raw = await response.text();
    for (const secret of [accessToken, graph.code, appSecret, vaultKey, '+1 202 555 0194']) {
      if (secret) assert.ok(!raw.includes(secret), 'provider credential or private number returned');
    }
    assert.equal(response.status, status, method + ' ' + path + ' ' + response.status + ': ' + raw.slice(0, 160));
    return JSON.parse(raw);
  };
  const connect = (owner, status, patch = {}) => {
    graph.code = randomUUID();
    return call(owner, settings + '/connect-whatsapp', { businessAccountId, allowSync: true, code: graph.code, ...patch }, status);
  };
  process.env.SAAS_STUDIO_CHANNELS = '{';
  try {
    const paused = await call(first);
    assert.equal(paused.connection.needsReview, true);
    assert.equal(paused.connection.available, false);
    assert.equal(paused.channels.whatsappSender, false);
    await connect(first, 409);
    assert.equal(graph.calls, 0);
  } finally { delete process.env.SAAS_STUDIO_CHANNELS; }
  // The production registry can be at its collection limit. Two untyped
  // legacy calendar claims must coexist with a sender for the same owner.
  await CalendarBinding.create(['a', 'b'].map(letter => ({
    _id: letter.repeat(64), workspaceId: first.scope.workspaceId,
  })));
  const collections = () => CalendarBinding.db.db.listCollections({}, { nameOnly: true }).toArray()
    .then(rows => rows.map(row => row.name).sort());
  const beforeSignup = await collections();
  assert.ok(!beforeSignup.some(name => /whatsappbindings/i.test(name)));
  const initial = await call(first);
  assert.equal(initial.connection.available, true);
  assert.equal(initial.connection.linked, false);
  assert.equal(initial.connection.configId, configId);
  await Membership.updateOne(second.scope, { $set: { role: 'admin' } });
  await connect(second, 403);
  await Membership.updateOne(second.scope, { $set: { role: 'owner' } });
  await connect(first, 400, { allowSync: false });
  await connect(first, 400, { token: accessToken });
  assert.equal(graph.calls, 0);
  graph.multiple = true;
  await connect(first, 409);
  graph.multiple = false;
  graph.status = 'OFFLINE';
  await connect(first, 409, { phoneNumberId });
  graph.status = 'CONNECTED';
  graph.businessApp = false;
  await connect(first, 409, { phoneNumberId });
  assert.deepEqual(graph.writes, []);
  assert.equal(await CalendarBinding.countDocuments({ kind: 'whatsapp' }), 0);

  // A business-only callback can be resolved safely when exactly one number exists.
  graph.businessApp = true;
  const result = await connect(first, 200);
  assert.equal(result.linked, true);
  assert.equal(result.last4, '0194');
  const writes = ['subscribe', 'smb_app_state_sync', 'history'];
  assert.deepEqual(graph.writes, writes);
  const stored = await CalendarBinding.findById(phoneNumberId).lean();
  assert.equal(stored.stage, 'ready');
  assert.equal(stored.kind, 'whatsapp');
  assert.deepEqual(await collections(), beforeSignup);
  assert.equal(await CalendarBinding.countDocuments({ kind: { $exists: false } }), 2);
  assert.equal(String(stored.workspaceId), first.scope.workspaceId);
  assert.equal(stored.encrypted, undefined);
  const sealed = await CalendarBinding.findById(phoneNumberId).select('+encrypted').lean();
  assert.ok(sealed.encrypted && !JSON.stringify(sealed).includes(accessToken));
  await connect(first, 409);
  await assert.rejects(CalendarBinding.create({ ...sealed, _id: '999999999991' }), { code: 11000 });
  await connect(second, 409, { phoneNumberId });
  assert.deepEqual(graph.writes, writes, 'duplicate signup must not start another subscription or sync');
  assert.equal(await CalendarBinding.countDocuments({ kind: 'whatsapp' }), 1);
  const [linked, untouched] = await Promise.all([call(first), call(second)]);
  assert.equal(linked.connection.linked, true);
  assert.equal(linked.connection.last4, '0194');
  assert.equal(linked.channels.whatsappSender, true);
  assert.equal(untouched.connection.linked, false);
  assert.equal(untouched.channels.whatsappSender, false);
  await call(second, settings + '/verify-whatsapp', {}, 409);
  const verified = await call(first, settings + '/verify-whatsapp', {});
  const keys = Object.keys(require('../utils/whatsappRules').rules);
  assert.equal(keys.length, 14);
  assert.ok(keys.every(key => verified.templates[key] === 'approved'));
  assert.deepEqual(graph.posts, []);

  const { form } = await call(first, settings, { ...linked.form, enabled: true, whatsappReply: true }, 200, 'PUT');
  const intake = '/api/enquiry-forms/' + form.path.split('/').pop();
  assert.equal((await call(null, intake)).whatsapp, true);
  const from = '12025550109';
  await call(null, intake, { name: 'Fictional Couple', email: 'couple@example.test', eventType: 'Wedding',
    phone: '+' + from, contactConsent: true, whatsapp: true, whatsappScope: 'booking-v3', requestId: 'c'.repeat(32) }, 202);
  const dispatch = require('../services/clientDispatch');
  const { runInWorkspace } = require('../saas/tenantContext');
  const { withShared } = require('../services/studioArchiveGate');
  const run = (studio, job) => runInWorkspace(studio, () => withShared(job, { integrations: true }));
  await run(studios[0], dispatch.runReplies);
  assert.deepEqual(graph.posts.map(row => [row.to, row.template.name]), [[from, 'studio_enquiry_received']]);

  const messages = [{ id: 'wamid.' + randomUUID(), from, type: 'text', text: { body: 'STOP' } }];
  const value = { messaging_product: 'whatsapp', metadata: { phone_number_id: phoneNumberId }, messages };
  const body = JSON.stringify({ object: 'whatsapp_business_account',
    entry: [{ id: businessAccountId, changes: [{ field: 'messages', value }] }] });
  const signature = createHmac('sha256', appSecret).update(body).digest('hex');
  const response = await fetch(server.base + callback, { method: 'POST', body, headers: {
    'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + signature,
  } });
  assert.equal(response.status, 200);
  assert.deepEqual(await Promise.all(studios.map(studio => run(studio, () => dispatch.blocked(from)))), [true, false]);
});
