const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac, randomUUID } = require('node:crypto');
const express = require('express');

const settings = '/api/studio/settings/enquiry-form';
const callback = '/api/studio-whatsapp/webhook';
const apiOrigin = 'https://api.example.test';
const origin = 'https://studio.example.test';
const templates = {
  ownerAlert: 'studio_new_enquiry', welcome: 'studio_booking_welcome', crewAssignment: 'studio_crew_assigned',
  editorAssignment: 'studio_edit_assigned', eventReminder: 'studio_event_brief',
  acknowledgment: 'studio_enquiry_received', quote: 'studio_quote', quoteReminder: 'studio_quote_review',
  invoice: 'studio_invoice', invoiceReminder: 'studio_invoice_review', payment: 'studio_payment_due',
  receipt: 'studio_payment_recorded', delivery: 'studio_delivery', deliveryReminder: 'studio_album_review',
};

// Exercise the actual Cloud API adapter. Only Graph requests get simulated,
// all other URLs must pass the support fixture's loopback-only network fence.
function mockGraph(t, config) {
  const { version, phoneNumberId, businessAccountId } = config;
  const { rules } = require('../utils/whatsappRules');
  const localFetch = global.fetch;
  const state = { posts: [], blocked: templates.quote, senderStatus: 'CONNECTED', subscriptionChecks: 0,
    subscribedApp: process.env.SAAS_WHATSAPP_APP_ID };
  const reply = data => Response.json({ data });
  t.mock.method(global, 'fetch', async (url, options) => {
    const { origin, pathname, searchParams } = new URL(url);
    if (origin !== 'https://graph.facebook.com') return localFetch(url, options);
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer ' + config.token);
    assert.equal(searchParams.has('access_token'), false);
    assert.equal(options.redirect, 'error');
    if (state.offline) return Response.json({}, { status: 503 });
    if (pathname === '/' + version + '/' + businessAccountId + '/phone_numbers') {
      assert.equal(options.method, 'GET');
      const fields = searchParams.get('fields').split(',');
      assert.ok(fields.includes('id') && fields.includes('status'));
      return reply([{ id: phoneNumberId, status: state.senderStatus }]);
    }
    if (pathname === '/' + version + '/' + businessAccountId + '/subscribed_apps') {
      assert.equal(options.method, 'GET');
      state.subscriptionChecks++;
      return reply([{ whatsapp_business_api_data: { id: state.subscribedApp } }]);
    }
    if (pathname === '/' + version + '/' + businessAccountId + '/message_templates') {
      assert.equal(options.method, 'GET');
      const name = searchParams.get('name');
      const { count } = Object.values(rules).find(rule => config[rule.template] === name);
      const text = Array.from({ length: count }, (_, i) => 'Item {{' + (i + 1) + '}}.').join(' ');
      return reply([{ name, language: config.language, category: 'UTILITY',
        status: name === state.blocked ? 'PENDING' : 'APPROVED', components: [{ type: 'BODY', text }] }]);
    }
    assert.equal(pathname, '/' + version + '/' + phoneNumberId + '/messages');
    assert.equal(options.method, 'POST');
    const id = 'wamid.' + randomUUID();
    state.posts.push({ id, ...JSON.parse(options.body) });
    return Response.json({ messaging_product: 'whatsapp', messages: [{ id }] });
  });
  return state;
}

test('Studio X OS submits 14 distinct WhatsApp events directly to Meta once each and honors signed receipts and STOP', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Requires a disposable local Mongo replica set',
}, async t => {
  const server = await require('../integration/supportFixture.cjs').fixture(t, ({ app }) => {
    const intake = require('../routes/enquiryForms');
    const access = require('../saas/access').createWorkspaceMiddleware();
    const gate = require('../services/studioArchiveGate').middleware();
    const workspace = require('../saas/publicTokens').createPublicWorkspaceMiddleware();
    t.mock.method(require('../services/googleCalendarService'), 'syncToGoogle', async () => {});
    t.mock.method(require('../services/ReminderService'), 'sendEventNotification', async () => {});
    app.use('/api/photographers', express.json(), access, gate, require('../routes/photographerRoutes'));
    app.use('/api/calendar', express.json(), access, gate, (req, _res, next) => { req.io = app.get('io'); next(); },
      require('../routes/calendarRoutes'));
    app.use(callback, require('../routes/studioWhatsAppWebhook'));
    app.use(settings, express.json(), access, gate, intake.manage);
    app.use('/api/enquiry-forms', express.json(), access, workspace, gate, intake.publicForm);
    app.use('/api/quotes', express.json(), workspace, gate, require('../routes/publicQuoteRoutes'));
    app.use('/api/tasks', express.json(), access, gate, require('../routes/taskRoutes'));
  });
  const owner = await server.studio('Fictional Studio', 'Tara');
  const { Workspace } = require('../saas/models');
  const studio = await Workspace.findByIdAndUpdate(owner.scope.workspaceId, { $set: { planId: 'scale' } },
    { returnDocument: 'after' });
  const { runInWorkspace } = require('../saas/tenantContext');
  const { withShared } = require('../services/studioArchiveGate');
  const run = fn => runInWorkspace(studio, () => withShared(fn, { integrations: true }));
  const config = { phoneNumberId: '123456789876543', businessAccountId: '123456789012345',
    version: 'v23.0', token: randomUUID(), language: 'en_US', ...templates };
  const secret = randomUUID();
  Object.assign(process.env, { API_PUBLIC_URL: apiOrigin, FRONTEND_URL: origin,
    SAAS_WHATSAPP_APP_ID: '109876543210987', SAAS_WHATSAPP_APP_SECRET: secret, SAAS_WHATSAPP_VERIFY_TOKEN: randomUUID(),
    SAAS_STUDIO_CHANNELS: '{}' });
  const provider = mockGraph(t, config);
  const { posts } = provider;
  const dispatch = require('../services/clientDispatch');
  const { runInvoiceDeliveryJobs } = require('../services/invoiceDelivery');
  const Lead = require('../models/Lead'), Quote = require('../models/Quotation'), Invoice = require('../models/Invoice');
  const call = async (path, body, status = 200, method = body ? 'POST' : 'GET') => {
    const headers = { 'Content-Type': 'application/json' };
    if (!/^\/api\/(quotes|enquiry-forms)\//.test(path)) headers.Authorization = 'Bearer ' + owner.session.token;
    const res = await fetch(server.base + path, { headers, method, body: body && JSON.stringify(body) });
    const data = await res.json();
    assert.equal(res.status, status, method + ' ' + path + ': ' + (data.error || data.msg || res.statusText));
    return data;
  };
  const switches = Object.keys(require('../utils/whatsappRules').rules);
  assert.equal(switches.length, 14);
  const initial = await call(settings);
  assert.equal(initial.channels.whatsappSender, false);
  assert.ok(switches.every(k => !initial.channels[k]));
  await call(settings + '/verify-whatsapp', {}, 409);
  await call(settings, { ...initial.form, enabled: true, whatsappReply: true }, 409, 'PUT');
  const channelMap = JSON.stringify({ [studio.id]: { whatsapp: config } });
  process.env.SAAS_STUDIO_CHANNELS = channelMap;
  const first = await call(settings);
  assert.equal(first.channels.whatsappSender, true);
  assert.equal(first.channels.whatsappCallback, true);
  assert.ok(first.approval.missing.includes('template'), 'approval codes require a separate authentication template');
  const blocked = await call(settings + '/verify-whatsapp', {});
  assert.equal(blocked.templates.whatsappQuote, 'ineligible');
  const prefs = { ...first.form, enabled: true, whatsappOwnerPhone: '+12025550108', whatsappOwnerConsent: true,
    ...Object.fromEntries(switches.map(k => [k, true])) };
  await call(settings, prefs, 409, 'PUT');
  const rejected = await call(settings);
  assert.ok(switches.every(k => !rejected.form[k]), 'a pending template cannot partially enable automation');
  provider.blocked = null;
  provider.senderStatus = 'OFFLINE';
  await call(settings + '/verify-whatsapp', {}, 409);
  await call(settings, prefs, 409, 'PUT');
  provider.senderStatus = 'CONNECTED';
  provider.subscribedApp = '109876543210986';
  await call(settings + '/verify-whatsapp', {}, 409);
  await call(settings, prefs, 409, 'PUT');
  assert.deepEqual((await call(settings)).form, first.form, 'invalid senders must not change studio preferences');
  provider.subscribedApp = process.env.SAAS_WHATSAPP_APP_ID;
  const check = await call(settings + '/verify-whatsapp', {});
  assert.ok(switches.every(k => check.templates[k] === 'approved'));
  const { form } = await call(settings, prefs, 200, 'PUT');
  assert.ok(switches.every(k => form[k]));
  assert.equal(posts.length, 0, 'verifying and enabling are read-only at the provider');

  const checksBeforeEvents = provider.subscriptionChecks;
  const intake = '/api/enquiry-forms/' + form.path.split('/').pop();
  const input = { name: 'Fictional Couple', email: 'couple@example.test', phone: '+12025550102',
    eventType: 'Wedding', contactConsent: true, whatsapp: true, whatsappScope: 'booking-v3', requestId: 'a'.repeat(32) };
  await call(intake, input, 202);
  await call(intake, input, 202);
  const twice = fn => Promise.all([run(fn), run(fn)]);
  const issueAndFollowUp = async () => {
    await twice(() => dispatch.runClientUpdates());
    const after48h = new Date(Date.now() + 48 * 3600000);
    await twice(() => dispatch.runClientUpdates(after48h));
  };
  await twice(dispatch.runReplies);
  assert.equal(posts.length, 2);
  const lead = await run(async () => {
    const lead = await Lead.findOne({ email: input.email });
    await require('../services/enquiryProject').projectForEnquiry(lead.id);
    return Lead.findById(lead.id);
  });
  const items = ['Photo', 'Film', 'Album'].map((title, i) =>
    ({ title, quantity: 1, unitPricePaise: [7000000, 6000000, 2000000][i] }));
  const quote = await run(() => Quote.create({ title: 'Wedding', lead: lead.id, clientName: lead.name,
    contactId: lead.contactId, studioProjectId: lead.studioProjectId, clientPhone: input.phone,
    email: lead.email, items, totalPaise: 15000000, subtotalPaise: 15000000, documentNumber: 'Q-100',
    discountValue: 0, taxPaise: 0, autoCreateInvoice: true, expiryEnabled: false, remindersEnabled: true }));
  const { token } = await call('/api/studio/quotations/' + quote.id + '/share', {});
  await issueAndFollowUp();
  await call('/api/quotes/' + token + '/accept', { consent: true, acceptedBy: input.name, revision: 1 });
  await twice(() => dispatch.runClientUpdates());
  const invoice = await run(() => Invoice.findOne({ leadId: lead.id }));
  assert.equal(invoice.clientPhone, input.phone);
  assert.equal(invoice.total, 150000);
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const invoicePath = '/api/invoices/' + invoice.id;
  const edited = await call(invoicePath, { editVersion: invoice.editVersion, invoiceDate: today, dueDate: today,
    paymentReminders: true, reminderOffsets: [0] }, 200, 'PUT');
  await call(invoicePath + '/approve', { editVersion: edited.editVersion });
  const { url } = await call(invoicePath + '/share', {});
  await issueAndFollowUp();
  const summary = await call('/api/studio/finance');
  await call('/api/studio/booking-payments/' + lead.id + '/reconcile', {
    invoiceId: invoice.id, version: summary.matches[0].version, paidPaise: 4500000,
    verified: true, ledger: 'post', newReceipt: true, date: today,
  });
  await twice(() => dispatch.runClientUpdates());
  await twice(runInvoiceDeliveryJobs);
  const album = { lead: lead.id, title: 'Private album', deliveryType: 'Album', productionStage: 'Ready',
    deliveryUrl: 'https://files.example.test/private-gallery', clientVisible: true };
  await call('/api/tasks', album, 201);
  await issueAndFollowUp();

  const crew = { name: 'Alex', email: 'crew@example.test', phone: '+12025550123', whatsappAssignmentConsent: true };
  await call('/api/photographers', crew, 201);
  const editor = await call('/api/photographers', { ...crew, name: 'River', email: 'edit@example.test',
    phone: '+12025550124', specialty: 'EDITOR' }, 201);
  const { dateStart } = require('../utils/calendarDateRange');
  const { addDays } = require('../utils/documentDefaults');
  const { localDay } = require('../utils/productionDeadlines');
  const timezone = 'Asia/Kolkata';
  const day = addDays(localDay(new Date(), timezone), 2);
  const start = dateStart(addDays(day, 15), timezone);
  const reminderAt = new Date(+dateStart(day, timezone) + 9 * 3600000);
  await call('/api/calendar', { title: 'Fictional wedding', type: 'Wedding', teamMembers: [crew.name],
    lead: lead.id, start, end: new Date(+start + 3600000) }, 201);
  await call('/api/tasks', { lead: lead.id, title: 'Fictional edit', assignee: editor._id, deliveryType: 'Album' }, 201);
  await twice(() => dispatch.runClientUpdates());
  await twice(() => dispatch.runClientUpdates(reminderAt));
  const nameOf = post => post.template.name;
  const find = key => posts.find(post => nameOf(post) === templates[key]);
  assert.deepEqual(posts.map(nameOf).sort(), Object.values(templates).sort());
  assert.ok(provider.subscriptionChecks - checksBeforeEvents >= posts.length, 'recheck the subscription before each send');
  for (const post of posts) {
    const destination = { [templates.crewAssignment]: crew.phone, [templates.editorAssignment]: editor.phone,
      [templates.ownerAlert]: prefs.whatsappOwnerPhone }[nameOf(post)] || input.phone;
    assert.equal(post.to, destination.slice(1));
    assert.equal(post.messaging_product, 'whatsapp');
    assert.equal(post.type, 'template');
    assert.deepEqual(post.template.language, { code: config.language });
    assert.equal(post.template.components.length, 1);
    const [body] = post.template.components;
    assert.equal(body.type, 'body');
    assert.ok(body.parameters.every(field => field.type === 'text' && field.text.trim()));
  }
  const parameters = key => find(key).template.components[0].parameters.slice(1).map(p => p.text);
  const quoteUrl = origin + '/quote/' + token;
  assert.deepEqual(parameters('welcome'), [quoteUrl]);
  assert.equal(parameters('eventReminder')[1], quoteUrl + '#project-brief');
  for (const index of ['quote', 'quoteReminder']) assert.deepEqual(parameters(index), ['Q-100', quoteUrl]);
  for (const index of ['invoice', 'invoiceReminder']) assert.deepEqual(parameters(index), [invoice.documentNumber, url]);
  assert.deepEqual(parameters('receipt'), [invoice.documentNumber, 'INR 45000.00', url]);
  assert.deepEqual(parameters('payment'), ['INR 105000.00', today]);
  assert.deepEqual(parameters('delivery'), ['Album', 'Review requested', quoteUrl + '#project-delivery']);
  assert.deepEqual(parameters('deliveryReminder'), ['Album', 'Review pending', quoteUrl + '#project-delivery']);
  const history = await call(settings);
  assert.equal(history.recent.length, 14);
  assert.ok(history.recent.every(row => row.state === 'submitted'));
  for (const value of [config.token, secret, posts[0].id, input.email, input.phone, token]) {
    assert.ok(!JSON.stringify(history).includes(value));
  }

  async function webhook(changes, valid = true) {
    const value = { messaging_product: 'whatsapp', metadata: { phone_number_id: config.phoneNumberId }, ...changes };
    const body = JSON.stringify({ object: 'whatsapp_business_account',
      entry: [{ id: config.businessAccountId, changes: [{ field: 'messages', value }] }] });
    const signature = createHmac('sha256', valid ? secret : randomUUID()).update(body).digest('hex');
    const res = await fetch(server.base + callback, { method: 'POST', body, headers: {
      'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + signature,
    } });
    assert.equal(res.status, valid ? 200 : 401);
  }
  const statuses = posts.map(({ id, to }) => ({ id, recipient_id: to, status: 'delivered',
    timestamp: String(Math.floor(Date.now() / 1000)) }));
  await webhook({ statuses }, false);
  assert.deepEqual((await call(settings)).delivery, {});
  await webhook({ statuses });
  await webhook({ statuses });
  await webhook({ statuses: statuses.map(row => ({ ...row, status: 'sent' })) });
  const delivered = await call(settings);
  assert.ok(switches.every(key => delivered.delivery[key]?.state === 'delivered'));
  assert.deepEqual(delivered.recent.filter(row => row.state === 'delivered').map(row => row.kind).sort(), [...switches].sort());
  for (const replacement of [{ phoneNumberId: '987654321098765' }, { businessAccountId: '987654321012345' }]) {
    process.env.SAAS_STUDIO_CHANNELS = JSON.stringify({ [studio.id]: { whatsapp: { ...config, ...replacement } } });
    assert.deepEqual((await call(settings)).delivery, {}, 'a different sender cannot inherit delivery evidence');
  }
  process.env.SAAS_STUDIO_CHANNELS = channelMap;
  const optOut = { messages: [{ id: 'wamid.' + randomUUID(), from: input.phone.slice(1), type: 'text', text: { body: 'STOP' } }] };
  await webhook(optOut, false);
  assert.ok(!(await run(() => Lead.findById(lead.id))).whatsappRevokedAt);
  await webhook(optOut);
  assert.ok((await run(() => Lead.findById(lead.id))).whatsappRevokedAt);
  await call('/api/tasks', { ...album, title: 'Second album' }, 201);
  await issueAndFollowUp();
  assert.equal(posts.length, 14, 'STOP blocks future deliveries and follow-ups');

  // An outage must never lock the owner into continuing paid notifications.
  provider.offline = true;
  await call(settings, { ...form, whatsappOwnerPhone: '+12025550109' }, 503, 'PUT');
  const closed = await call(settings, { ...form, enabled: false }, 200, 'PUT');
  const { whatsappOwnerAlert: _legacy, ...oldClient } = closed.form;
  await call(settings, { ...oldClient, enabled: true, whatsappReply: false }, 503, 'PUT');
  assert.equal((await call(settings)).form.enabled, false);
  const off = await call(settings, { ...closed.form, ...Object.fromEntries(switches.map(k => [k, false])) }, 200, 'PUT');
  assert.ok(switches.every(k => !off.form[k]));
  await call(settings, { ...off.form, whatsappQuote: true }, 503, 'PUT');
  assert.equal((await call(settings)).form.whatsappQuote, false);
});
