const test = require('node:test');
const assert = require('node:assert/strict');

test('Finance reconciles one verified transfer across three registers, safely under concurrent requests', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Requires a disposable local Mongo replica set',
}, async t => {
  const app = await require('../integration/supportFixture.cjs').fixture(t);
  const owner = await app.studio('Fictional wedding studio', 'Meera');
  const other = await app.studio('Other studio', 'Ravi');
  const workspace = await require('../saas/models').Workspace.findByIdAndUpdate(owner.scope.workspaceId,
    { $set: { planId: 'scale' } }, { new: true });
  const { runInWorkspace } = require('../saas/tenantContext');
  const withStudio = fn => runInWorkspace(workspace, () => require('../services/studioArchiveGate').withShared(fn));
  const Lead = require('../models/Lead'), Invoice = require('../models/Invoice'), Finance = require('../models/Finance');
  const { canRemindInvoice } = require('../services/paymentReconciliation');
  const { lead, invoice } = await withStudio(async () => {
    const lead = await Lead.create({ name: 'Anika Sample', email: 'anika@example.test', status: 'Converted',
      totalAmount: 150000, depositAmount: 45000, paymentStatus: 'Deposit Paid' });
    const invoice = await Invoice.create({ leadId: lead._id, clientName: lead.name, documentNumber: 'DEMO-1001',
      total: 150000, documentStatus: 'Sent', invoiceDate: new Date(), status: 'Pending' });
    return { lead, invoice };
  });
  async function call(route, body, token = owner.session.token) {
    const response = await fetch(app.base + '/api/studio/' + route, {
      method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: body && JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }
  const current = async () => {
    const response = await call('finance');
    assert.equal(response.status, 200, response.body.error);
    return response.body;
  };
  const path = 'booking-payments/' + lead.id + '/reconcile';
  const initial = (await current()).matches[0];
  assert.equal(initial.mismatch, true);
  assert.equal(await withStudio(() => canRemindInvoice(invoice)), false);
  const payload = { version: initial.version, invoiceId: invoice.id, verified: true, paidPaise: 4500000,
    ledger: 'post', newReceipt: true, date: '2026-01-01' };
  assert.equal((await call(path, payload, other.session.token)).status, 409);
  assert.equal((await call(path, { ...payload, paidPaise: 4499999 })).status, 400);
  assert.equal((await call(path, { ...payload, paidPaise: 15000001 })).status, 400);
  const results = await Promise.all([call(path, payload), call(path, payload)]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409], JSON.stringify(results));
  const after = await current();
  assert.equal(after.entries.length, 1);
  assert.equal(after.entries[0].amount, 45000);
  assert.equal(after.entries[0].matchedReceipt, true);
  assert.equal(after.entries[0].paymentInvoiceId, undefined);
  assert.equal(after.matches[0].mismatch, false);
  assert.equal(after.invoices[0].total - after.invoices[0].advancePaid, 105000);
  assert.equal(after.leads[0].totalAmount - after.leads[0].depositAmount, 105000);
  assert.equal(await withStudio(async () => canRemindInvoice(await Invoice.findById(invoice._id))), true);
  assert.equal((await call(path, payload)).status, 409);
  const existing = await withStudio(() => Finance.create({ type: 'income', amount: 0.29, status: 'Received' }));
  const link = { ...payload, version: after.matches[0].version, paidPaise: 4500029, ledger: 'link',
    entryId: existing.id, entryUpdatedAt: existing.updatedAt.toISOString() };
  const updated = await call(path, link);
  assert.equal(updated.status, 200, updated.body.error);
  assert.equal(updated.body.linkedLedgerPaise, 4500029);
  assert.equal(updated.body.balancePaise, 10499971);
  const next = await current();
  assert.equal(next.entries.length, 2);
  assert.equal((await call(path, { ...link, version: next.matches[0].version, paidPaise: 4500058 })).status, 409);
  const done = await call(path, { ...payload, version: next.matches[0].version, paidPaise: 15000000 });
  assert.equal(done.status, 200, done.body.error);
  const last = await current();
  assert.equal(last.entries.length, 3);
  assert.equal(last.entries.reduce((sum, item) => sum + Math.round(item.amount * 100), 0), 15000000);
  assert.equal(last.invoices[0].status, 'Paid');
  assert.equal(last.leads[0].paymentStatus, 'Paid');
  assert.equal(last.matches[0].ledgerPaid, 15000000);
  const saved = await withStudio(() => Invoice.findById(invoice._id).select('+paymentMatches'));
  assert.equal(saved.paymentMatches.length, 3);
  assert.equal(saved.paymentMatches[1].previousBookingPaise, 4500000);
  assert.equal(await withStudio(async () => canRemindInvoice(saved)), false);
});
