// Set STUDIO_AUDIT_MONGOD to a local executable for the disposable replica test.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const express = require('express');
const mongoose = require('mongoose');
const { startRegistry } = require('./platformRegistry');

const secret = randomUUID(), token = randomUUID();
Object.assign(process.env, { NODE_ENV: 'test', SAAS_ENABLED: 'true', STUDIO_LOCAL_PREVIEW: 'false',
  SAAS_WHATSAPP_APP_SECRET: secret, SAAS_WHATSAPP_VERIFY_TOKEN: token, SAAS_STUDIO_CHANNELS: '{}' });
require('../saas/tenantModels').installTenantModels();
const gate = require('../services/studioArchiveGate');
gate.installWriteFence(mongoose);
const route = require('../routes/studioWhatsAppWebhook');
const settings = (phoneNumberId, businessAccountId) => ({ whatsapp: { phoneNumberId, businessAccountId } });
const number = '12025550102';
const message = body => ({ type: 'text', id: 'wamid.incoming', from: number, text: { body } });
const status = (status, id = 'wamid.outgoing', recipient_id = number) => ({ id, status, recipient_id, timestamp: String(Math.floor(Date.now() / 1000)) });
const entry = (messages = [], statuses = [], phone = '1234567', business = '998877') => ({
  id: business, changes: [{ field: 'messages', value: { messaging_product: 'whatsapp',
    metadata: { phone_number_id: phone }, messages, statuses } }],
});
const batch = (...entry) => ({ object: 'whatsapp_business_account', entry });
const sign = raw => 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');

async function endpoint(t) {
  const app = express();
  const path = '/api/studio-whatsapp/webhook';
  app.use(path, route);
  app.use(express.json());
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  const url = 'http://127.0.0.1:' + server.address().port + path;
  async function post(payload, expected = 200, headers = {}) {
    const body = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 1);
    const response = await fetch(url, { method: 'POST', body,
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(body), ...headers } });
    assert.equal(response.status, expected);
    assert.equal(await response.text(), '');
  }
  return { url, post };
}

test('commercial webhook uses distinct credentials and unambiguous operator-owned sender numbers', () => {
  const studio = 'a'.repeat(24), second = 'b'.repeat(24);
  const env = { ...process.env, SAAS_STUDIO_CHANNELS: JSON.stringify({ [studio]: settings('1234567', '998877') }) };
  assert.equal(route.configured(env), true);
  for (const overrides of [{ SAAS_ENABLED: 'false' }, { STUDIO_LOCAL_PREVIEW: 'true' },
    { SAAS_WHATSAPP_APP_SECRET: token }, { SAAS_WHATSAPP_VERIFY_TOKEN: 'too-short' }, { SAAS_WHATSAPP_APP_SECRET: 'a'.repeat(513) }]) {
    assert.equal(route.configured({ ...env, ...overrides }), false);
  }
  assert.equal(route.mapped(studio, env), true);
  assert.equal(route.mapped(second, env), false);
  for (const business of ['998877', '112233']) {
    env.SAAS_STUDIO_CHANNELS = JSON.stringify({ [studio]: settings('1234567', '998877'), [second]: settings('1234567', business) });
    assert.equal(route.mapped(studio, env), false);
    assert.equal(route.mapped(second, env), false);
  }
  assert.equal(route.mapped(studio, { SAAS_STUDIO_CHANNELS: 'invalid' }), false);
});

test('challenge, raw bytes, limits and safe errors are handled before any database access', async t => {
  const { url, post } = await endpoint(t);
  const probe = async (mode, key, challenge, code) => {
    const res = await fetch(url + '?' + new URLSearchParams({
      'hub.mode': mode, 'hub.verify_token': key, 'hub.challenge': challenge,
    }));
    assert.equal(res.status, code);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(await res.text(), code === 200 ? challenge : '');
  };
  await probe('subscribe', token, '001234', 200);
  await probe('subscribe', randomUUID(), '1234', 403);
  await probe('unsubscribe', token, '1234', 403);
  await probe('subscribe', token, '<script>', 403);
  const payload = batch(entry([message('STOP')]));
  await post(payload, 401, { 'x-hub-signature-256': sign(JSON.stringify(payload)) });
  await post(payload, 401, { 'x-hub-signature-256': '' });
  await post(payload, 415, { 'content-type': 'text/plain' });
  await post(payload, 415, { 'content-encoding': 'gzip' });
  await post('x'.repeat(103000), 413);
  await post('{invalid', 400);
  await post({ object: 'other', entry: [] }, 400);
  await post(payload); // Unknown number must not trigger a registry lookup.
  process.env.SAAS_WHATSAPP_APP_SECRET = '';
  try { await post(payload, 503); } finally { process.env.SAAS_WHATSAPP_APP_SECRET = secret; }
});

test('signed callbacks restrict STOP and status updates to each workspace, number, recipient and message', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Requires disposable loopback mongod', timeout: 45000,
}, async t => {
  await startRegistry(t);
  const { post } = await endpoint(t);
  const { Workspace } = require('../saas/models');
  const { runInWorkspace, workspaceDatabase } = require('../saas/tenantContext');
  const Lead = require('../models/Lead'), Dispatch = require('../models/ClientDispatch');
  const OptOut = require('../models/WhatsAppOptOut');
  const Photographer = require('../models/Photographer'), Form = require('../models/EnquiryForm');
  const { keyFor, blocked } = require('../services/clientDispatch');
  const kinds = Object.keys(require('../utils/whatsappRules').rules);
  const first = new mongoose.Types.ObjectId(), other = new mongoose.Types.ObjectId();
  const make = async (_id, slug) => Workspace.create({ _id, name: slug, slug, databaseName: workspaceDatabase(_id),
    ownerAccountId: new mongoose.Types.ObjectId(), state: 'active', trialEndsAt: new Date() });
  const a = await make(first, 'a-studio'), b = await make(other, 'b-studio');
  const scope = (ws, fn) => runInWorkspace(ws, () => gate.withShared(fn));
  process.env.SAAS_STUDIO_CHANNELS = JSON.stringify({
    [first]: settings('1234567', '998877'), [other]: settings('6543210', '112233'),
  });
  for (const ws of [a, b]) await scope(ws, async () => {
    await Promise.all([Lead.init(), Dispatch.init(), OptOut.init(), Photographer.init(), Form.init()]);
    const recipientKey = keyFor(number);
    const consentAt = new Date();
    await Form.create({ _id: 'studio', whatsappOwnerAlert: true, whatsappCrewAssignment: true,
      whatsappSince: { whatsappOwnerAlert: consentAt, whatsappCrewAssignment: consentAt },
      ownerWhatsApp: { owner: ws.ownerAccountId, digits: number, consentAt } });
    await Photographer.insertMany([number, '12025550109'].map((digits, i) => ({
      name: 'Fictional crew ' + i, email: 'crew' + i + '@example.test', phone: '+' + digits,
      whatsappAssignmentPermission: { grantedAt: consentAt, phoneKey: keyFor(digits) },
    })));
    await Lead.insertMany(['a', 'b'].map(name => ({ name, email: name + '@example.test', formPhoneKey: recipientKey,
      whatsappConsentAt: new Date() })));
    await Lead.create({ name: 'Other', email: 'another@example.test', formPhoneKey: keyFor('12025550109') });
    await Dispatch.insertMany([...kinds, 'emailReply'].map((kind, index) => ({ _id: kind, kind, state: 'submitted',
      recipientKey, providerMessageKey: keyFor(index === 0 ? 'wamid.outgoing' : 'wamid.' + index) })));
  });

  await post(batch(entry([message('STOP')], [status('read')], '1234567', '112233'),
    entry([message('Do not stop'), message('START')], [status('read', 'wamid.outgoing', '12025550109'),
      status('delivered', 'wamid.other'), status('unknown'), status('read', 'wamid.' + kinds.length)])));
  const verifyUntouched = ws => scope(ws, async () => {
    assert.equal(await OptOut.countDocuments(), 0);
    assert.equal(await blocked(number), false);
    assert.equal(await Lead.countDocuments({ whatsappRevokedAt: { $ne: null } }), 0);
    assert.equal(await Photographer.countDocuments({ 'whatsappAssignmentPermission.grantedAt': { $ne: null } }), 2);
    assert.ok(await Form.exists({ _id: 'studio', version: 0, whatsappOwnerAlert: true, 'ownerWhatsApp.digits': number }));
    assert.equal(await Dispatch.countDocuments({ state: 'submitted' }), kinds.length + 1);
  });
  await verifyUntouched(a);
  await verifyUntouched(b);
  const stopBatch = batch(entry([message('  sTop!  '), message('UNSUBSCRIBE')], [status('sent')]));
  // The callback can arrive before the provider response has been stored.
  await scope(a, () => Dispatch.updateOne({ _id: kinds[0] },
    { $set: { state: 'sending' }, $unset: { providerMessageKey: 1 } }));
  await post(batch(entry([], [{ ...status('sent'), timestamp: '1234567890' }])));
  await post(batch(entry([], [status('sent', 'wamid.unrelated', '12025550109')])));
  await post(stopBatch, 503);
  await scope(a, async () => {
    assert.equal(await OptOut.countDocuments(), 1);
    assert.equal((await Dispatch.findById(kinds[0])).state, 'sending');
    await Dispatch.updateOne({ _id: kinds[0] }, { $set: { providerMessageKey: keyFor('wamid.outgoing') } });
  });
  await post(stopBatch);
  const timestamp = await scope(a, async () => {
    const record = await OptOut.findOne().lean();
    assert.deepEqual(Object.keys(record).sort(), ['_id', 'revokedAt']);
    assert.equal(record._id, keyFor(number));
    assert.equal(await blocked(number), true);
    assert.equal(await blocked('12025550109'), false);
    assert.equal(await Lead.countDocuments({ whatsappRevokedAt: record.revokedAt }), 2);
    assert.equal(await Lead.countDocuments({ whatsappRevokedAt: null }), 1);
    const member = await Photographer.findOne({ phone: '+' + number }).select('+whatsappAssignmentPermission').lean();
    assert.deepEqual(member.whatsappAssignmentPermission, { revokedAt: record.revokedAt });
    assert.equal(await Photographer.countDocuments({ 'whatsappAssignmentPermission.grantedAt': { $ne: null } }), 1);
    const form = await Form.findById('studio').select('+ownerWhatsApp').lean();
    assert.equal(form.whatsappOwnerAlert, false);
    assert.equal(form.ownerWhatsApp, undefined);
    assert.equal(form.whatsappSince.whatsappOwnerAlert, undefined);
    assert.equal(form.whatsappCrewAssignment, true);
    assert.ok(form.whatsappSince.whatsappCrewAssignment);
    assert.equal(form.version, 1);
    assert.equal((await Dispatch.findById(kinds[0])).state, 'sent');
    return +record.revokedAt;
  });
  await post(stopBatch);
  await post(batch(entry([message('START')], [status('delivered'), status('sent'), status('failed')])));
  await scope(a, async () => {
    assert.equal(await OptOut.countDocuments(), 1);
    assert.equal(+(await OptOut.findOne()).revokedAt, timestamp);
    assert.ok(await Form.exists({ _id: 'studio', version: 1, whatsappOwnerAlert: false }));
    assert.ok(await Photographer.exists({ phone: '+' + number, 'whatsappAssignmentPermission.revokedAt': new Date(timestamp) }));
    assert.equal((await Dispatch.findById(kinds[0])).state, 'delivered');
  });
  await verifyUntouched(b);
  await post(batch(entry([], kinds.map((kind, index) => status('read', index ? 'wamid.' + index : 'wamid.outgoing'))),
    entry([{ type: 'interactive', id: 'wamid.click', from: number, interactive: { button_reply: { id: 'OPT_OUT', title: 'Opt out' } } }],
      [status('failed')], '6543210', '112233')));
  await post(batch(entry([], [status('failed'), status('delivered')]), entry([], [status('sent')], '6543210', '112233')));
  await scope(a, async () => {
    assert.equal(await Dispatch.countDocuments({ state: 'read' }), kinds.length);
    assert.equal((await Dispatch.findById('emailReply')).state, 'submitted');
    await Lead.create({ name: 'Later enquiry', email: 'later@example.test',
      formPhoneKey: keyFor(number), whatsappConsentAt: new Date() });
    assert.equal(await blocked(number), true, 'a new enquiry must not undo a STOP');
  });
  await scope(b, async () => {
    assert.equal(await OptOut.countDocuments(), 1);
    assert.equal((await Dispatch.findById(kinds[0])).state, 'failed');
    assert.equal(await Dispatch.countDocuments({ state: 'submitted' }), kinds.length);
  });
});
