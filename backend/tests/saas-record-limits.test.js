const test = require('node:test');
const assert = require('node:assert/strict');
const { Types: { ObjectId } } = require('mongoose');
const limits = require('../saas/recordLimits');

test('record months reset at local midnight, with DST and a safe studio fallback', () => {
  const now = new Date('2026-03-31T18:29:59.999Z');
  const march = limits.monthPeriod('Asia/Kolkata', now);
  assert.equal(march.key, '2026-03');
  assert.equal(march.resetsAt.toISOString(), '2026-03-31T18:30:00.000Z');
  assert.equal(limits.monthPeriod('Asia/Kolkata', march.resetsAt).key, '2026-04');
  assert.deepEqual(limits.monthPeriod('bad-zone', now), march);
  const ny = limits.monthPeriod('America/New_York', now);
  assert.equal(ny.startsAt.toISOString(), '2026-03-01T05:00:00.000Z');
  assert.equal(ny.resetsAt.toISOString(), '2026-04-01T04:00:00.000Z');
});

test('monthly creations are atomic, plan-aware, private and isolated by studio', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'requires a disposable local replica set',
}, async t => {
  await require('./platformRegistry').startRegistry(t);
  process.env.SAAS_ENABLED = 'true';
  const { randomUUID } = require('node:crypto');
  process.env.JWT_SECRET = randomUUID();
  require('../saas/tenantModels').installTenantModels();
  const { Workspace } = require('../saas/models');
  const { workspaceDatabase, runInWorkspace } = require('../saas/tenantContext');
  const Lead = require('../models/Lead'), Invoice = require('../models/Invoice');
  const Contact = require('../models/StudioContact'), Project = require('../models/StudioProject');
  const Quotation = require('../models/Quotation'), Config = require('../models/StudioConfig');
  const { projectForEnquiry } = require('../services/enquiryProject');
  const studio = () => {
    const id = new ObjectId();
    return Workspace.create({ _id: id, state: 'active', name: 'Test', slug: String(id), planId: 'starter',
      ownerAccountId: new ObjectId(), databaseName: workspaceDatabase(id), trialEndsAt: new Date(Date.now() + 86400000) });
  };
  const a = await studio(), b = await studio();
  const express = require('express');
  const app = express();
  const publicTokens = require('../saas/publicTokens');
  app.use(express.json(), publicTokens.createPublicWorkspaceMiddleware({ Workspace }),
    require('../saas/access').createWorkspaceMiddleware());
  app.use('/api/saas', require('../saas/routes'));
  app.use('/api/leads', require('../routes/leadroutes'));
  app.use('/api/invoices', require('../routes/invoiceRoutes'));
  app.use('/api/studio', require('../routes/studioRoutes'), require('../routes/quoteWorkflowRoutes'));
  app.use('/api/quotes', require('../routes/publicQuoteRoutes'));
  const server = app.listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const request = (path, token, body) => fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
    method: body ? 'POST' : 'GET', body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
  });
  async function login(workspace, role, moduleAccess) {
    const { Account, Membership } = require('../saas/models');
    const id = role === 'owner' ? workspace.ownerAccountId : new ObjectId();
    const email = id + '@example.test';
    const account = await Account.create({ _id: id, firstName: 'Test', email, passwordHash: randomUUID() });
    const user = await runInWorkspace(workspace, () => require('../models/User').create({
      email, firstName: 'Test', password: randomUUID(), role: 'admin', studioOwner: role === 'owner', moduleAccess,
    }));
    const membership = await Membership.create({ workspaceId: workspace._id, accountId: id, localUserId: user._id, role });
    return (await require('../saas/service').issueSession(account, workspace, membership,
      { headers: { 'x-studio-device': '1'.repeat(32) } })).token;
  }
  const denied = module => ({ status: 403, module, feature: 'records', code: 'PLAN_UPGRADE_REQUIRED' });
  const lead = { name: 'Alex', email: 'alex@example.test' };
  const records = (n, doc) => Array.from({ length: n }, () => ({ ...doc }));
  const usage = (workspace, moduleAccess = null) => limits.usage({ user: { role: 'admin', moduleAccess }, saas: { workspace } });
  await t.test('rejected creates and duplicates cannot spend sequential numbers or leave claims', async () => {
    const workspace = await studio();
    const token = await login(workspace, 'owner', null);
    await runInWorkspace(workspace, async () => {
      const Counter = require('../models/DocumentCounter');
      await Config.create({ key: 'studio', billingDefaults: {
        numberingMode: 'sequence', includeFinancialYear: false, quotationPrefix: 'QT', invoicePrefix: 'INV',
      } });
      const items = [{ title: 'Day', description: 'Photos', quantity: 1, unitPricePaise: 100 }];
      const invoice = { clientName: 'Test', invoiceDate: '2026-12-10', clientEmail: lead.email, items };
      const quote = { clientName: 'Test', email: lead.email, title: 'Test', validUntil: '2099-12-31', items };
      const post = async (path, body, status) => {
        const res = await request(path, token, body);
        const data = await res.json();
        assert.equal(res.status, status, path + ': ' + JSON.stringify(data));
        return data;
      };
      const firstInvoice = await post('invoices', invoice, 201);
      const firstQuote = await post('studio/quotations', quote, 201);
      const duplicateInvoice = 'invoices/' + firstInvoice._id + '/duplicate';
      const duplicateQuote = 'studio/quotations/' + firstQuote._id + '/duplicate';
      assert.equal(firstInvoice.documentNumber, 'INV-000001');
      assert.equal(firstQuote.documentNumber, 'QT-000001');
      await Invoice.insertMany(records(18, invoice));
      await Quotation.insertMany(records(19, quote));
      const keyed = { ...invoice, creationKey: 'a'.repeat(32) };
      const attempts = await Promise.all([request('invoices', token, keyed), request('invoices', token, keyed)]);
      assert.deepEqual(attempts.map(res => res.status).sort(), [200, 201]);
      for (const attempt of attempts) assert.equal((await attempt.json()).documentNumber, 'INV-000002');
      const counters = () => Counter.find().sort({ _id: 1 }).lean();
      const before = await counters();
      assert.deepEqual(before, [{ _id: 'invoice:INV', value: 2 }, { _id: 'quotation:QT', value: 1 }]);
      const blocked = { ...invoice, creationKey: 'b'.repeat(32) };
      for (const [path, body] of [
        ['invoices', blocked], ['invoices', invoice], [duplicateInvoice, {}],
        ['studio/quotations', quote], [duplicateQuote, {}],
      ]) {
        assert.equal((await post(path, body, 403)).feature, 'records');
        assert.deepEqual(await counters(), before, path);
      }
      const link = publicTokens.createShareToken();
      const invoiceId = new ObjectId();
      await Quotation.updateOne({ _id: firstQuote._id }, { $set: {
        status: 'Accepted', acceptedAt: new Date(), invoiceId, expiryEnabled: false,
        shareTokenHash: require('../utils/quoteLifecycle').tokenHash(link), emailConfirmationStatus: 'sent',
      } });
      const retry = () => request('quotes/' + link + '/accept', null, { consent: true, acceptedBy: 'Test' });
      assert.equal((await retry()).status, 403);
      assert.deepEqual(await counters(), before);
      await Workspace.updateOne({ _id: workspace._id }, { planId: 'studio' });
      assert.equal((await post('invoices', blocked, 201)).documentNumber, 'INV-000003');
      assert.equal((await post(duplicateInvoice, {}, 201)).documentNumber, 'INV-000004');
      assert.equal((await post(duplicateQuote, {}, 201)).documentNumber, 'QT-000002');
      // A reservation left by an interrupted older version remains usable.
      await Counter.create({ _id: 'invoice-reservation:' + invoiceId, invoiceNumbering: { stem: 'OLD', mode: 'sequence' } });
      await Counter.create({ _id: 'invoice:OLD', value: 12, pendingInvoices: { [invoiceId]: 12 } });
      assert.equal((await retry()).status, 200);
      assert.equal((await Invoice.findById(invoiceId)).documentNumber, 'OLD-000012');
      assert.equal(await Counter.countDocuments({ _id: 'invoice-reservation:' + invoiceId }), 0);
      assert.equal((await Counter.findById('invoice:INV')).value, 4);
    });
  });

  await runInWorkspace(a, async () => {
    await Config.create({ key: 'studio', timezone: 'America/New_York' });
    const period = limits.monthPeriod('America/New_York');
    const report = await usage(a);
    assert.equal(report.timeZone, period.timeZone);
    assert.deepEqual(report.resetsAt, period.resetsAt);
    assert.equal(report.limit, 20);
    // Simulate a pre-rollout studio, including one lead from a previous month.
    await Lead.db.db.collection(Lead.collection.name).insertMany([
      { ...lead, createdAt: new Date(+period.startsAt - 1) }, { ...lead, createdAt: period.startsAt },
    ]);
    await Lead.insertMany(records(18, lead));
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => Lead.create(lead)));
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    for (const result of results.filter(result => result.status === 'rejected'))
      assert.equal(result.reason.code, 'PLAN_UPGRADE_REQUIRED');
    const row = await Lead.findOne();
    row.name = 'Updated';
    await row.save();
    await Lead.deleteOne({ _id: row._id });
    await assert.rejects(Lead.create(lead), denied('enquiries'));
    const { inTransaction, mergeSnapshot } = require('../services/studioRecovery');
    const restored = await inTransaction(session => mergeSnapshot({
      format: 'teamalpha-business-records', version: 1, collections: { Lead: [JSON.parse(JSON.stringify(row))] },
    }, session));
    assert.equal(restored.inserted, 1);
    assert.equal(await Lead.findByIdAndDelete(new ObjectId()), null);
    assert.equal(await Lead.countDocuments(), 21);
    assert.deepEqual((await usage(a, ['enquiries'])).used, { enquiries: 20 });
    assert.deepEqual((await usage(a, [])).used, {});
    const token = await login(a, 'owner', null);
    assert.equal((await request('saas/workspace/records')).status, 401);
    const blocked = await request('leads', token, lead);
    assert.equal(blocked.status, 403);
    assert.deepEqual(await blocked.json(), {
      error: 'Your studio has reached its monthly limit of 20 enquiries. Try again next month or ask the studio owner to upgrade.',
      feature: 'records', module: 'enquiries', limit: 20, code: 'PLAN_UPGRADE_REQUIRED',
      resetsAt: report.resetsAt.toISOString(), timeZone: report.timeZone,
    });
    const project = { contactId: new ObjectId(), name: 'Project' };
    await Project.insertMany(records(20, project));
    await assert.rejects(projectForEnquiry(row._id), denied('projects'));
    assert.equal(await Contact.countDocuments(), 0, 'conversion rollback');
    const contact = { firstName: 'Alex', email: lead.email };
    const id = new ObjectId();
    await Contact.findOneAndUpdate({ _id: id }, { $setOnInsert: contact }, { upsert: true, new: true });
    await Contact.insertMany(records(19, contact));
    const updated = await Contact.findOneAndUpdate({ _id: id }, { firstName: 'Marie' }, { upsert: true, new: true });
    assert.equal(updated.firstName, 'Marie');
    await assert.rejects(Contact.updateOne({ _id: new ObjectId() }, { $setOnInsert: contact }, { upsert: true }).exec(), denied('clients'));
    const invoice = { clientName: 'Alex', invoiceDate: new Date() };
    const quote = { clientName: 'Alex', email: lead.email, title: 'Wedding' };
    await Invoice.insertMany(records(20, invoice));
    await Quotation.insertMany(records(19, quote));
    const link = publicTokens.createShareToken();
    const sent = await Quotation.create({
      ...quote, shareTokenHash: require('../utils/quoteLifecycle').tokenHash(link),
      status: 'Sent', emailConfirmationStatus: 'sent', expiryEnabled: false, subtotalPaise: 100, totalPaise: 100, taxPaise: 0,
      items: [{ title: 'Shoot', description: 'Shoot', quantity: 1, unitPricePaise: 100 }],
    });
    const accept = () => request('quotes/' + link + '/accept', null, { acceptedBy: 'Alex', consent: true, revision: 1 });
    const clientResponse = await accept();
    assert.equal(clientResponse.status, 403);
    assert.deepEqual(await clientResponse.json(), { error: 'Please contact the studio to complete this quotation.' });
    assert.equal((await Quotation.findById(sent._id)).status, 'Sent');
    assert.equal(await Invoice.countDocuments({ sourceQuotation: sent._id }), 0);
    await assert.rejects(new Invoice(invoice).save(), denied('invoices'));
    await assert.rejects(Quotation.create(quote), denied('quotations'));
    assert.deepEqual((await usage(a)).used, { enquiries: 20, clients: 20, projects: 20, quotations: 20, invoices: 20 });
    await Workspace.updateOne({ _id: a._id }, { planId: 'studio' });
    for (const [Model, doc, key] of [
      [Lead, lead, 'enquiries'], [Project, project, 'projects'], [Contact, contact, 'clients'],
      [Invoice, invoice, 'invoices'], [Quotation, quote, 'quotations'],
    ]) {
      await Model.insertMany(records(40, doc));
      await assert.rejects(Model.create(doc), denied(key));
    }
    assert.equal((await usage(a)).limit, 60);
    await Workspace.updateOne({ _id: a._id }, { planId: 'scale' });
    await Invoice.bulkWrite([{ insertOne: { document: invoice } }]);
    assert.equal((await accept()).status, 200);
    assert.equal((await accept()).status, 200);
    assert.equal(await Invoice.countDocuments({ sourceQuotation: sent._id }), 1);
    assert.equal((await usage(a)).limit, null);
    assert.equal((await usage(a)).used.invoices, 62);
    await Workspace.updateOne({ _id: a._id }, { planId: 'starter' });
    await assert.rejects(Invoice.create(invoice), denied('invoices'));
    assert.equal(await Invoice.countDocuments(), 62);

    // Restoring default settings cannot move an established quota boundary.
    await Config.updateOne({ key: 'studio' }, { $set: { timezone: 'Asia/Kolkata' } });
    assert.equal((await usage(a)).timeZone, 'America/New_York');
    t.mock.timers.enable({ apis: ['Date'], now: +period.resetsAt - 1 });
    try {
      await assert.rejects(Invoice.create(invoice), denied('invoices'));
      assert.equal((await usage(a)).used.invoices, 62);
    } finally { t.mock.timers.reset(); }

    // Exercise lazy reset at the exact studio-local boundary, retaining all
    // older documents and charging a backdated invoice to its actual creation month.
    t.mock.timers.enable({ apis: ['Date'], now: +period.resetsAt });
    try {
      assert.deepEqual((await usage(a)).used, { enquiries: 0, clients: 0, projects: 0, quotations: 0, invoices: 0 });
      await Invoice.create(invoice);
      assert.equal((await usage(a)).used.invoices, 1);
      assert.equal(await Invoice.countDocuments(), 63);
    } finally { t.mock.timers.reset(); }
  });
  await runInWorkspace(b, async () => {
    const staff = await login(b, 'staff', ['enquiries']);
    await Lead.create(lead);
    const report = await request('saas/workspace/records', staff);
    assert.equal(report.status, 200);
    assert.deepEqual((await report.json()).used, { enquiries: 1 });
    assert.deepEqual((await usage(b)).used, { enquiries: 1, clients: 0, projects: 0, quotations: 0, invoices: 0 });
    // A reset may be the first operation since quota rollout. Exercise the
    // raw tenant cleanup boundary against both metered and unmetered modules.
    const oldClients = Contact.db.db.collection(Contact.collection.name);
    await oldClients.insertOne({ firstName: 'Old', email: lead.email, createdAt: new Date() });
    await Workspace.db.transaction(async session => {
      await limits.preserveUsageBeforeReset(session);
      await oldClients.deleteMany({}, { session });
      await Lead.db.db.collection(Lead.collection.name).deleteMany({}, { session });
    });
    assert.equal(await Contact.countDocuments(), 0);
    assert.equal(await Lead.countDocuments(), 0);
    assert.deepEqual((await usage(b)).used, { enquiries: 1, clients: 1, projects: 0, quotations: 0, invoices: 0 });
  });
});
