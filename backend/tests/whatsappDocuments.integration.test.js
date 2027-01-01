const test = require('node:test');
const assert = require('node:assert/strict');
const day = 86400000;

test('WhatsApp document events use actual issue records and verified ledger posts in a single studio', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Requires a disposable local Mongo replica set',
}, async t => {
  const app = await require('../integration/supportFixture.cjs').fixture(t);
  const owner = await app.studio('Fictional wedding studio', 'Meera');
  const other = await app.studio('Other studio', 'Ravi');
  const { Workspace } = require('../saas/models');
  const workspace = await Workspace.findByIdAndUpdate(owner.scope.workspaceId, { $set: { planId: 'scale' } }, { new: true });
  const second = await Workspace.findById(other.scope.workspaceId);
  const { runInWorkspace } = require('../saas/tenantContext');
  const withStudio = (fn, studio = workspace) => runInWorkspace(studio, () => require('../services/studioArchiveGate').withShared(fn));
  const Lead = require('../models/Lead'), Invoice = require('../models/Invoice'), Finance = require('../models/Finance');
  const Quote = require('../models/Quotation');
  const { documentEvents } = require('../services/whatsappDocuments');
  const { tokenHash } = require('../utils/quoteLifecycle');
  const origin = 'https://studio.example.test';
  const since = new Date(Date.now() - 60000);
  const dispatch = require('../services/clientDispatch');
  const channels = require('../services/workspaceChannels');
  const Dispatch = require('../models/ClientDispatch');
  Object.assign(process.env, { FRONTEND_URL: origin,
    SAAS_WHATSAPP_APP_SECRET: 'simulated-app-secret-for-test', SAAS_WHATSAPP_VERIFY_TOKEN: 'simulated-verify-token-for-test',
    SAAS_STUDIO_CHANNELS: JSON.stringify({ [workspace.id]: { whatsapp: {
      invoice: 'new_invoice', payment: 'payment_due', receipt: 'receipt', invoiceReminder: 'invoice_review',
      phoneNumberId: '1234567', businessAccountId: '7654321', language: 'en_US', version: 'v22.0',
      token: 'fake-provider-for-local-tests',
    } } }),
  });
  await withStudio(() => require('../models/EnquiryForm').create({ _id: 'studio', whatsappInvoice: true,
    whatsappInvoiceReminder: true, whatsappReceipt: true, whatsappPayment: true, whatsappSince: {
      whatsappPayment: since, whatsappInvoice: since, whatsappInvoiceReminder: since, whatsappReceipt: since,
    } }));
  const posts = [];
  let beforeSubmit;
  const fakeGraph = async request => {
    if (request.path.endsWith('/phone_numbers')) return { data:[{id:'1234567', status: 'CONNECTED' }] };
    if (request.method === 'POST') {
      posts.push(request.body);
      return { messages: [{ id: 'fictional-message-' + posts.length }] };
    }
    const name = request.query.name;
    if (beforeSubmit) await beforeSubmit();
    return { data: [{ name, language: 'en_US', status: 'APPROVED', category: 'UTILITY',
      components: [{ type: 'BODY', text: name === 'receipt' ? '{{1}} {{2}} {{3}} {{4}}' : '{{1}} {{2}} {{3}}' }] }] };
  };
  // Only replace the HTTP transport. Exercise the real template check, final
  // consent and document read, dispatch claim and provider acknowledgement.
  const submit = channels.submitTemplate;
  t.mock.method(channels, 'submitTemplate', (kind, to, params, _, config, hooks) =>
    submit(kind, to, params, fakeGraph, config, hooks));
  const run = now => withStudio(() => dispatch.runClientUpdates(now));
  const race = async (now = new Date()) => {
    await Promise.all([run(now), run(now)]);
    await run(now);
  };
  const events = (options = {}) => Array.fromAsync(documentEvents({ origin, since, ...options }));
  const scan = options => withStudio(() => events(options));
  const keys = async options => (await scan(options)).map(row => row.kind);
  const check = event => withStudio(() => event.validate());
  async function call(route, body) {
    const response = await fetch(app.base + '/api/' + route, {
      method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + owner.session.token },
      body: body && JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, 200, result.error);
    return result;
  }

  const lead = await withStudio(() => Lead.create({ name: 'Anika Sample', email: 'anika@example.test', phone: '+12025550123',
    whatsappConsentAt: since, whatsappUpdatesAt: since, formEmailKey: dispatch.keyFor('anika@example.test'),
    formPhoneKey: dispatch.keyFor('12025550123') }));
  const quote = await withStudio(() => Quote.create({ clientName: lead.name, email: lead.email, title: 'Wedding',
    lead: lead._id, totalPaise: 15000000, expiryEnabled: false, documentNumber: 'Q-1001', remindersEnabled: true }));
  const patch = (model, _id, values) => withStudio(() => model.updateOne({ _id }, { $set: values }));

  await t.test('new quote, one reminder key and no backfill, no cross-studio or local links', async () => {
    assert.deepEqual(await keys(), []);
    const { token } = await call('studio/quotations/' + quote.id + '/share', {});
    const [issue] = await scan();
    assert.equal(issue.kind, 'quote');
    assert.equal(issue.leadId, lead.id);
    assert.equal(issue.quoteId, quote.id);
    assert.deepEqual(issue.parameters, ['Q-1001', origin + '/quote/' + token]);
    assert.equal(await check(issue), true);
    assert.deepEqual(await withStudio(() => events(), second), []);
    assert.equal(await withStudio(() => issue.validate(), second), false);
    assert.deepEqual(await events(), []);
    assert.deepEqual(await keys({ origin: 'http://localhost' }), []);
    assert.deepEqual(await keys({ since: null }), []);
    assert.deepEqual(await keys({ since: issue.at }), []);
    const now = new Date(+issue.at + 2 * day);
    assert.deepEqual(await keys({ now: new Date(+now - 1) }), []);
    const [follow] = await scan({ now });
    assert.equal(follow.kind, 'quoteReminder');
    assert.equal(+follow.at, +issue.at);
    assert.equal((await scan({ now: new Date(+now + 5000) }))[0].key, follow.key);
    assert.deepEqual(await keys({ now, since: new Date(+issue.at + 1) }), []);
    assert.deepEqual(await keys({ now: new Date(+now + day) }), []);
    await patch(Quote, quote.id, { remindersEnabled: false });
    assert.equal(await check(follow), false);
    assert.deepEqual(await keys({ now }), []);
    await patch(Quote, quote.id, { remindersEnabled: true, linkExpiresAt: now });
    assert.deepEqual(await keys({ now }), []);
    await patch(Quote, quote.id, { linkExpiresAt: null, linkRevokedAt: new Date() });
    assert.deepEqual(await keys(), []);
    const wrongToken = await withStudio(() => require('../saas/publicTokens').createShareToken(), second);
    await patch(Quote, quote.id, { linkRevokedAt: null, shareToken: wrongToken, shareTokenHash: tokenHash(wrongToken) });
    assert.deepEqual(await keys(), []);
    await patch(Quote, quote.id, { shareToken: token });
    assert.deepEqual(await keys(), []);
    await patch(Quote, quote.id, { shareTokenHash: tokenHash(token) });
    await call('studio/quotations/' + quote.id + '/share/regenerate', {});
    assert.deepEqual(await keys(), [], 'rotating an external link is not a new issue');
    await patch(Quote, quote.id, { status: 'Accepted', acceptedAt: new Date() });
    assert.equal(await check(issue), false);
  });

  await patch(Lead, lead.id, { status: 'Converted', quotationStatus: 'Accepted', totalAmount: 150000 });
  const invoice = await withStudio(() => Invoice.create({ clientName: lead.name, clientEmail: lead.email, clientPhone: lead.phone,
    leadId: lead._id, total: 150000, paymentReminders: true, documentNumber: 'INV-1001', invoiceDate: new Date(),
    paymentScheduleEnabled: true, paymentSchedule: [{ label: 'Requested advance', amountPaise: 4500000,
      dueDate: new Date(Date.now() + 40 * day) }, { label: 'Balance', amountPaise: 10500000, dueDate: new Date(Date.now() + 60 * day) }] }));
  await t.test('share and pending reminder require an issued, unchanged invoice, no duplicate due-day reminder', async () => {
    assert.deepEqual(await keys(), []);
    await patch(Invoice, invoice.id, { documentStatus: 'Sent' });
    assert.deepEqual(await keys(), [], 'an internal approval has no client link');
    const { url } = await call('invoices/' + invoice.id + '/share', {});
    const [issue] = await scan();
    assert.equal(issue.kind, 'invoice');
    assert.deepEqual(issue.parameters, ['INV-1001', origin + new URL(url).pathname]);
    assert.equal(await check(issue), true);
    await race();
    assert.equal(posts.length, 1);
    assert.equal(posts[0].to, '12025550123');
    assert.equal(posts[0].template.name, 'new_invoice');
    assert.deepEqual(posts[0].template.components[0].parameters.slice(1).map(p => p.text), issue.parameters);
    assert.deepEqual(await keys({ since: issue.at }), []);
    const now = new Date(+issue.at + 2 * day);
    assert.deepEqual(await keys({ now }), ['invoiceReminder']);
    const when = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' }).format(now);
    await patch(Invoice, invoice.id, { 'paymentSchedule.0.dueDate': new Date(when) });
    assert.deepEqual(await keys({ now }), []);
    await patch(Invoice, invoice.id, { 'paymentSchedule.0.dueDate': invoice.paymentSchedule[0].dueDate, paymentReminders: false });
    assert.deepEqual(await keys({ now }), []);
    await patch(Invoice, invoice.id, { paymentReminders: true, editVersion: 1 });
    assert.deepEqual(await keys(), []);
    assert.equal(await check(issue), false);
    await patch(Invoice, invoice.id, { editVersion: 0, 'clientLinkOptions.showPayments': false });
    assert.deepEqual(await keys(), []);
    await patch(Invoice, invoice.id, { 'clientLinkOptions.showPayments': true, status: 'Cancelled' });
    assert.deepEqual(await keys(), []);
    await patch(Invoice, invoice.id, { status: 'Pending' });
    await patch(Lead, lead.id, { totalAmount: 100000 });
    assert.deepEqual(await keys(), []);
    await patch(Lead, lead.id, { totalAmount: 150000 });
    const conflicting = await withStudio(() => Invoice.create({ clientName: lead.name,
      leadId: lead._id, total: 150000, documentStatus: 'Sent', invoiceDate: new Date() }));
    assert.deepEqual(await keys(), [], 'multiple matching invoices need reconciliation');
    await patch(Invoice, conflicting.id, { status: 'Cancelled' });
    assert.deepEqual(await keys(), ['invoice']);
    beforeSubmit = () => Lead.updateOne({ _id: lead.id }, { $set: { whatsappRevokedAt: new Date() } });
    await race(now);
    assert.equal(posts.length, 1, 'revocation during template lookup must prevent submission');
    assert.equal((await withStudio(() => Dispatch.findOne({ kind: 'whatsappInvoiceReminder' }))).state, 'skipped');
    beforeSubmit = null;
    await patch(Lead, lead.id, { whatsappRevokedAt: null });
  });

  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' }).format(new Date());
  await t.test('scheduled instalments use the due amount once, independent of provider acceptance', async () => {
    const delivery = require('../services/invoiceDelivery');
    const runDue = () => withStudio(() => delivery.runInvoiceDeliveryJobs());
    await patch(Invoice, invoice.id, { 'paymentSchedule.0.dueDate': new Date(today), reminderOffsets: [0] });
    const before = posts.length;
    await Promise.all([runDue(), runDue()]);
    await runDue();
    assert.equal(posts.length, before + 1);
    const payment = posts[before];
    assert.equal(payment.template.name, 'payment_due');
    assert.equal(payment.to, '12025550123');
    assert.deepEqual(payment.template.components[0].parameters.slice(1).map(p => p.text), ['INR 45000.00', today]);
    const saved = await withStudio(() => Invoice.findById(invoice.id));
    assert.equal(saved.advancePaid || 0, 0);
    assert.equal(saved.status, 'Pending');
    await patch(Invoice, invoice.id, { 'paymentSchedule.0.dueDate': invoice.paymentSchedule[0].dueDate });
  });

  const post = async (paidPaise, values = {}) => {
    const summary = await call('studio/finance');
    return call('studio/booking-payments/' + lead.id + '/reconcile', {
      invoiceId: invoice.id, version: summary.matches[0].version, paidPaise,
      verified: true, ledger: 'post', newReceipt: true, date: today, ...values,
    });
  };

  await t.test('receipts report only new, verified incoming transfers, including partial paise and final settlement', async () => {
    await post(4500000);
    const [receipt] = await scan();
    assert.deepEqual(await keys(), ['receipt']);
    assert.equal(receipt.parameters[1], 'INR 45000.00');
    assert.equal(await check(receipt), true);
    await race();
    assert.deepEqual(posts.map(p => p.template.name), ['new_invoice', 'payment_due', 'receipt']);
    assert.deepEqual(posts.at(-1).template.components[0].parameters.slice(1).map(p => p.text), receipt.parameters);
    const log = await withStudio(() => Dispatch.find({ state: 'submitted' }).lean());
    assert.deepEqual(log.map(row => row.kind).sort(), ['whatsappInvoice', 'whatsappPayment', 'whatsappReceipt']);
    for (const value of [lead.email, '12025550123', origin, 'fictional-message']) assert.ok(!JSON.stringify(log).includes(value));
    assert.deepEqual(await keys({ since: receipt.at }), []);
    assert.deepEqual(await keys({ now: new Date(+receipt.at + 2 * day) }), []);
    await post(4500050, { date: '2000-01-01' });
    assert.deepEqual(await keys(), [], 'a backdated ledger entry should not notify the client');
    const existing = await withStudio(() => Finance.create({ type: 'income', amount: 50, status: 'Received' }));
    await post(4505050, { ledger: 'link', entryId: existing.id, entryUpdatedAt: existing.updatedAt });
    assert.deepEqual(await keys(), [], 'linking an existing ledger entry is not a new payment');
    assert.equal(await check(receipt), false);
    await patch(Lead, lead.id, { depositAmount: 46000 });
    await post(4600000);
    assert.deepEqual(await keys(), [], 'balance correction is not a new payment');
    await post(4600029);
    await post(15000000);
    const rows = await scan();
    assert.deepEqual(rows.map(item => item.parameters[1]), ['INR 0.29', 'INR 103999.71']);
    assert.equal(new Set(rows.map(item => item.key)).size, 2);
    assert.equal(await check(rows[1]), true);
    await race();
    assert.deepEqual(posts.map(p => p.template.name), ['new_invoice', 'payment_due', 'receipt', 'receipt', 'receipt']);
    assert.deepEqual(posts.slice(-2).map(body => body.template.components[0].parameters[2].text).sort(),
      ['INR 0.29', 'INR 103999.71']);
    await patch(Lead, lead.id, { paymentStatus: 'Deposit Paid', depositAmount: 149999 });
    assert.equal(await check(rows[1]), false);
    assert.deepEqual(await keys(), []);
    await patch(Lead, lead.id, { paymentStatus: 'Paid', depositAmount: 150000 });
    await patch(Invoice, invoice.id, { 'testCheckout.receipts': [{ receivedAt: new Date(), amountPaise: 5 }] });
    assert.deepEqual(await keys(), []);
    await patch(Invoice, invoice.id, { 'testCheckout.receipts': [], linkRevokedAt: new Date() });
    assert.deepEqual(await keys(), []);
  });
});
