const test = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync, sign, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const express = require('express');
const mongoose = require('mongoose');
const { startRegistry } = require('./platformRegistry');

Object.assign(process.env, {
  SAAS_ENABLED: 'true', NODE_ENV: 'test', STUDIO_LOCAL_PREVIEW: 'false', SAAS_STUDIO_CHANNELS: '{}',
});
require('../saas/tenantModels').installTenantModels();
const gate = require('../services/studioArchiveGate');
gate.installWriteFence(mongoose);
const route = require('../routes/studioTelnyxWebhook');
const meta = require('../routes/studioWhatsAppWebhook');
const number = '+12025550102';
const a = 'a'.repeat(24), b = 'b'.repeat(24);
function setup(from) {
  const pair = generateKeyPairSync('ed25519');
  const key = Buffer.from(pair.publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
  return { privateKey: pair.privateKey, whatsapp: {
    provider: 'telnyx', businessAccountId: '123456789', messagingProfileId: randomUUID(), from, publicKey: key,
  } };
}
const first = setup('+12025550103'), other = setup('+12025550104');
const settings = (x = first.whatsapp, y = other.whatsapp) =>
  JSON.stringify({ [a]: { whatsapp: x }, [b]: { whatsapp: y } });
function event(event_type, overrides = {}, { whatsapp } = first) {
  const inbound = event_type === 'message.received';
  return { data: { id: randomUUID(), event_type, occurred_at: new Date().toISOString(), payload: {
    id: randomUUID(), type: 'WHATSAPP', direction: inbound ? 'inbound' : 'outbound',
    messaging_profile_id: whatsapp.messagingProfileId, from: { phone_number: inbound ? number : whatsapp.from },
    to: inbound ? whatsapp.from : [{ phone_number: number, status: 'delivered' }],
    body: { type: 'text', text: { body: 'STOP' } }, ...overrides,
  } } };
}
const signed = (raw, timestamp, key) =>
  sign(null, Buffer.from(timestamp + '|' + raw), key).toString('base64');
async function endpoint(t) {
  process.env.SAAS_STUDIO_CHANNELS = settings();
  const app = express(), path = '/api/studio-whatsapp/telnyx';
  app.use(path, route);
  app.use(express.json());
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    process.env.SAAS_STUDIO_CHANNELS = '{}';
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  return async (payload, expected = 200, { raw, offset = 0, key = first.privateKey, headers = {} } = {}) => {
    const body = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
    const timestamp = String(Math.floor(Date.now() / 1000) + offset);
    const res = await fetch('http://127.0.0.1:' + server.address().port + path, { method: 'POST', body,
      headers: { 'content-type': 'application/json', 'telnyx-timestamp': timestamp,
        'telnyx-signature-ed25519': signed(raw ?? body, timestamp, key), ...headers } });
    assert.equal(res.status, expected);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(await res.text(), '');
  };
}

test('Telnyx requires an unambiguous sender, profile and verification key and cannot impersonate Meta', () => {
  const config = { ...first.whatsapp, phoneNumberId: '123456' };
  const env = { ...process.env, SAAS_STUDIO_CHANNELS: settings(config) };
  assert.equal(route.mapped(a, env), true);
  assert.equal(route.configured(a, env), true);
  assert.equal(meta.mapped(a, env), false);
  assert.equal(route.configured(b, { ...env, SAAS_ENABLED: 'false' }), false);
  assert.equal(route.configured(b, { ...env, STUDIO_LOCAL_PREVIEW: 'true' }), false);
  assert.equal(route.mapped(b, { ...env, SAAS_STUDIO_CHANNELS: 'invalid' }), false);
  for (const changes of [{ provider: 'meta' }, { from: ['+12025550103'] },
    { messagingProfileId: 'invalid' }, { businessAccountId: '' }]) {
    assert.equal(route.mapped(a, { ...env, SAAS_STUDIO_CHANNELS: settings({ ...config, ...changes }) }), false);
  }
  env.SAAS_STUDIO_CHANNELS = settings({ ...config, publicKey: 'wrong' });
  assert.equal(route.configured(a, env), false);
  assert.equal(route.configured(b, env), true);
  env.SAAS_STUDIO_CHANNELS = settings({ ...config, from: other.whatsapp.from });
  for (const studio of [a, b]) assert.equal(route.mapped(studio, env), false);
});

test('Telnyx rejects forged, stale, oversized or misrouted events and ignores message echoes', async t => {
  const post = await endpoint(t);
  const inbound = event('message.received');
  await post(inbound, 401, { key: other.privateKey });
  await post(inbound, 401, { raw: JSON.stringify(inbound) });
  await post(inbound, 401, { offset: -360 });
  await post(inbound, 401, { offset: 360 });
  await post(inbound, 401, { headers: { 'telnyx-timestamp': '' } });
  await post(inbound, 401, { headers: { 'telnyx-signature-ed25519': 'invalid' } });
  await post(event('message.received', { messaging_profile_id: other.whatsapp.messagingProfileId }), 401);
  await post(event('message.received', { to: other.whatsapp.from }), 401);
  await post(event('message.received', { to: '+12025550105' }), 401);
  await post('{', 400);
  await post('x'.repeat(103000), 413);
  await post(inbound, 415, { headers: { 'content-type': 'text/plain' } });
  await post(inbound, 415, { headers: { 'content-encoding': 'gzip' } });
  // None of the following should perform any tenant lookup.
  await post(event('message.echo', { to: number, origin: 'whatsapp_business_app' }));
  await post(event('message.received', { origin: 'whatsapp_business_app' }));
  await post(event('message.received', { type: 'SMS' }));
  await post(event('message.received', { body: { type: 'revoke' }, text: 'STOP' }));
  await post(event('message.received', { body: { type: 'text', text: { body: 'Please do not stop!' } } }));
  await post(event('message.received', { from: { phone_number: 'US.13491208655302741918' } }));
  await post(event('message.received', { from: {}, body: { from: '', from_user_id: 'US.12025550102',
    type: 'text', text: { body: 'STOP' }, context: { from: number } } }));
  await post(event('message.received', { body: { from: '+12025550109', type: 'text', text: { body: 'STOP' } } }));
  await post(event('message.received', { from: {}, body: { from: first.whatsapp.from, type: 'text', text: { body: 'STOP' } } }));
  await post(event('message.finalized', { to: [{ phone_number: number, status: 'delivery_unconfirmed' }] }));
  process.env.SAAS_STUDIO_CHANNELS = '{}';
  await post(inbound, 503);
});

test('signed Telnyx callbacks enforce STOP, delivery order, tenant isolation and retry on early status', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Requires disposable loopback mongod', timeout: 45000,
}, async t => {
  await startRegistry(t);
  const post = await endpoint(t);
  const { Workspace } = require('../saas/models');
  const { runInWorkspace, workspaceDatabase } = require('../saas/tenantContext');
  const Lead = require('../models/Lead'), Dispatch = require('../models/ClientDispatch');
  const OptOut = require('../models/WhatsAppOptOut');
  const { keyFor, blocked } = require('../services/clientDispatch');
  const scope = (id, fn) => runInWorkspace({ _id: id, databaseName: workspaceDatabase(id) }, () => gate.withShared(fn));
  const digits = number.slice(1), id = randomUUID();
  for (const studio of [a, b]) {
    const slug = 'studio-' + studio[0];
    await Workspace.create({ _id: studio, name: slug, slug, databaseName: workspaceDatabase(studio),
      ownerAccountId: new mongoose.Types.ObjectId(), state: 'active', trialEndsAt: new Date() });
    await scope(studio, async () => {
      await Promise.all([Lead.init(), Dispatch.init(), OptOut.init()]);
      await Lead.create({ name: 'Test', email: 'test@example.test', formPhoneKey: keyFor(digits), whatsappConsentAt: new Date() });
      await Dispatch.create({ _id: 'test', kind: 'whatsappPayment', state: 'sending', recipientKey: keyFor(digits) });
    });
  }

  const state = studio => scope(studio, async () => (await Dispatch.findById('test')).state);
  const sent = event('message.sent', { id, to: [{ phone_number: number, status: 'sent' }] });
  await post(sent, 503);
  for (const studio of [a, b]) await scope(studio, () =>
    Dispatch.updateOne({ _id: 'test' }, { $set: { providerMessageKey: keyFor(id) } }));
  await post(sent);
  assert.equal(await state(a), 'sent');
  assert.equal(await state(b), 'sending');
  await post(event('message.finalized', { id, to: [{ phone_number: '+12025550105', status: 'delivered' }] }));
  await post(event('message.finalized'));
  assert.equal(await state(a), 'sent');
  const failed = event('message.finalized', { id, to: [{ phone_number: number, status: 'delivery_failed' }] });
  await post(failed);
  assert.equal(await state(a), 'failed');
  await post(event('message.finalized', { id }));
  await post(failed);
  assert.equal(await state(a), 'delivered');
  await post(event('message.read', { id, to: [{ phone_number: number, status: 'read' }] }));
  await post(sent);
  assert.equal(await state(a), 'read');
  assert.equal(await state(b), 'sending');

  const incoming = event('message.received');
  await post(incoming);
  const revoked = await scope(a, async () => (await OptOut.findOne()).revokedAt);
  await post(incoming);
  await post(event('message.received', { body: { type: 'text', text: { body: 'START' } } }));
  await scope(a, async () => {
    assert.equal(await blocked(digits), true);
    assert.equal(await OptOut.countDocuments(), 1);
    assert.equal(+(await OptOut.findOne()).revokedAt, +revoked);
    assert.equal(await Lead.countDocuments({ whatsappRevokedAt: { $ne: null } }), 1);
  });
  assert.equal(await scope(b, () => blocked(digits)), false);
  await post(event('message.received', { body: { type: 'interactive',
    interactive: { button_reply: { id: 'OPT_OUT' } } } }, other), 200, { key: other.privateKey });
  assert.equal(await scope(b, () => blocked(digits)), true);

  // Only the signed sender identifies the client. A BSUID can coexist with
  // a visible phone number but its numeric suffix cannot identify a client.
  await post(event('message.received', { from: {}, body: { from: '+12025550108', from_user_id: 'US.12025550109',
    type: 'button', button: { text: 'No more messages', payload: 'STOP' } } }));
  await post(event('message.received', { from: { phone_number: '+12025550107' }, body: { type: 'edit',
    edit: { message: { type: 'text', text: { body: 'unsubscribe' } } } } }));
  await scope(a, async () => {
    assert.equal(await blocked('12025550108'), true);
    assert.equal(await blocked('12025550109'), false);
    assert.equal(await blocked('12025550107'), true);
  });
});
