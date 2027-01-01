const test = require('node:test');
const assert = require('node:assert/strict');

test('issued wedding invoice, tax, partial crew and ledger receipts reach the report and owner CSV', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Requires the disposable local replica harness',
}, async t => {
  const app = await require('../integration/supportFixture.cjs').fixture(t);
  const { session, scope } = await app.studio('Fictional Wedding', 'Orla');
  const { Workspace } = require('../saas/models');
  const workspace = await Workspace.findByIdAndUpdate(scope.workspaceId, { $set: { planId: 'scale' } }, { new: true });
  const { runInWorkspace } = require('../saas/tenantContext');
  const { projectProfitability } = await import('../../frontend/src/admin/components/finance/projectMargins.js');
  const { canExportProfitability, profitabilityCsv } = await import('../../frontend/src/admin/components/finance/profitabilityExport.js');
  const { project, crew, booking, invoice } = await runInWorkspace(workspace,
    () => require('../services/studioArchiveGate').withShared(async () => {
      const contact = await require('../models/StudioContact').create({ firstName: 'Mika', email: 'mika@example.test' });
      const project = await require('../models/StudioProject').create({ contactId: contact._id, name: 'Mika Wedding', status: 'Booked' });
      const crew = await require('../models/Photographer').create({ name: 'Pia', email: 'camera@example.test' });
      const booking = await require('../models/Lead').create({ name: 'Mika', email: contact.email, status: 'Converted',
        totalAmount: 150000, depositAmount: 0, paymentStatus: 'Unpaid', studioProjectId: project.id });
      const invoice = await require('../models/Invoice').create({ leadId: booking.id, studioProjectId: project.id,
        clientName: booking.name, documentNumber: 'FICTION-250', total: 150000, documentStatus: 'Sent',
        invoiceDate: new Date('2026-01-01'), status: 'Pending', taxRateBps: 1800, taxAmount: 22881.36,
        paymentScheduleEnabled: true, paymentSchedule: [
          { label: 'Requested advance', dueDate: new Date('2026-01-05'), amountPaise: 4500000 },
          { label: 'Final payment', dueDate: new Date('2026-01-15'), amountPaise: 10500000 },
        ] });
      await require('../models/Finance').create([
        { type: 'expense', amount: 5000.01, category: 'Travel', status: 'Paid', studioProjectId: project.id },
        { type: 'expense', amount: 4000, category: 'Overhead', status: 'Paid' },
      ]);
      return { project, crew, booking, invoice };
    }));
  async function call(path, body) {
    const result = await fetch(app.base + '/api/' + path, { method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.token },
      body: body && JSON.stringify(body) });
    const data = await result.json();
    assert.ok(result.ok, path + ' ' + (data.error || data.msg));
    return data;
  }
  const report = async () => projectProfitability({ ...await call('studio/finance'), projects: [project] }).rows;
  assert.equal(canExportProfitability(await call('auth/me')), true);
  const [initial] = await report();
  assert.equal(initial.received, 0);
  assert.equal(initial.balance, 15000000);
  const fee = await call('studio/finance/crew', { projectId: project.id, memberId: crew.id, ratePaise: 1000000,
    units: 2, unit: 'day', dueDate: '2026-01-11', verified: true });
  await call('studio/finance/crew/' + fee.id + '/payments', {
    amountPaise: 750029, revision: 0, verified: true, date: '2026-01-08' });
  await call('studio/booking-payments/' + booking.id + '/reconcile', { version: initial.match.version,
    invoiceId: invoice.id, verified: true, paidPaise: 1200029, ledger: 'post', newReceipt: true, date: '2026-01-06' });
  const [row] = await report();
  assert.equal(row.tax, 2288136);
  assert.equal(row.contribution, 10211863);
  assert.equal(row.balance, 13799971);
  assert.equal(row.cash, -50001);
  const csv = profitabilityCsv([row]);
  assert.match(csv, /150000\.00,22881\.36,127118\.64,12000\.29,12000\.29,137999\.71,12000\.29,12500\.30,12499\.71,7500\.29,12499\.71,102118\.63,80\.3,-500\.01,Recorded,No/);
  assert.doesNotMatch(csv, /Mika|FICTION|Pia|@example/);
  await Workspace.updateOne({ _id: workspace.id }, { $set: { planId: 'starter' } });
  assert.deepEqual(await report(), []);
  assert.equal(canExportProfitability(await call('auth/me')), false);
});
