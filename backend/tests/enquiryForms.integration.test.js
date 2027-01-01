const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const express = require('express');
const { once } = require('node:events');
const mongoose = require('mongoose');

test('Public enquiry through owner settings, queue, reminders, consent and tenant isolation', {
  skip: !process.env.STUDIO_AUDIT_MONGO_PORT && 'Needs a disposable local replica set',
}, async t => {
  const port = Number(process.env.STUDIO_AUDIT_MONGO_PORT);
  assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
  Object.assign(process.env, { SAAS_ENABLED: 'true', NODE_ENV: 'test', JWT_SECRET: randomUUID() + randomUUID(),
    SAAS_WHATSAPP_APP_SECRET: randomUUID(), SAAS_WHATSAPP_VERIFY_TOKEN: randomUUID(),
    FRONTEND_URL: 'https://studio.example.test', VAULT_SECRET: randomUUID() + randomUUID() });
  const mail = [], templates = [];
  t.mock.method(require('nodemailer'), 'createTransport', options => ({
    async sendMail(message) {
      assert.equal(options.host, 'smtp.example.test');
      mail.push(message); return { accepted: [message.to] };
    }, close() {},
  }));
  require('../saas/tenantModels').installTenantModels();
  const gate = require('../services/studioArchiveGate');
  gate.installWriteFence(mongoose);
  const { provisionWorkspace, issueSession } = require('../saas/service');
  const models = require('../saas/models');
  const { runInWorkspace } = require('../saas/tenantContext');
  const intake = require('../routes/enquiryForms');
  const client = require('../services/clientDispatch');
  const channels = require('../services/workspaceChannels');
  const Lead = require('../models/Lead'), Invoice = require('../models/Invoice');
  const jobs = require('../services/invoiceDelivery');
  t.mock.method(channels, 'inspectTemplates', async () => ({ whatsappReply: 'approved', whatsappPayment: 'approved' }));
  t.mock.method(channels, 'submitTemplate', async (...args) => { templates.push(args); });
  const app = express();
  app.use(express.json());
  app.use('/api', require('../saas/access').createWorkspaceMiddleware(), require('../saas/publicTokens').createPublicWorkspaceMiddleware(), gate.middleware());
  app.use('/api/studio/settings/enquiry-form', intake.manage);
  app.post('/api/leads/:id/stop-whatsapp', require('../middleware/auth'), require('../middleware/requireAdmin'), intake.stopWhatsApp);
  app.use('/api/enquiry-forms', intake.publicForm);
  app.use('/api/quotes', require('../routes/publicQuoteRoutes'));
  const registry = 'intake_' + randomUUID().replaceAll('-', '');
  await mongoose.connect('mongodb://127.0.0.1:' + port + '/' + registry, { directConnection: true, serverSelectionTimeoutMS: 4000 });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await mongoose.disconnect();
  });
  await Promise.all(Object.values(models).map(m => m.init()));
  const account = await models.Account.create({ firstName: 'Mira', email: 'owner@example.test', passwordHash: 'fixture' });
  async function studio(name) {
    const { workspace, membership } = await provisionWorkspace(account, name);
    const ws = await models.Workspace.findByIdAndUpdate(workspace._id,
      { $set: { planId: 'scale' }, $unset: { setupStep: 1 } }, { returnDocument: 'after' });
    const { token } = await issueSession(account, ws, membership, { headers: {} });
    return { ws, token };
  }
  const { ws, token } = await studio('Luma Studio');
  const other = await studio('Second Studio');
  process.env.SAAS_STUDIO_CHANNELS = JSON.stringify({ [ws._id]: {
    smtp: { host: 'smtp.example.test', user: 'fixture', pass: 'mock-password', from: 'desk@example.test' },
    whatsapp: { token: 'fake-access-token-for-mocked-provider', language: 'en_US', version: 'v22.0',
      phoneNumberId: '1234567', businessAccountId: '999999', payment: 'due', acknowledgment: 'thanks' },
  } });
  const inStudio = job => runInWorkspace(ws, () => gate.withShared(job, { integrations: true }));
  const path = '/api/studio/settings/enquiry-form';
  async function request(url, key, body, expected = 200) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + url, {
      method: body ? (url === path ? 'PUT' : 'POST') : 'GET', body: body && JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(key && { 'x-auth-token': key }) },
    });
    const data = await response.json();
    assert.equal(response.status, expected, JSON.stringify(data));
    assert.ok(!JSON.stringify(data).includes('mock-password'));
    return data;
  }
  assert.equal((await request(path, other.token)).channels.emailReply, false);
  const state = await request(path, token);
  assert.equal(state.form.enabled, false);
  const prefs = { ...state.form, enabled: true, emailReply: true, ownerAlert: true, whatsappReply: true, whatsappPayment: true };
  const { form } = await request(path, token, prefs);
  await request(path, token, prefs, 409);
  const link = '/api/enquiry-forms/' + form.path.split('/').pop();
  assert.equal((await request(link, other.token)).studio, 'Luma Studio');
  await request(link.replace(String(ws._id), String(other.ws._id)), token, null, 404);
  const input = { name: 'Anika', email: 'couple@example.test', phone: '+1 202 555 0102', whatsapp: true, contactConsent: true,
    requestId: 'a'.repeat(32), eventType: 'Wedding', eventDate: '2090-06-18', source: 'Instagram', status: 'Converted', totalAmount: 123 };
  await request(link, null, { ...input, eventDate: '2090-02-30' }, 400);
  await request(link, null, { ...input, contactConsent: false }, 400);
  const posts = await Promise.all([request(link, null, input, 202), request(link, null, input, 202)]);
  await request(link, null, { ...input, eventType: 'Edited' }, 409);
  await request(link, null, { ...input, whatsapp: false }, 409);
  assert.deepEqual(posts, [{ received: true }, { received: true }]);
  const lead = await inStudio(async () => {
    assert.equal(await Lead.countDocuments(), 1);
    const record = await Lead.findOne();
    assert.equal(record.source, 'Instagram');
    assert.equal(record.status, 'New'); assert.equal(record.totalAmount, 0);
    assert.ok(record.followUpDate);
    return record;
  });
  assert.equal(await runInWorkspace(other.ws, () => Lead.countDocuments()), 0);
  await Promise.all([inStudio(client.runReplies), inStudio(client.runReplies)]);
  assert.deepEqual(mail.map(item => item.to).sort(), ['couple@example.test', 'owner@example.test']);
  assert.equal(templates.length, 1);
  assert.equal(templates[0][1], '12025550102');
  assert.equal((await request(path, token)).recent.filter(row => row.state === 'submitted').length, 3);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const quoteToken = await inStudio(async () => {
    const shareToken = require('../saas/publicTokens').createShareToken();
    const items = ['Photo', 'Film', 'Album'].map((title, index) => ({ title, quantity: 1, unitPricePaise: [7000000, 6000000, 2000000][index] }));
    await require('../models/Quotation').create({ shareToken, shareTokenHash: require('../utils/quoteLifecycle').tokenHash(shareToken),
      status: 'Sent', revision: 1, expiryEnabled: false, autoCreateInvoice: true, lead: lead._id,
      title: 'Wedding', clientName: lead.name, email: lead.email, items, totalPaise: 15000000, subtotalPaise: 15000000,
      discountValue: 0, taxRateBps: 0, taxPaise: 0 });
    return shareToken;
  });
  const accept = () => request('/api/quotes/' + quoteToken + '/accept', null, { acceptedBy: 'Anika', revision: 1, consent: true });
  await accept();
  await accept();
  await inStudio(async () => {
    const invoice = await Invoice.findOne({ leadId: lead._id });
    assert.equal(await Invoice.countDocuments(), 1);
    assert.equal(invoice.clientPhone, lead.phone);
    assert.equal(invoice.total, 150000);
    assert.equal(invoice.documentStatus, 'Draft');
    assert.equal(invoice.advancePaid || 0, 0);
    assert.equal(await client.invoicePhone({ _id: invoice.sourceQuotation, lead: lead._id, email: 'other@example.test' }), '');
    await Lead.updateOne({ _id: lead._id }, { $set: { paymentStatus: 'Deposit Paid', depositAmount: 45000 } });
    await Invoice.updateOne({ _id: invoice._id }, { $set: { documentStatus: 'Sent', dueDate: new Date(today),
      paymentScheduleEnabled: true, paymentSchedule: [{ amountPaise: 4500000, dueDate: today }, { amountPaise: 10500000, dueDate: today }],
      paymentReminders: true, reminderOffsets: [0] } });
    await jobs.runInvoiceDeliveryJobs();
    assert.equal(mail.length, 2, 'an unreconciled receipt must block reminders');
    await Invoice.updateOne({ _id: invoice._id }, { $set: { advancePaid: 45000 } });
    await jobs.runInvoiceDeliveryJobs();
    await jobs.runInvoiceDeliveryJobs();
    assert.equal(templates.length, 2);
    assert.equal(templates[1][2][1], 'INR 105000.00');
    assert.equal(mail.length, 3);
    assert.match(mail[2].text, /105000\.00/);
  });
  await request('/api/leads/' + lead._id + '/stop-whatsapp', token, {});
  await inStudio(async () => {
    const record = await Lead.findById(lead._id).select('+formPhoneKey');
    assert.equal(client.optedInNumber(record, record.phone), '');
  });
  const rotated = await request(path, token, { ...form, rotate: true });
  await request(link, null, null, 404);
  const next = '/api/enquiry-forms/' + rotated.form.path.split('/').pop();
  await request(next, null, { ...input, requestId: 'b'.repeat(32), whatsapp: false }, 202);
  await inStudio(client.runReplies);
  assert.equal(templates.length, 2);
  await request(path, token, { ...rotated.form, enabled: false });
  await request(next, null, input, 404);
});
