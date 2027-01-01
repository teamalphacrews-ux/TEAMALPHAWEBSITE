const test = require('node:test');
const assert = require('node:assert/strict');
const provider = require('../services/telnyxWhatsApp');
const { submitTemplate, whatsAppConfig } = require('../services/workspaceChannels');
const { byTemplate } = require('../utils/whatsappRules');

const api = 'https://api.studio.example.test';
const config = {
  provider: 'telnyx', businessAccountId: '123456789012345', from: '+12025550101',
  messagingProfileId: '4001799e-1457-4c7f-a96a-735ed44c7de7',
  publicKey: Buffer.alloc(32, 7).toString('base64'), apiKey: 'fictional-bearer-key-not-real',
  language: 'en_US', template: 'studio_invoice', invoice: 'studio_invoice',
};
const phone = {
  phone_number: config.from, waba_id: config.businessAccountId, phone_number_id: '987654321',
  enabled: true, is_on_biz_app: true, coexistence_state: 'active', status: 'CONNECTED',
};
const profile = {
  id: config.messagingProfileId, enabled: true, webhook_api_version: '2',
  webhook_url: api + '/api/studio-whatsapp/telnyx',
};
const assignment = { profile_id: config.messagingProfileId, phone_number_id: phone.phone_number_id };
const template = {
  name: config.template, category: 'UTILITY', language: config.language, status: 'APPROVED',
  whatsapp_business_account: { id: config.businessAccountId },
  components: [{ type: 'BODY', text: 'Invoice from {{1}}, reference {{2}}. View at {{3}}. Reply STOP to opt out.' }],
};
const to = '12025550102';
const values = ['Example Studio', 'INV-0001', 'https://studio.example.test/invoice/demo'];
const receipt = { data: { id: '4031938e-60e4-4235-a8dd-0b1c55a23e7a', type: 'WHATSAPP', direction: 'outbound',
  from: { phone_number: config.from }, to: [{ phone_number: '+' + to }], messaging_profile_id: profile.id } };

function setup(t) {
  const previous = process.env.API_PUBLIC_URL;
  process.env.API_PUBLIC_URL = api;
  t.after(() => {
    if (previous === undefined) delete process.env.API_PUBLIC_URL;
    else process.env.API_PUBLIC_URL = previous;
  });
}

function sender({ phonePatch, profilePatch, assignmentPatch } = {}) {
  return async ({ path }) => {
    if (path === 'whatsapp/phone_numbers/%2B12025550101') return { data: { ...phone, ...phonePatch } };
    if (path === 'whatsapp/phone_numbers/%2B12025550101/profile') return { data: { ...assignment, ...assignmentPatch } };
    if (path === 'messaging_profiles/' + profile.id) return { data: { ...profile, ...profilePatch } };
    throw new Error('Unexpected request');
  };
}

test('Telnyx validates operator credentials and rejects malformed identifiers before any request', async t => {
  setup(t);
  assert.equal(provider.validConfig(config), true);
  let calls = 0;
  for (const patch of [
    { provider: 'meta' }, { from: '12025550101' }, { from: '+1/../../x' }, { from: [config.from] },
    { messagingProfileId: '../other' }, { businessAccountId: 12345 }, { apiKey: 'short' },
    { apiKey: config.apiKey + '\r\n' }, { publicKey: config.publicKey.slice(0, -1) }, { language: 'en-US' },
  ]) {
    const bad = { ...config, ...patch };
    assert.equal(provider.validConfig(bad), false);
    await assert.rejects(provider.checkSender(bad, async () => { calls++; }), /setup incomplete/);
  }
  await assert.rejects(provider.send(config, '+' + to, values, async () => { calls++; }), { beforeSubmission: true });
  await assert.rejects(provider.send(config, to, ['\n'], async () => { calls++; }), { beforeSubmission: true });
  for (const url of ['http://127.0.0.1', 'https://user:password@example.test', '']) {
    process.env.API_PUBLIC_URL = url;
    await assert.rejects(provider.checkSender(config, async () => { calls++; }), /setup incomplete/);
  }
  assert.equal(calls, 0);
});

test('only active coexistence on the expected sender, WABA, inbound profile and HTTPS endpoint can pass', async t => {
  setup(t);
  assert.equal(await provider.checkSender(config, sender()), true);
  for (const phonePatch of [
    { phone_number: '+' + to }, { enabled: false }, { is_on_biz_app: 'true' }, { waba_id: '12345' },
    { status: 'OFFLINE' }, { coexistence_state: 'syncing' }, { coexistence_state: 'disconnected' },
    { coexistence_state: 'sync_complete' }, { coexistence_state: null },
  ]) await assert.rejects(provider.checkSender(config, sender({ phonePatch })), /coexistence/);
  for (const assignmentPatch of [{ profile_id: 'wrong-profile' }, { phone_number_id: '54321' }]) {
    await assert.rejects(provider.checkSender(config, sender({ assignmentPatch })), /profile/);
  }
  for (const profilePatch of [
    { id: 'another' }, { enabled: false }, { webhook_api_version: '1' },
    { webhook_url: api + '/api/studio-whatsapp/webhook' }, { webhook_url: 'https://other.example.test/api/studio-whatsapp/telnyx' },
  ]) await assert.rejects(provider.checkSender(config, sender({ profilePatch })), /profile/);
});

test('templates must be approved, positional, body-only utilities in the exact workspace and language', async () => {
  const approved = patch => provider.approvedTemplate(config, 3, async () => ({ data: [{ ...template, ...patch }] }));
  assert.equal(await approved({}), true);
  for (const patch of [
    { category: 'MARKETING' }, { status: 'PENDING' }, { status: 'PAUSED' }, { language: 'hi' }, { name: 'another_invoice' },
    { whatsapp_business_account: { id: '9999999' } }, { whatsapp_business_account: null }, { parameter_format: 'NAMED' },
    { components: [...template.components, { type: 'BUTTONS' }] },
    ...['{{1}} {{2}}', '{{1}} {{3}} {{2}}', '{{1}} {{2}} {{3}} {{3}}', '{{name}} {{2}} {{3}}'].map(text => ({
      components: [{ type: 'BODY', text }],
    })),
  ]) assert.equal(await approved(patch), false);
});

test('template lookup follows only bounded local page numbers and verifies Telnyx account UUID against Meta ID', async () => {
  const id = '019cd44b-3a1c-781b-956e-bd33e9fd2ac6';
  const fake = waba => async ({ path, query }) => {
    if (path === 'whatsapp/business_accounts/' + id) return { data: { id, waba_id: waba } };
    assert.equal(path, 'whatsapp/message_templates');
    assert.equal(query['filter[waba_id]'], config.businessAccountId);
    assert.equal(query['filter[search]'], config.template);
    if (query['page[number]'] === 1) return { data: [], meta: { page_number: 1, total_pages: 2 } };
    return { data: [{ ...template, whatsapp_business_account: { id } }] };
  };
  assert.equal(await provider.approvedTemplate(config, 3, fake(config.businessAccountId)), true);
  assert.equal(await provider.approvedTemplate(config, 3, fake('9999999')), false);
  let count = 0;
  assert.equal(await provider.approvedTemplate(config, 3, async () =>
    ({ data: [], meta: { page_number: ++count, total_pages: 10000 } })), false);
  assert.equal(count, 5);
});

test('workspace sends a single Telnyx WhatsApp template after consent recheck, storing only the message ID', async t => {
  setup(t);
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (href, options) => {
    requests.push({ href, options });
    const path = new URL(href).pathname.slice('/v2/'.length);
    if (path === 'messages/whatsapp') return Response.json(receipt);
    if (path === 'whatsapp/message_templates') return Response.json({ data: [template] });
    return Response.json(await sender()({ path }));
  });
  const submit = hooks => submitTemplate('invoice', to, values, undefined, config, hooks);
  assert.deepEqual(await submit({ authorize: async () => false }), { skipped: true });
  assert.equal(requests.length, 4);
  assert.equal(requests.every(({ options }) => options.method === 'GET'), true);
  const accepted = [];
  assert.deepEqual(await submit({ authorize: async () => true, accepted: async id => accepted.push(id) }), { submitted: true });
  assert.deepEqual(accepted, [receipt.data.id]);
  assert.equal(requests.length, 9);
  for (const { href, options } of requests) {
    assert.equal(new URL(href).origin, 'https://api.telnyx.com');
    assert.equal(href.includes(config.apiKey), false);
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer ' + config.apiKey);
    assert.ok(options.signal instanceof AbortSignal);
  }
  const sends = requests.filter(row => row.options.method === 'POST');
  assert.equal(sends.length, 1);
  assert.equal(sends[0].href, 'https://api.telnyx.com/v2/messages/whatsapp');
  assert.match(sends[0].options.headers['Idempotency-Key'], /^[a-f0-9-]{36}$/);
  assert.deepEqual(JSON.parse(sends[0].options.body), {
    type: 'WHATSAPP', from: config.from, to: '+' + to, messaging_profile_id: config.messagingProfileId,
    whatsapp_message: { type: 'template', template: { name: 'studio_invoice', language: { code: 'en_US' },
      components: [{ type: 'body', parameters: values.map(text => ({ type: 'text', text })) }] } },
  });
});

test('all fourteen utility workflows check exact template scope and send the expected ordered parameters', async t => {
  setup(t);
  const counts = {
    acknowledgment: 1, payment: 3, quote: 3, quoteReminder: 3, invoice: 3, invoiceReminder: 3, receipt: 4,
    delivery: 4, deliveryReminder: 4, ownerAlert: 2, welcome: 2, crewAssignment: 3, editorAssignment: 3, eventReminder: 3,
  };
  assert.equal(byTemplate.size, Object.keys(counts).length);
  const configured = { ...config };
  for (const kind of Object.keys(counts)) configured[kind] = 'studio_' + kind.toLowerCase();
  for (const [kind, count] of Object.entries(counts)) {
    const route = whatsAppConfig(kind, configured);
    assert.equal(route.template, configured[kind]);
    const parameters = Array.from({ length: count }, (_, i) => kind + ' value ' + (i + 1));
    const text = 'Update ' + parameters.map((_, i) => '{{' + (i + 1) + '}}').join(', ') + '.';
    const requests = [];
    const mock = async req => {
      requests.push(req);
      if (req.path === 'whatsapp/message_templates') return { data: [{
        ...template, name: route.template, components: [{ type: 'BODY', text }],
      }] };
      if (req.path === 'messages/whatsapp') return receipt;
      return sender()(req);
    };
    await assert.rejects(submitTemplate(kind, to, parameters.slice(1), mock, route));
    assert.equal(requests.length, 0);
    assert.deepEqual(await submitTemplate(kind, to, parameters, mock, route), { submitted: true });
    const lookup = requests.find(req => req.path === 'whatsapp/message_templates');
    assert.equal(lookup.method, 'GET');
    assert.deepEqual(lookup.query, {
      'filter[waba_id]': config.businessAccountId, 'filter[search]': route.template,
      'filter[status]': 'APPROVED', 'filter[category]': 'UTILITY', 'page[size]': 50, 'page[number]': 1,
    });
    const posts = requests.filter(req => req.method === 'POST');
    assert.equal(posts.length, 1);
    assert.deepEqual(posts[0].body.whatsapp_message.template, {
      name: route.template, language: { code: config.language },
      components: [{ type: 'body', parameters: parameters.map(text => ({ type: 'text', text })) }],
    });
  }
});

test('a template response with conflicting provider errors cannot authorize a send', async t => {
  setup(t);
  const methods = [];
  t.mock.method(globalThis, 'fetch', async (href, options) => {
    methods.push(options.method);
    const path = new URL(href).pathname.slice('/v2/'.length);
    if (path === 'whatsapp/message_templates') return Response.json({ data: [template], errors: [{ code: '123' }] });
    return Response.json(await sender()({ path }));
  });
  await assert.rejects(submitTemplate('invoice', to, values, undefined, config), { beforeSubmission: true });
  assert.deepEqual(methods, ['GET', 'GET', 'GET', 'GET']);
});

test('submission rejects ambiguous responses and timeouts without retry or leaking client data', async t => {
  const fail = () => { throw new Error('socket closed ' + config.apiKey + ' ' + values[2]); };
  let reply, calls = 0;
  t.mock.method(globalThis, 'fetch', () => { calls++; return reply(); });
  for (const [make, ambiguous] of [
    [fail, true], [() => new Response('invalid JSON'), true], [() => new Response('x'.repeat(1024 * 1024 + 1)), true],
    [() => new Response(config.apiKey, { status: 503 }), true], [() => new Response(values[2], { status: 408 }), true],
    [() => new Response(config.apiKey, { status: 409 }), true], [() => new Response(config.apiKey, { status: 422 }), false],
    [() => Response.json({ data: {} }), true], [() => Response.json({ data: { id: 'invalid' } }), true],
    [() => Response.json({ ...receipt, errors: [{ detail: values[2] }] }), true],
    [() => Response.json({ data: { ...receipt.data, record_type: 'messaging_profile' } }), true],
    [() => Response.json({ data: { ...receipt.data, messaging_profile_id: 'another-profile' } }), true],
    [() => Response.json({ data: { ...receipt.data, to: [{ phone_number: config.from }] } }), true],
  ]) {
    const before = calls;
    reply = make;
    await assert.rejects(provider.send(config, to, values), err => {
      assert.equal(err.ambiguous, ambiguous);
      assert.equal(err.message, 'Telnyx request unavailable');
      assert.equal(JSON.stringify(err).includes(config.apiKey), false);
      return true;
    });
    assert.equal(calls, before + 1);
  }
});
