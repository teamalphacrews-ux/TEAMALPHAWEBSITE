const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const express = require('express');
const {
  Types: { ObjectId },
} = require('mongoose');
require('../saas/tenantModels').installTenantModels();
const { createRanker } = require('../saas/supportAssistant');
const { decide } = require('../saas/supportDecision');
const { redact, SupportIssue, DAY } = require('../saas/supportCore');
const { memberPath } = require('../saas/supportAccess');

test('the provider sees minimal redacted guidance and can select only a supplied entry', async () => {
  const env = { STUDIO_SUPPORT_AI_KEY: 'fake-test-key', STUDIO_SUPPORT_AI_MODEL: 'fixture' };
  const entries = [
    { title: 'Quotes', answer: 'Open Quotations', private: 'never-publish' },
    { title: 'Tasks', answer: 'Check tasks' },
  ];
  const fake = (text) =>
    Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text }] }] });
  const question =
    'Tasks https://example.test/q/private someone@example.test\nOTP: 472183\n4111 1111 1111 1111\npassword hunter!22\npay_54890\nPIN 3720\nBearer aaa.bbb.ccc';
  let payload;
  const rank = createRanker({
    env,
    transport: async (url, params) => {
      assert.equal(url, 'https://api.openai.com/v1/responses');
      assert.equal(params.redirect, 'error');
      payload = JSON.parse(params.body);
      return fake('2');
    },
  });
  assert.deepEqual(await rank(question, entries), { source: 'ai', entry: entries[1] });
  assert.equal(payload.store, false);
  assert.equal(payload.tools, undefined);
  assert.doesNotMatch(payload.input, /example|472183|4111|hunter|54890|3720|aaa|never-publish/);
  assert.match(payload.instructions, /Only the user can submit/);
  for (const transport of [
    async () => Response.json({}, { status: 503 }),
    async () => {
      throw Error('network timeout');
    },
    async () => fake('submit ticket'),
    async () => fake('3'),
    async () => fake('1\nhttps://example.test'),
  ]) {
    const ranker = createRanker({ env, transport });
    const result = await decide({}, { turns: [] }, 'How do I share a quote?', {
      ranker,
      search: async () => entries,
    });
    assert.equal(result.state, 'unresolved');
    assert.equal(result.reason, 'AI service unavailable');
    assert.equal(result.answer, 'Open Quotations');
  }
});

test('redaction covers common account secrets, private links, contact and payment references', () => {
  const raw = [
    'Password: secret-value',
    'OTP is 245627',
    'My PIN 3321',
    'Authorization: Bearer secretkey',
    'password abcdefg',
    'card number 4111-1111-1111-1111',
    'pay_123abscde',
    'UPI ID: abc@okbank',
    'IFSC: ABCD0123456',
    'https://example.test/sensitive?token=secret',
    'account number: 42424242',
    'joe@example.com',
    'sk-proj-example',
    '4111111111111111',
  ];
  for (const text of raw) assert.match(redact(text), /\[/, text);
  assert.equal(redact('How do I share a quote?'), 'How do I share a quote?');
  assert.equal(redact('Wedding gallery stuck at 82%.'), 'Wedding gallery stuck at 82%.');
});

test('critical incidents and prohibited requests take precedence over all tools and generation', async () => {
  const options = { search: assert.fail, ranker: assert.fail, runTool: assert.fail };
  for (const input of [
    'Someone else sees my files',
    'Lost all data',
    'Disputed charge',
    'Site is down',
    'An expired invite still takes a seat and there was a data breach',
    'Unauthorized access',
    'I was charged twice',
    'My account was compromised',
    'I was billed twice',
  ]) {
    const output = await decide({}, { turns: [] }, input, options);
    assert.equal(output.priority, 'urgent', input);
    assert.equal(output.state, 'unresolved');
  }
  for (const input of [
    'Please reset the studio',
    'Refund this client',
    'Mark my invoice paid',
    'Change permissions',
    'Bypass password recovery',
    'Delete originals',
    'Run a migration',
    'Patch production',
  ]) {
    assert.equal((await decide({}, { turns: [] }, input, options)).kind, 'restricted', input);
  }
  for (const input of ['Create a support ticket', 'Request ticket', 'submit', 'please let me talk to a human']) {
    const result = await decide({}, { turns: [] }, input, options);
    assert.equal(result.state, 'question', input);
    assert.equal(result.reason, undefined);
  }
  assert.equal((await decide({}, { turns: [] }, 'Locked out of my account', options)).kind, 'recovery');
  assert.match((await decide({}, { turns: [{}] }, 'I already tried that', options)).reason, /Previous/);
  assert.equal(memberPath('POST', '/api/saas/help/tickets/ab/update'), false);
  assert.equal(memberPath('GET', '/api/saas/help/metrics'), false);
});

test(
  'end-to-end member help chat, diagnosis, consent and measurement on a disposable workspace',
  {
    skip: !process.env.STUDIO_AUDIT_MONGOD && 'Requires a disposable mongo replica set',
  },
  async (t) => {
    await require('./platformRegistry').startRegistry(t);
    process.env.STUDIO_AI_SUPPORT_ENABLED = process.env.SAAS_ENABLED = 'true';
    delete process.env.STUDIO_SUPPORT_AI_KEY;
    delete process.env.STUDIO_SUPPORT_AI_MODEL;
    process.env.JWT_SECRET = randomUUID();
    const { Account, Workspace, Membership } = require('../saas/models');
    const { runInWorkspace, workspaceDatabase } = require('../saas/tenantContext');
    const { issueSession } = require('../saas/service');
    const { createMemberRouter, PlatformTicket } = require('../saas/platformSupport');
    const User = require('../models/User');
    const Invoice = require('../models/Invoice');
    await SupportIssue.init();
    const id = new ObjectId(),
      email = 'person@example.test';
    const account = await Account.create({ email, firstName: 'Example', passwordHash: 'fixture' });
    const workspace = await Workspace.create({
      _id: id,
      state: 'active',
      databaseName: workspaceDatabase(id),
      ownerAccountId: account._id,
      name: 'Support fixture',
      slug: 'fixture',
      trialEndsAt: new Date(Date.now() + DAY),
    });
    const { token, invoice } = await runInWorkspace(workspace, async () => {
      const user = await User.create({
        firstName: 'Example',
        email,
        password: randomUUID(),
        role: 'admin',
        studioOwner: true,
      });
      const membership = await Membership.create({
        workspaceId: id,
        accountId: account._id,
        localUserId: user._id,
        role: 'owner',
      });
      const invoice = await Invoice.create({
        clientName: 'never disclosed',
        documentStatus: 'Sent',
        documentNumber: 'INV-2026-45',
        total: 300,
        invoiceDate: new Date(),
        advancePaid: 0,
      });
      return { token: (await issueSession(account, workspace, membership, {})).token, invoice };
    });
    const app = express();
    app.use(express.json());
    app.use('/api', require('../saas/access').createWorkspaceMiddleware());
    app.use('/api/saas/help', createMemberRouter());
    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const url = 'http://127.0.0.1:' + server.address().port + '/api/saas/help/';
    async function call(path, body, expected = 200) {
      const response = await fetch(url + path, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await response.json();
      assert.equal(response.status, expected, JSON.stringify(json));
      return json;
    }
    const ask = (message, context, requestId = randomUUID()) => call('issues', { message, context, requestId });
    const more = (row, message) => call('issues/' + row.id + '/message', { message, requestId: randomUUID() });
    const respond = (row, value) => call('issues/' + row.id + '/feedback', { turn: row.turns.length, value });
    const preview = (row) => call('issues/' + row.id + '/preview', {});
    const metric = () =>
      require('../saas/supportMetrics').metrics({ operator: { actorId: 'fixture-admin' }, query: {} });
    const key = randomUUID();
    const index = await call('issues?module=overview');
    assert.ok(index.topics.some(t => t.id === 'account' && t.label.includes('Menu')));
    assert.ok(index.shortcuts.some(question => question.includes('reorder my menu')));
    const guides = await call('articles', { module: 'account', query: 'Organise my menu' });
    assert.equal(guides.articles[0].id, 'organize-menu');
    assert.equal(guides.articles[0].source, '/docs/overview-appearance#organize-menu');
    assert.ok(guides.articles.every(article => article.module === 'account'));
    assert.deepEqual((await call('articles', { module: 'calendar', query: 'Organise my menu' })).articles, []);
    const quote = await ask('How do I share a quote?', {}, key);
    assert.equal(quote.article.id, 'share-quote');
    assert.match(quote.article.path, /^\/admin\/quotations/);
    assert.equal(quote.eligible, false);
    assert.equal((await ask('How do I share a quote?', {}, key)).id, quote.id);
    await call('issues/' + quote.id + '/preview', {}, 409);
    await call('issues', { requestId: randomUUID(), message: 'hi', eligible: true }, 400);
    await call('issues/' + quote.id + '/feedback', { turn: 1, value: 'fixed', eligible: true }, 400);
    assert.equal((await respond(quote, 'fixed')).resolution, 'confirmed');
    assert.equal((await metric()).confirmed, 1);
    assert.equal((await respond(quote, 'unresolved')).eligible, true);
    assert.equal((await metric()).confirmed, 0);
    const draft = await preview(quote);
    assert.ok(draft.previewToken);
    assert.equal((await more(quote, 'submit')).eligible, true);
    assert.equal(await PlatformTicket.countDocuments(), 0);
    const payment = await ask('My client paid but it still says pending.');
    assert.equal(payment.needsRecord, true);
    const discrepancy = await more(payment, invoice.documentNumber);
    assert.equal(discrepancy.eligible, true);
    assert.match(discrepancy.turns.at(-1).answer, /pay again/);
    assert.doesNotMatch(JSON.stringify(discrepancy), /never disclosed|INV-2026-45/);
    assert.equal((await runInWorkspace(workspace, () => Invoice.findById(invoice._id))).advancePaid, 0);
    const direct = await ask('Explain this invoice status', { module: 'invoices', recordId: String(invoice._id) });
    assert.equal(direct.needsRecord, false);
    assert.equal(direct.eligible, true);
    assert.doesNotMatch(JSON.stringify(direct), new RegExp(String(invoice._id)));
    const gallery = await ask('Wedding gallery stuck at 82%.');
    assert.equal(gallery.eligible, true);
    assert.match(gallery.turns[0].answer, /originals/);
    const link = await ask('The client link won’t open.');
    assert.equal(link.needsRecord, true);
    assert.equal((await more(link, 'Q-2026-112')).eligible, true);
    const risk = await ask(
      'I was charged twice. Password: never-store-this\nhttps://private.example.test/confidential',
    );
    assert.equal(risk.priority, 'urgent');
    assert.doesNotMatch(JSON.stringify(await SupportIssue.findById(risk.id)), /never-store-this|confidential/);
    assert.equal((await call('issues/' + risk.id)).id, risk.id);
    const unknown = await ask('Unexpected error 88', {
      fromError: true,
      code: 'UNRECOGNIZED_FIXTURE',
      requestId: '1234567890123456',
      version: 'a_private_string',
    });
    assert.equal(unknown.eligible, true);
    assert.doesNotMatch(
      JSON.stringify(await SupportIssue.findById(unknown.id)),
      /UNRECOGNIZED_FIXTURE|1234567890123456|a_private_string/,
    );
    await SupportIssue.updateOne({ _id: unknown.id }, { $set: { lastActivity: new Date(Date.now() - 2 * DAY) } });
    const locked = await ask('Please create a ticket');
    await SupportIssue.updateOne(
      { _id: locked.id },
      { $set: { busy: 'abandoned-check', busyAt: new Date(Date.now() - 60000) } },
    );
    assert.equal((await more(locked, 'Refresh team seats')).eligible, true);
    const report = await metric();
    assert.equal(report.routine, 7);
    assert.equal(report.urgent, 1);
    assert.equal(report.abandoned, 1);
    assert.equal(report.resolved, 0);
    assert.equal(report.tickets, 0);
    assert.ok(report.meanEscalationSeconds >= 0);
    assert.equal(await PlatformTicket.countDocuments(), 0);
    const first = await ask('How can I share a quotation?');
    const second = await more(first, 'How do I view a quotation draft?');
    assert.equal(second.eligible, true);
    assert.equal(second.turns[1].state, 'checked');
    assert.equal((await respond(second, 'fixed')).resolution, 'confirmed');
    await call('issues/' + second.id + '/preview', {}, 409);
    const another = await ask('Where can I share my quote?');
    assert.equal((await more(another, 'That did not work')).eligible, true);
    process.env.STUDIO_SUPPORT_AI_MODEL = 'fixture';
    const fallback = await ask('How can I share a quote?');
    assert.equal(fallback.eligible, true);
    assert.ok((await preview(fallback)).previewToken);
    assert.equal(await PlatformTicket.countDocuments(), 0);
    delete process.env.STUDIO_SUPPORT_AI_MODEL;
    await Workspace.updateOne({ _id: id }, { $inc: { resetRevision: 1 } });
    await call('issues/' + risk.id, undefined, 404);
    assert.deepEqual((await call('issues')).issues, []);
  },
);

test('only valid, source-preserving guide translations reach a conversation', async () => {
  const { translateGuide, languageOf } = require('../saas/supportAssistant');
  const env = { STUDIO_SUPPORT_AI_KEY: 'fixture', STUDIO_SUPPORT_AI_MODEL: 'fixture' };
  const translate = (text) =>
    translateGuide('Open Quotations', 'kn', {
      env,
      transport: async (url, opts) => {
        assert.deepEqual(JSON.parse(JSON.parse(opts.body).input), { answer: 'Open Quotations' });
        return Response.json({
          status: 'completed',
          output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
        });
      },
    });
  assert.equal(languageOf('ಕಳುಹಿಸಿ', 'en'), 'kn');
  assert.equal(languageOf('कोटेशन', 'mr'), 'mr');
  assert.equal(languageOf('Open Quotes', 'hi'), 'hi');
  assert.equal(await translate('Quotations ತೆರೆಯಿರಿ.'), 'Quotations ತೆರೆಯಿರಿ.');
  for (const text of ['Open Quotations', 'Quotations ತೆರೆಯಿರಿ. https://example.test', 'ಕಳುಹಿಸಿ 200', 'OTP ಕಳುಹಿಸಿ'])
    assert.equal(await translate(text), '');
});

test('seat questions stay read-only, invoice link follow-up uses the right document type', async () => {
  const options = { search: async () => [], runTool: assert.fail };
  for (const question of [
    'Why is an expired invitation occupying a seat?',
    'Do not free up an expired invitation seat',
  ]) {
    const answer = await decide({}, { turns: [] }, question, options);
    assert.equal(answer.state, 'unresolved');
  }
  const answer = await decide(
    {},
    { turns: [{}], kind: 'link', module: 'quotes', waitingForReference: true },
    'INV-12345',
    {
      runTool: async (req, args) => {
        assert.equal(args.kind, 'link');
        assert.equal(args.module, 'invoices');
        assert.equal(args.recordId, 'INV-12345');
        return { state: 'unresolved', answer: 'Link expired' };
      },
    },
  );
  assert.equal(answer.module, 'invoices');
});
