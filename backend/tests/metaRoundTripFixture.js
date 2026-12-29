'use strict';
const assert = require('node:assert/strict');
const { createHmac, randomBytes } = require('node:crypto');
const { prepare, runInbox, listen, reply } = require('./metaRoundTrip');

function syntheticConfig() {
  return { appId: '880001', portfolioId: '710001', wabaId: '720001', phoneNumberId: '730001',
    appSecret: randomBytes(32).toString('hex'), verifyToken: randomBytes(24).toString('hex'),
    recipient: '12025550100', token: 'synthetic-temporary-access', webhookPort: 19443, allowOneTestReply: true };
}

async function harness(t, database, fixedId, replyInInbox, pair) {
  const config = syntheticConfig();
  if (pair) {
    delete config.allowOneTestReply;
    config.allowTestMediaAndTemplate = true;
  }
  const { appId, portfolioId, wabaId, phoneNumberId, recipient } = config;
  const scopes = ['whatsapp_business_management', 'whatsapp_business_messaging'];
  const timestamp = () => String(Math.ceil(Date.now() / 1000));
  const inbound = (text, from = recipient, id = 'wamid.in') => ({
    id, type: 'text', from, timestamp: timestamp(), text: { body: text }, from_user_id: 'US.testSubject',
  });
  const status = (id, value, number = recipient) => ({
    recipient_id: number, recipient_user_id: 'US.testSubject', id, status: value, timestamp: timestamp(),
  });
  const sent = [];
  let onSend, onSubscriptionCheck;
  const transport = async (href, options) => {
    const url = new URL(href);
    const path = url.pathname.split('/').at(-1);
    assert.equal(url.origin, 'https://graph.facebook.com');
    if (pair && path === 'message_templates') {
      const { sampleText } = require('../services/metaTestPair');
      pair.checks = (pair.checks || 0) + 1;
      return Response.json({ data: [{ name: 'hello_world', language: 'en_US', status: pair.status || 'APPROVED',
        category: 'UTILITY', components: [{ type: 'HEADER', format: 'TEXT', text: 'Hello World' },
          { type: 'BODY', text: sampleText }, { type: 'FOOTER', text: 'WhatsApp Business Platform sample message' }] }] });
    }
    if (pair && path === 'media') {
      assert.equal(options.method, 'POST');
      pair.uploads = (pair.uploads || 0) + 1;
      const file = options.body.get('file');
      assert.deepEqual(Buffer.from(await file.arrayBuffer()), require('../services/metaTestCard').testCard());
      if (pair.onUpload) await pair.onUpload();
      return Response.json({ id: '999888777' });
    }
    if (path === 'messages') {
      const body = JSON.parse(options.body);
      assert.equal(body.to, recipient);
      if (pair) {
        if (!sent.length) assert.deepEqual(body.image, { id: '999888777' });
        else assert.deepEqual(body.template, { name: 'hello_world', language: { code: 'en_US' } });
      } else assert.equal(body.text.body, reply);
      assert.equal(options.method, 'POST');
      sent.push(body);
      const id = pair ? 'wamid.out.' + sent.length : 'wamid.out';
      if (onSend) await onSend(id);
      return Response.json({ messaging_product: 'whatsapp', contacts: [{ input: recipient }], messages: [{ id }] });
    }
    assert.equal(options.method, 'GET');
    if (path === 'subscribed_apps') await onSubscriptionCheck?.();
    const responses = {
      debug_token: { data: { app_id: appId, scopes, is_valid: true, expires_at: +timestamp() + 1800,
        granular_scopes: scopes.map(scope => ({ scope, target_ids: [wabaId] })) } },
      [wabaId]: { id: wabaId, owner_business_info: { id: portfolioId }, name: 'Test Messaging Account',
        account_review_status: 'APPROVED' },
      phone_numbers: { data: url.searchParams.get('filtering')?.includes('SANDBOX') ? [{ id: phoneNumberId }] : [] },
      [phoneNumberId]: { id: phoneNumberId, is_on_biz_app: false, platform_type: 'CLOUD_API', display_phone_number: '+1 202 555 0199' },
      subscribed_apps: { data: [{ whatsapp_business_api_data: { id: appId } }] },
    };
    return Response.json(responses[path]);
  };
  const session = await prepare(database, config, transport, fixedId);
  const endpoint = '/api/studio-connect';
  async function adapter(app) {
    if (!fixedId) {
      const host = await listen(app, 0, t);
      return (path, init) => fetch(host + path, { ...init, redirect: 'error' });
    }
    const request = require('../scripts/connectRequest');
    return async (path, { headers = {}, body } = {}) => {
      const result = await request({ app, keys: [] }, path.slice(endpoint.length), body, 0,
        Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])));
      const data = typeof result.body === 'string' ? result.body : JSON.stringify(result.body);
      return new Response(data, { status: result.status });
    };
  }
  const request = await adapter(session.management), callback = await adapter(session.webhook);
  const post = async (value, bad = false) => {
    const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: wabaId, changes: [
      { field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: phoneNumberId }, ...value } },
    ] }] });
    const signature = createHmac('sha256', bad ? 'incorrect' : config.appSecret).update(body).digest('hex');
    const r = await callback(endpoint + '/webhook', { body, method: 'POST', headers: {
      'Content-Type': 'application/json', 'x-hub-signature-256': 'sha256=' + signature,
    } });
    assert.equal(r.status, bad ? 401 : 200);
  };
  const run = (announce, behavior, signal = AbortSignal.timeout(15000)) => {
    onSend = behavior;
    return runInbox(session, recipient, request, { announce, signal, pollMs: 5, replyInInbox });
  };
  return { session, config, post, run, request, callback, inbound, status, sent,
    onSubscriptionRecheck(fn) { onSubscriptionCheck = fn; } };
}

async function scenario(t, database, fixedId) {
  const h = await harness(t, database, fixedId);
  const { callback, post, run, status, inbound, sent } = h;
  assert.equal((await callback('/api/studio-connect/inbox', { headers: { Authorization: 'Bearer ' + h.session.jwt } })).status, 404);
  assert.equal((await h.request('/api/studio-connect/inbox', {})).status, 404);
  assert.equal((await callback('/api/studio-connect/webhook?hub.mode=subscribe&hub.challenge=444&hub.verify_token=' +
    h.config.verifyToken, {})).status, 200);
  const result = await run(async prompt => {
    await post({ messages: [inbound(prompt)] }, true);
    await post({ messages: [inbound(prompt, '12025550199', 'wamid.other')] });
    await post({ messages: [inbound(prompt)] });
    await post({ messages: [inbound(prompt)] });
  }, async () => {
    await post({ statuses: [status('wamid.out', 'read', '12025550199'), status('wamid.other', 'read'),
      status('wamid.out', 'delivered'), status('wamid.out', 'sent')] });
  });
  assert.equal(result.status, 'delivered');
  assert.equal(sent.length, 1);
  return { ...result, studio: h.session.studio };
}

module.exports = { scenario, harness, syntheticConfig };
