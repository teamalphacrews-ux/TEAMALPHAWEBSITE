const test = require('node:test');
const assert = require('node:assert/strict');
const { runInWorkspace, workspaceDatabase } = require('../saas/tenantContext');
const { protectQuoteReminders, protectPaymentReminders } = require('../saas/reminderAccess');
const { quoteDefaults, invoiceDefaults } = require('../utils/documentDefaults');
const StudioConfig = require('../models/StudioConfig');
const studio = require('../routes/studioRoutes');
const quotes = require('../routes/quoteWorkflowRoutes');
const invoices = require('../routes/invoiceRoutes');
const _id = 'c'.repeat(24);
const workspace = planId => ({ _id, databaseName: workspaceDatabase(_id), planId });
const document = { clientName: 'Test', email: 'test@example.test', title: 'Test', items: [{ title: 'Test', unitPricePaise: 1000, quantity: 1 }] };
const settings = { studioName: 'Example', invoicePrefix: 'EX', quotationValidityDays: 14 };
const automation = { quoteRemindersEnabled: true, invoiceRemindersEnabled: true };

async function request(router, path, body, method = 'post') {
  const layer = router.stack.find(layer => layer.route?.path === path && layer.route.methods[method]);
  const res = { statusCode: 200, status(n) { this.statusCode = n; return this; }, json(value) { this.body = value; } };
  await layer.route.stack.at(-1).handle({ user: { role: 'admin', studioOwner: true }, body }, res);
  return res;
}

test('Starter rejects enabling reminders through document, template and settings APIs', async t => {
  t.mock.method(StudioConfig, 'findOne', async () => settings);
  await runInWorkspace(workspace('starter'), async () => {
    for (const [router, path, body, feature] of [
      [studio, '/quotations', { ...document, remindersEnabled: true }, 'quoteReminders'],
      [quotes, '/quote-templates', { ...document, name: 'Test', remindersEnabled: true }, 'quoteReminders'],
      [invoices, '/', { ...document, paymentReminders: true }, 'paymentReminders'],
      [studio, '/settings', { ...settings, automation: { quoteRemindersEnabled: true } }, 'quoteReminders'],
      [studio, '/settings', { ...settings, automation: { invoiceRemindersEnabled: true } }, 'paymentReminders'],
    ]) {
      const res = await request(router, path, body, path === '/settings' ? 'put' : 'post');
      assert.equal(res.statusCode, 403, path + ' ' + JSON.stringify(res.body));
      assert.equal(res.body.code, 'PLAN_UPGRADE_REQUIRED');
      assert.equal(res.body.feature, feature);
    }
  });
});

test('downgrading pauses new defaults and preserves schedules on unrelated edits', async t => {
  t.mock.method(StudioConfig, 'findOne', async () => ({ automation }));
  t.mock.method(StudioConfig, 'findOneAndUpdate', async (_, update) => update.$set);
  await runInWorkspace(workspace('starter'), async () => {
    const res = await request(studio, '/settings', { ...settings, automation: { ...automation, autoCreateInvoice: false } }, 'put');
    assert.equal(res.statusCode, 200);
    assert.equal(res.body['automation.autoCreateInvoice'], false);
    assert.equal(Object.keys(res.body).some(key => key === 'automation' || /reminder/i.test(key)), false);
    const quote = { title: 'New title', remindersEnabled: true, reminderDays: [5] };
    const invoice = { title: 'New title', paymentReminders: true, reminderOffsets: [2] };
    protectQuoteReminders(quote, { remindersEnabled: true });
    protectPaymentReminders(invoice, { paymentReminders: true });
    assert.deepEqual(quote, { title: 'New title' });
    assert.deepEqual(invoice, { title: 'New title' });
  });
  for (const plan of ['starter', 'studio', 'scale', null]) {
    runInWorkspace(plan && workspace(plan), () => {
      assert.equal(quoteDefaults({ automation }).remindersEnabled, plan !== 'starter');
      assert.equal(invoiceDefaults({ automation }).paymentReminders, plan !== 'starter');
    });
  }
});
