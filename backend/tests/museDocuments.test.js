'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const nodemailer = require('nodemailer');
const { catalog } = require('../services/muse/catalog');
const { allowed, createBridge } = require('../services/muse/bridge');
const { runInWorkspace, currentWorkspace, workspaceDatabase } = require('../saas/tenantContext');
const mailer = require('../services/studioMailer');
const Quotation = require('../models/Quotation');
const QuoteDelivery = require('../models/QuoteDelivery');
const Invoice = require('../models/Invoice');
const User = require('../models/User');
const StudioConfig = require('../models/StudioConfig');
const validate = require('../utils/studioRecords');
const invoiceValues = require('../utils/invoiceValues');
const { quoteDefaults, invoiceWithDefaults } = require('../utils/documentDefaults');

const tools = catalog(require('../services/muse/documents'));
const bridge = createBridge();
const id = 'a'.repeat(24), ownerId = 'b'.repeat(24), key = 'c'.repeat(32);
const workspace = _id => ({ _id, databaseName: workspaceDatabase(_id), planId: 'studio', state: 'active', subscriptionStatus: 'active' });
const tenant = workspace('d'.repeat(24));
const inStudio = work => runInWorkspace(tenant, work);
const draft = {
  clientName: 'Rai Sen', clientEmail: 'rai@example.test', title: 'Portraits', terms: 'Due on receipt',
  items: [{ title: 'Studio session', quantity: 2, unitPricePaise: 12345 }],
};
const requestId = 'request-test-1';
const route = (name, input) => {
  const tool = tools.get(name);
  const args = tool.access === 'read' ? input : { ...input, requestId };
  assert.ok(tool.valid(args), JSON.stringify(tool.valid.errors));
  const target = tool.route(args, key);
  assert.ok(allowed(tool, target), name);
  return target;
};

test('document schemas and mappings reject non-native targets, recipient overrides, links and financial state changes', () => {
  for (const kind of ['quote', 'invoice']) {
    for (const extra of [{ to: draft.clientEmail }, { sendCopy: true }, { scheduledAt: '2099-01-01' },
      { message: 'custom' }, { subject: 'custom' }, { approval: {} }, { id: '../settings' }]) {
      assert.equal(tools.get('send_' + kind).valid({ id, requestId, ...extra }), false);
    }
    assert.throws(() => tools.get('send_' + kind).route({ id: '../settings' }, key), { status: 400 });
    const create = tools.get('create_' + kind + '_draft');
    for (const extra of [{ issuer: {} }, { status: 'Paid' }, { documentStatus: 'Sent' }, { advancePaid: 1 },
      { discount: 1 }, { design: {} }, { items: [{ ...draft.items[0], url: 'https://example.test' }] }]) {
      assert.equal(create.valid({ ...draft, requestId, ...extra }), false);
    }
    for (const extra of [{ clientEmail: 'one@example.test,two@example.test' }, { clientName: 'A\r\nCc: bad' },
      { terms: 'See https://example.test' }, { items: [{ ...draft.items[0], title: '/invoice/private' }] }])
      assert.throws(() => create.route({ ...draft, ...extra }, key), { status: 400 });
    assert.throws(() => route('update_' + kind + '_draft', { id, [kind === 'quote' ? 'revision' : 'editVersion']: 1 }), { status: 400 });
    route('get_' + kind, { id });
  }
  assert.deepEqual(route('send_quote', { id }).body, { idempotencyKey: key });
  assert.deepEqual(route('send_invoice', { id }).body, { requestId: key });
});

test('native draft totals, defaults and mappings preserve paise without enabling automatic delivery', () => {
  const studio = { automation: { autoCreateInvoice: true, invoiceRemindersEnabled: true, quoteRemindersEnabled: true } };
  const input = { ...draft, leadId: ownerId, contactId: '1'.repeat(24), projectId: '2'.repeat(24), taxRateBps: 1800 };
  const quote = validate.quotation({ ...quoteDefaults(studio), ...route('create_quote_draft', input).body });
  assert.equal(quote.status, 'Draft');
  assert.equal(quote.email, draft.clientEmail);
  assert.equal(quote.lead, ownerId);
  assert.equal(quote.totalPaise, 29134);
  assert.equal(quote.remindersEnabled || quote.autoCreateInvoice || quote.autoCreateDeliveryTasks, false);
  const body = route('create_invoice_draft', input).body;
  assert.equal(body.creationKey, key);
  const invoice = invoiceWithDefaults(body, studio, invoiceValues);
  assert.equal(invoice.total, 291.34);
  assert.equal(invoice.status, 'Pending');
  assert.equal(invoice.documentStatus, 'Draft');
  assert.equal(invoice.paymentReminders, false);
  assert.equal(invoice.leadId, ownerId);
  for (const record of [quote, invoice]) {
    assert.equal(record.contactId, input.contactId);
    assert.equal(record.studioProjectId, input.projectId);
  }
});

test('lists apply filters and document projections omit secrets, populated references, bank details and share links', () => {
  const hidden = { shareToken: 'private', issuer: { bankDetails: 'private' }, url: 'https://private.test', deliveryRequests: [{ key: 'private' }] };
  const doc = { ...draft, ...hidden, _id: id, status: 'Draft', lead: { _id: ownerId, ...hidden },
    terms: 'Pay at /invoice/private', items: [{ ...draft.items[0], ...hidden }], deliveries: [{ state: 'sent', error: 'private' }] };
  const args = { search: 'rai', leadId: ownerId, status: 'Draft', limit: 1 };
  route('list_quotes', args);
  const quotes = tools.get('list_quotes').project([{ ...doc, status: 'Sent' }, doc, doc], args);
  assert.equal(quotes.matched, 2);
  assert.equal(quotes.nextOffset, 1);
  assert.equal(quotes.items[0].leadId, ownerId);
  assert.deepEqual(route('list_invoices', { search: 'rai', filter: 'overdue' }).query, { q: 'rai', filter: 'overdue' });
  const invoices = tools.get('list_invoices').project({ rows: [{ invoice: doc, balance: 50, nextDue: hidden }], ...hidden });
  assert.equal(invoices.items[0].balance, 50);
  assert.doesNotMatch(JSON.stringify([quotes, invoices, tools.get('get_invoice').project(doc), tools.get('get_quote').project(doc)]), /private|shareToken|issuer|bankDetails/);
  assert.deepEqual(tools.get('send_invoice').project({ ...hidden, message: 'Invoice email sent' }), { status: 'sent' });
  assert.deepEqual(tools.get('send_invoice').project({ ...hidden, message: 'uncertain' }), { status: 'unknown' });
  assert.deepEqual(tools.get('send_quote').project({ delivery: { ...hidden, status: 'processing' } }), { status: 'processing' });
});

function configure(t) {
  const env = {
    SAAS_DOCUMENT_SMTP_WORKSPACE_ID: tenant._id, SAAS_DOCUMENT_SMTP_HOST: 'smtp.example.test',
    SAAS_DOCUMENT_SMTP_FROM: 'studio@example.test', SAAS_DOCUMENT_SMTP_USER: 'studio-user',
    SAAS_DOCUMENT_SMTP_PORT: '587', SAAS_DOCUMENT_SMTP_PASS: 'test-only', FRONTEND_URL: 'https://client.example.test',
    SMTP_HOST: 'personal.example.test', SMTP_USER: 'personal@example.test', SMTP_PASS: 'personal',
  };
  for (const [name, value] of Object.entries(env)) {
    const previous = process.env[name];
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
    process.env[name] = value;
  }
}

test('opt-in commercial SMTP is confined to the configured workspace and approved sends', async t => {
  configure(t);
  assert.equal(mailer.mailerReady({ muse: true }), false);
  await runInWorkspace(workspace('e'.repeat(24)), async () => {
    assert.equal(mailer.mailerReady({ muse: true }), false);
    assert.equal(mailer.senderAddress({ muse: true }), '');
  });
  await inStudio(async () => {
    assert.equal(mailer.mailerReady(), false);
    assert.equal(mailer.senderAddress(), '');
    assert.equal(mailer.mailerReady({ muse: true }), true);
    assert.equal(mailer.senderAddress({ muse: true }), 'studio@example.test');
    delete process.env.SAAS_DOCUMENT_SMTP_PASS;
    assert.equal(mailer.mailerReady({ muse: true }), false);
  });
});

function fixture(t) {
  configure(t);
  const quote = new Quotation({
    _id: id, ...validate.quotation(route('create_quote_draft', { ...draft, validUntil: '2099-12-31' }).body),
    issueDate: new Date(), documentNumber: 'Q-1', updatedAt: new Date(),
  });
  const invoice = new Invoice({
    _id: id, ...invoiceWithDefaults(route('create_invoice_draft', draft).body, {}, invoiceValues),
    documentNumber: 'I-1', updatedAt: new Date(),
  });
  const studio = new StudioConfig({ studioName: 'Demo', bankDetails: 'private', communication: {
    senderName: 'Studio', invoiceSubject: 'Your invoice', quoteSubject: 'Your quote', replyTo: 'reply@example.test',
  } });
  const state = { quote, invoice, studio, messages: [], pending: false };
  t.mock.method(nodemailer, 'createTransport', config => ({
    async sendMail(mail) {
      state.messages.push({ config, mail });
      if (state.timeout) throw new Error('Synthetic timeout');
      return { accepted: [mail.to], messageId: 'fixture-mail' };
    },
    close() {},
  }));
  t.mock.method(require('../services/studioArchiveGate'), 'withShared', work => work());
  t.mock.method(require('../services/enquiryPipeline'), 'syncQuote', async () => {});
  t.mock.method(require('../services/studioSecurity'), 'securityConfig', async () => ({ permissions: { invoiceIssue: 'owner_only' } }));
  t.mock.method(User, 'findById', _id => ({ select: async () => ({ _id, role: 'admin', studioOwner: true }) }));
  t.mock.method(StudioConfig, 'findOne', async () => studio);
  for (const [model, record] of [[Quotation, quote], [Invoice, invoice]]) {
    t.mock.method(model, 'findById', recordId => {
      assert.equal(currentWorkspace()._id, tenant._id);
      assert.equal(String(recordId), id);
      const promise = Promise.resolve(record);
      promise.select = () => promise;
      return promise;
    });
    t.mock.method(model, 'findOneAndUpdate', async (query, update) => {
      state.filter = query;
      if (state.race) return null;
      record.set(update.$set);
      if (update.$push?.timeline) record.timeline.push(update.$push.timeline);
      if (update.$inc) for (const field of Object.keys(update.$inc)) record[field] += update.$inc[field];
      return record;
    });
  }
  t.mock.method(QuoteDelivery, 'exists', async () => state.pending);
  t.mock.method(QuoteDelivery, 'create', async value => (state.job = new QuoteDelivery(value)));
  t.mock.method(QuoteDelivery, 'findByIdAndUpdate', async (_id, update) => state.job.set(update.$set));
  t.mock.method(Quotation, 'findByIdAndUpdate', async () => {});
  t.mock.method(Invoice, 'updateOne', async (filter, update) => {
    if (update.$set?.shareToken) {
      state.filter = filter;
      if (state.race) return { matchedCount: 0 };
      invoice.set(update.$set);
    }
    if (update.$push?.deliveryRequests) {
      invoice.deliveryRequests.push(update.$push.deliveryRequests);
      if (state.changeRecipient) invoice.clientEmail = 'different@example.test';
    }
    if (update.$set?.documentStatus) invoice.documentStatus = update.$set.documentStatus;
    return { matchedCount: 1, modifiedCount: 1 };
  });
  return state;
}

const review = kind => inStudio(() => tools.get('send_' + kind).review({ id }));
function execute(name, input, approval) {
  const session = { account: {}, workspace: tenant, membership: { role: 'owner', localUserId: ownerId } };
  return bridge({ session, grant: { sessionVersion: 0 }, tool: tools.get(name), target: route(name, input), approval },
    dispatch => dispatch());
}

test('approval hash covers the recipient, issuer, all lines, terms, and the studio message', async t => {
  const { quote, invoice, studio } = fixture(t);
  for (const [kind, doc] of [['quote', quote], ['invoice', invoice]]) {
    doc.terms = 'Long payment terms '.repeat(50) + 'Final condition.';
    const before = await review(kind);
    assert.equal(before.recipient, draft.clientEmail);
    assert.equal(before.amount, 246.9);
    assert.equal(before.currency, 'INR');
    assert.ok(before.terms.endsWith(doc.terms));
    assert.doesNotMatch(JSON.stringify(before), /private|shareToken|https:/);
    for (const [object, field, value] of [[doc, 'terms', 'Updated'], [doc.items[0], 'description', 'Change'],
      [doc, kind === 'quote' ? 'email' : 'clientEmail', 'different@example.test'],
      [studio, 'bankDetails', 'Other'], [studio.communication, kind + 'Subject', 'Different']]) {
      const original = object[field];
      object[field] = value;
      assert.notEqual((await review(kind)).revision, before.revision);
      object[field] = original;
    }
    assert.equal((await review(kind)).revision, before.revision);
  }
});

test('linked quote recipients must match the saved lead or a client on the linked project', async t => {
  const { quote } = fixture(t);
  quote.lead = ownerId;
  const lead = { email: 'different@example.test' };
  t.mock.method(require('../models/Lead'), 'findById', () => ({ select: async () => lead }));
  await assert.rejects(review('quote'), { status: 409 });
  lead.email = draft.clientEmail;
  assert.equal((await review('quote')).recipient, draft.clientEmail);
  quote.studioProjectId = 'e'.repeat(24);
  quote.contactId = 'f'.repeat(24);
  t.mock.method(require('../models/StudioProject'), 'findById', () => ({
    select: async () => ({ contactId: quote.contactId, additionalClients: [] }),
  }));
  let client = 'different@example.test';
  t.mock.method(require('../models/StudioContact'), 'exists', async filter => filter.email === client);
  await assert.rejects(review('quote'), { status: 409 });
  client = draft.clientEmail;
  assert.equal((await review('quote')).recipient, draft.clientEmail);
});

test('issued, scheduled, expired, pending, multi-recipient and altered documents cannot be mailed', async t => {
  const state = fixture(t);
  const approval = await review('quote');
  state.quote.items[0].description = 'New amount due';
  assert.equal((await execute('send_quote', { id }, approval)).status, 409);
  assert.equal(state.job, undefined);
  state.pending = true;
  await assert.rejects(review('quote'), { status: 409 });
  state.pending = false;
  state.quote.email = 'a@example.test,b@example.test';
  await assert.rejects(review('quote'), { status: 400 });
  state.quote.email = draft.clientEmail;
  state.quote.validUntil = new Date('2020-01-01');
  await assert.rejects(review('quote'), { status: 409 });
  state.invoice.scheduledDelivery = { state: 'scheduled' };
  await assert.rejects(review('invoice'), { status: 409 });
  state.invoice.documentStatus = 'Sent';
  state.invoice.scheduledDelivery = undefined;
  await assert.rejects(review('invoice'), { status: 409 });
  assert.equal(state.messages.length, 0);
});

test('partial edits use native validators, scoped versions and an atomic draft-only filter', async t => {
  const state = fixture(t);
  const pipeline = require('../services/enquiryPipeline');
  const studioProjectId = '1'.repeat(24), contactId = '2'.repeat(24);
  state.quote.set({ lead: ownerId, studioProjectId, contactId });
  for (const model of ['Lead', 'StudioContact', 'StudioProject'])
    t.mock.method(require('../models/' + model), 'exists', async () => true);
  t.mock.method(pipeline, 'ensureProject', async () => ({ _id: ownerId }));
  for (const kind of ['quote', 'invoice']) {
    const doc = state[kind], version = kind === 'quote' ? 'revision' : 'editVersion';
    const update = () => execute('update_' + kind + '_draft', { id, [version]: doc[version], title: 'Revised' });
    const current = doc[version];
    const result = await update();
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.equal(doc[version], current + 1);
    assert.equal(doc.title, 'Revised');
    assert.equal(doc.items[0].unitPricePaise, 12345);
    assert.equal(doc.email || doc.clientEmail, draft.clientEmail);
    if (kind === 'quote') {
      assert.equal(String(doc.lead), ownerId);
      assert.equal(String(doc.studioProjectId), studioProjectId);
      assert.equal(String(doc.contactId), contactId);
    }
    assert.equal(state.filter[kind === 'quote' ? 'status' : 'documentStatus'], 'Draft');
    assert.deepEqual(state.filter.updatedAt, doc.updatedAt);
    state.race = true;
    assert.equal((await update()).status, 409);
    state.race = false;
    doc.sharedAt = new Date();
    assert.equal((await update()).status, 409);
  }
});

for (const kind of ['quote', 'invoice']) {
  test('approved ' + kind + ' uses the native route and only the dedicated SMTP transport once', async t => {
    const state = fixture(t);
    const approval = await review(kind);
    const response = await execute('send_' + kind, { id }, { revision: approval.revision });
    assert.equal(response.status, 200, JSON.stringify(response.data));
    assert.deepEqual(tools.get('send_' + kind).project(response.data), { status: 'sent' });
    assert.equal(state.messages.length, 1);
    const { config, mail } = state.messages[0];
    assert.equal(config.host, 'smtp.example.test');
    assert.equal(config.requireTLS, true);
    assert.equal(mail.from.address, approval.sender);
    assert.equal(mail.subject, approval.subject);
    assert.ok(mail.text.startsWith(approval.message + (kind === 'quote' ? '\nhttps://' : '\n\nView invoice: https://')));
    assert.equal(mail.to, approval.recipient);
    assert.equal(mail.cc, undefined);
    assert.equal(mail.bcc, undefined);
    assert.ok(mail.text.includes('https://client.example.test/' + kind + '/' + tenant._id + '.'));
    assert.equal((await execute('send_' + kind, { id }, approval)).status, 409);
    assert.equal(state.messages.length, 1);
  });
}
test('a recipient changed after claim cannot reach SMTP', async t => {
  const state = fixture(t);
  state.changeRecipient = true;
  const result = await execute('send_invoice', { id }, await review('invoice'));
  assert.equal(result.status, 503);
  assert.equal(state.messages.length, 0);
});
test('an interrupted submission stays unknown and cannot be retried as a draft', async t => {
  const state = fixture(t);
  state.timeout = true;
  const approval = await review('quote');
  const result = await execute('send_quote', { id }, approval);
  assert.equal(result.status, 503);
  assert.deepEqual(tools.get('send_quote').project(result.data), { status: 'unknown' });
  await assert.rejects(review('quote'), { status: 409 });
  assert.equal(state.messages.length, 1);
});
