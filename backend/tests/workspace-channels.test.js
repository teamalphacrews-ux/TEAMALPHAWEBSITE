const test = require('node:test');
const assert = require('node:assert/strict');
const { studioSmtp, channelConfig, whatsAppConfig, submitTemplate } = require('../services/workspaceChannels');
const smtp = { from: 'studio@example.test', host: 'smtp.example.test', user: 'studio', pass: 'fake-credential' };
const whatsapp = { acknowledgment: 'received', payment: 'due', phoneNumberId: '1234567', businessAccountId: '6543210',
  token: 'only-for-testing-fake-provider', version: 'v22.0', language: 'en_US' };

test('operator credentials stay scoped to a single workspace and local previews stay offline', () => {
  const env = { SAAS_STUDIO_CHANNELS: JSON.stringify({ one: { smtp } }), SMTP_USER: 'other@example.test' };
  assert.deepEqual(channelConfig(env, { _id: 'one' }), { smtp });
  assert.deepEqual(channelConfig(env, { _id: 'two' }), {});
  assert.deepEqual(channelConfig(env, null), {});
  assert.deepEqual(channelConfig({ ...env, STUDIO_LOCAL_PREVIEW: 'true' }, { _id: 'one' }), {});
  assert.deepEqual(channelConfig({ SAAS_STUDIO_CHANNELS: 'broken JSON' }, { _id: 'one' }), {});
  assert.equal(studioSmtp({ ...smtp, from: 'a@example.test,b@example.test' }), null);
  assert.equal(studioSmtp({ ...smtp, port: 25 }), null);
  assert.equal(studioSmtp({ ...smtp, port: 465 }).transport.secure, true);
  assert.equal(studioSmtp(smtp).transport.requireTLS, true);
  assert.equal(whatsAppConfig('acknowledgment', { ...whatsapp, phoneNumberId: ['1234567'] }), null);
  assert.equal(whatsAppConfig('payment', { ...whatsapp, payment: '../x' }), null);
});

const approved = { name: 'due', language: 'en_US', status: 'APPROVED', category: 'UTILITY',
  components: [{ type: 'BODY', text: 'Studio {{1}}. Balance {{2}} due by {{3}}.' }] };
const call = graph => submitTemplate('payment', '12025550102', ['Luma', 'INR 105000.00', '2090-05-01'], graph, whatsAppConfig('payment', whatsapp));
test('only approved positional utility templates reach the provider', async () => {
  for (const override of [{ status: 'REJECTED' }, { category: 'MARKETING' }, { language: 'fr' }, { name: 'other' },
    { parameter_format: 'NAMED' }, { components: [{ type: 'BODY', text: '{{1}}' }] }]) {
    let posts = 0;
    await assert.rejects(call(async req => {
      if (req.path.endsWith('/phone_numbers')) return { data: [{id:whatsapp.phoneNumberId, status: 'CONNECTED' }] };
      if (req.method === 'POST') posts++;
      return { data: [{ ...approved, ...override }] };
    }), /Approved/);
    assert.equal(posts, 0);
  }
});

test('payment template is submitted once with exact balance and no secrets in its receipt', async () => {
  let count = 0;
  const result = await call(async req => {
    if (req.path.endsWith('/phone_numbers')) return { data: [{id:whatsapp.phoneNumberId, status: 'CONNECTED' }] };
    if (req.method !== 'POST') {
      assert.equal(req.path, '6543210/message_templates');
      return { data: [approved] };
    }
    count++;
    assert.equal(req.path, '1234567/messages');
    assert.equal(req.body.to, '12025550102');
    assert.deepEqual(req.body.template.components[0].parameters.map(item => item.text), ['Luma', 'INR 105000.00', '2090-05-01']);
    return { messages: [{ id: 'simulated-message' }] };
  });
  assert.deepEqual(result, { submitted: true });
  assert.equal(count, 1);
  await assert.rejects(call(async req => req.path.endsWith('/phone_numbers') ?
    { data:[{id:whatsapp.phoneNumberId, status: 'CONNECTED' }] } : req.method === 'POST' ? {} : { data: [approved] }), { ambiguous: true });
  await assert.rejects(call(async req => {
    assert.equal(req.path,'6543210/phone_numbers');
    return { data:[{id:'9999999'}] };
  }), /Cannot verify sender/);
});

test('the first follow-up stays on the selected calendar day across local midnight and daylight savings', () => {
  const { followUpDate } = require('../routes/enquiryForms');
  assert.equal(followUpDate(new Date('2026-12-16T20:10:00Z'), 'Asia/Kolkata', 0).toISOString(), '2026-12-17T00:00:00.000Z');
  assert.equal(followUpDate(new Date('2026-11-01T04:15:00Z'), 'America/New_York', 1).toISOString(), '2026-11-02T00:00:00.000Z');
});
