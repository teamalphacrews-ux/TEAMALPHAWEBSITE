const test = require('node:test');
const assert = require('node:assert/strict');

test('client quote requests stay private, preserve price and approval and suspend only this revision’s reminders', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Requires a disposable local Mongo replica set',
}, async t => {
  const fixture = await require('../integration/supportFixture.cjs').fixture(t, ({ app }) => {
    app.use('/api/quotes', require('express').json(), require('../saas/publicTokens').createPublicWorkspaceMiddleware(),
      require('../services/studioArchiveGate').middleware(), require('../routes/publicQuoteRoutes'));
  });
  const owner = await fixture.studio('Orchid Studio', 'Mira');
  const other = await fixture.studio('Other studio', 'Ravi');
  const workspace = await require('../saas/models').Workspace.findByIdAndUpdate(owner.scope.workspaceId,
    { $set: { planId: 'scale' } }, { new: true });
  const run = fn => require('../saas/tenantContext').runInWorkspace(workspace, () => require('../services/studioArchiveGate').withShared(fn));
  const Quote = require('../models/Quotation'), Lead = require('../models/Lead'), Invoice = require('../models/Invoice');
  const Notification = require('../models/Notification'), Delivery = require('../models/QuoteDelivery');
  const workflow = require('../services/quoteWorkflow');
  const { documentEvents } = require('../services/whatsappDocuments');
  const since = new Date(Date.now() - 60000);
  const lead = await run(() => Lead.create({ name: 'Sample Couple', email: 'couple@example.test' }));
  const quote = await run(() => Quote.create({ lead: lead._id, title: 'Wedding', documentNumber: 'DEMO-1',
    clientName: lead.name, email: lead.email, totalPaise: 15000000, subtotalPaise: 15000000, expiryEnabled: false,
    items: [{ title: 'Photography', quantity: 1, unitPricePaise: 15000000 }], remindersEnabled: true, reminderDays: [1] }));
  const path = '/studio/quotations/' + quote.id;
  const send = async (route, body, auth, method = body ? 'POST' : 'GET') => {
    const response = await fetch(fixture.base + '/api' + route, {
      method, headers: { 'Content-Type': 'application/json', ...(auth && { Authorization: 'Bearer ' + auth }) },
      body: body && JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const { token } = (await send(path + '/share', {}, owner.session.token)).body;
  const shared = '/quotes/' + token;
  const request = shared + '/request-changes';
  const message = 'Could we include two albums?\nPlease keep the ceremony coverage.';
  const body = { revision: 1, message };
  const patch = values => run(() => Quote.updateOne({ _id: quote._id }, { $set: values }));
  const reminders = () => run(() => Array.fromAsync(documentEvents({ since, now: new Date(Date.now() + 2 * 86400000), origin: 'https://studio.example.test' })));
  const [reminder] = await reminders();
  assert.equal(reminder.kind, 'quoteReminder');
  assert.equal((await send('/quotes/' + other.scope.workspaceId + '.' + token.split('.')[1] + '/request-changes', body)).status, 404);
  assert.equal((await send(request, { ...body, message: ' ' })).status, 400);
  assert.equal((await send(request, { ...body, status: 'Accepted', totalPaise: 1 })).status, 400);
  assert.equal((await send(request, { ...body, revision: 2 })).status, 409);
  await patch({ expiryEnabled: true, validUntil: '2000-01-01' });
  assert.equal((await send(request, body)).status, 410);
  await patch({ expiryEnabled: false, 'clientLinkOptions.allowChat': false });
  assert.equal((await send(request, body)).status, 404);
  await patch({ 'clientLinkOptions.allowChat': true, linkRevokedAt: new Date() });
  assert.equal((await send(request, body)).status, 404);
  await patch({ linkRevokedAt: null });
  const queued = await run(() => Delivery.create({ kind: 'reminder', key: 'waiting', dueAt: new Date(), quotation: quote._id, revision: 1 }));
  const writes = await Promise.all([send(request, body), send(request, body)]);
  assert.deepEqual(writes.map(r => r.status).sort(), [200, 201], JSON.stringify(writes));
  assert.deepEqual(writes[0].body, { changeRequested: true });
  assert.equal((await send(request, { ...body, message: 'Different note' })).status, 409);
  const client = await send(shared);
  assert.equal(client.body.changeRequested, true);
  assert.equal(client.body.canRequestChanges, false);
  assert.equal(client.body.totalPaise, 15000000);
  assert.equal(client.body.status, 'Sent');
  assert.ok(!JSON.stringify(client).includes('two albums'));
  assert.equal(await run(() => Invoice.countDocuments()), 0);
  const review = path + '/change-requests';
  assert.equal((await send(review)).status, 401);
  assert.equal((await send(review, null, other.session.token)).status, 404);
  const inbox = await send(review, null, owner.session.token);
  assert.equal(inbox.status, 200);
  assert.equal(inbox.body.length, 1);
  assert.equal(inbox.body[0].message, message);
  assert.ok(!JSON.stringify(await send('/studio/quotations', null, owner.session.token)).includes('two albums'));
  const alerts = await run(() => Notification.find({ title: 'Quotation changes requested' }).lean());
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].link, '/admin/quotations?quote=' + quote.id);
  assert.ok(!JSON.stringify(alerts).includes('two albums'));
  assert.equal(await run(() => reminder.validate()), false);
  assert.deepEqual(await reminders(), []);
  assert.equal((await run(() => Delivery.findById(queued.id))).status, 'cancelled');
  const late = await run(() => Delivery.create({ kind: 'reminder', key: 'late', dueAt: new Date(), quotation: quote._id, revision: 1 }));
  const mail = require('../services/studioMailer');
  t.mock.method(mail, 'sendStudioMail', async () => assert.fail('No outbound email is allowed'));
  t.mock.method(mail, 'mailerReady', () => true);
  assert.equal((await run(() => workflow.processDelivery(late.id))).status, 'cancelled');
  await patch({ sharedAt: new Date(Date.now() - 2 * 86400000) });
  await run(() => workflow.runQuoteDeliveryJobs());
  assert.equal(await run(() => Delivery.countDocuments({ kind: 'reminder' })), 2);
  assert.equal(mail.sendStudioMail.mock.callCount(), 0);
  const attempts = await Promise.all(Array.from({ length: 9 }, () => send(request, body)));
  assert.ok(attempts.some(r => r.status === 429));
  const revision = await send(path + '/number', { documentNumber: 'DEMO-2' }, owner.session.token, 'PATCH');
  assert.equal(revision.status, 200, JSON.stringify(revision));
  assert.equal((await send(request, body)).status, 404);
  const next = (await send(path + '/share', {}, owner.session.token)).body;
  assert.notEqual(next.token, token);
  const updated = (await send('/quotes/' + next.token)).body;
  assert.equal(updated.changeRequested, false);
  assert.equal(updated.canRequestChanges, true);
  assert.equal((await send('/quotes/' + next.token + '/request-changes', body)).status, 409);
  assert.equal((await reminders())[0].kind, 'quoteReminder');
  await patch({ status: 'Accepted', acceptedAt: new Date() });
  assert.equal((await send('/quotes/' + next.token + '/request-changes', { ...body, revision: updated.revision })).status, 404);
  assert.equal((await send(review, null, owner.session.token)).body.length, 1);
});
