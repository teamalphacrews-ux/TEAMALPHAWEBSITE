const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, createHmac } = require('node:crypto');
const { once } = require('node:events');

const random = () => randomBytes(32).toString('hex');
const sign = (key, bytes) => createHmac('sha256', key).update(bytes).digest('hex');

// Use a real router and isolated, randomly named databases. Only the provider is simulated.
test('test invoice checkout and Smart Link reconcile one receipt per capture, scoped to its studio', {
  skip: !process.env.STUDIO_AUDIT_MONGO_PORT && 'Requires a disposable local Mongo replica set',
}, async t => {
  const port = Number(process.env.STUDIO_AUDIT_MONGO_PORT);
  assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
  const express = require('express');
  const mongoose = require('mongoose');
  const id = () => new mongoose.Types.ObjectId();
  const registry = 'audit_invoice_' + random().slice(0, 16);
  const studios = ['first', 'second'].map(name => {
    const _id = id();
    return {
      _id, name, slug: name, databaseName: 'studio_' + _id, ownerAccountId: id(),
      state: 'active', subscriptionStatus: 'active', trialEndsAt: new Date(),
    };
  });
  const [a, b] = studios;
  const accounts = Object.fromEntries(studios.map(studio => [studio._id, {
    keyId: 'rzp_test_' + studio.name, keySecret: random(), webhookSecret: random(),
  }]));
  Object.assign(process.env, { NODE_ENV: 'test', SAAS_ENABLED: 'true',
    STUDIO_INVOICE_RAZORPAY_TEST_ACCOUNTS: JSON.stringify(accounts) });
  require('../saas/tenantModels').installTenantModels(mongoose);
  const gate = require('../services/studioArchiveGate');
  gate.installWriteFence(mongoose);
  const { runInWorkspace } = require('../saas/tenantContext');
  const { Workspace } = require('../saas/models');
  const { createPublicWorkspaceMiddleware } = require('../saas/publicTokens');
  const { tokenHash } = require('../utils/quoteLifecycle');
  const Invoice = require('../models/Invoice');
  const Quotation = require('../models/Quotation');
  const app = express();
  app.use(express.json({ verify: (req, _res, bytes) => { req.rawBody = bytes; } }));
  app.post('/api/invoice-payments/razorpay/test/:workspaceId/webhook', require('../routes/invoicePayments').webhook);
  app.use('/api', createPublicWorkspaceMiddleware({ Workspace }), gate.middleware());
  app.use('/api/public-invoices', require('../routes/publicInvoiceRoutes'));
  app.use('/api/quotes', require('../routes/publicQuoteRoutes'));
  await mongoose.connect('mongodb://127.0.0.1:' + port + '/' + registry,
    { directConnection: true, serverSelectionTimeoutMS: 3000 });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    try {
      for (const studio of studios) await mongoose.connection.useDb(studio.databaseName, { useCache: true }).dropDatabase();
      if (mongoose.connection.name === registry) await mongoose.connection.dropDatabase();
    } finally { await mongoose.disconnect(); }
  });

  // Identical invoice and quotation IDs deliberately collide across the two databases.
  const invoiceId = id(), quoteId = id();
  for (const studio of studios) {
    await Workspace.create(studio);
    const invoiceToken = studio._id + '.' + random(), quoteToken = studio._id + '.' + random();
    studio.invoice = '/public-invoices/' + invoiceToken;
    studio.smart = '/quotes/' + quoteToken;
    await runInWorkspace(studio, () => gate.withShared(async () => {
      await Quotation.create({ _id: quoteId, invoiceId, shareTokenHash: tokenHash(quoteToken),
        clientName: 'Client', email: 'client@example.test', title: 'Wedding', status: 'Accepted' });
      await Invoice.create({ _id: invoiceId, sourceQuotation: quoteId, shareTokenHash: tokenHash(invoiceToken),
        clientName: 'Client', documentStatus: 'Sent', total: 1000, advancePaid: 100.25, status: 'Pending',
        invoiceDate: new Date('2026-12-01'), dueDate: new Date('2026-12-31'), paymentScheduleEnabled: true,
        paymentSchedule: [{ amountPaise: 30000, dueDate: new Date('2026-12-10') },
          { amountPaise: 70000, dueDate: new Date('2026-12-31') }] });
    }));
  }

  const localFetch = global.fetch;
  const api = async (path, body, headers = {}) => {
    const res = await localFetch('http://127.0.0.1:' + server.address().port + '/api' + path, {
      method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await res.text();
    for (const account of Object.values(accounts)) {
      assert.ok(!text.includes(account.keySecret) && !text.includes(account.webhookSecret));
    }
    return { status: res.status, data: text && res.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : text };
  };
  const order = (path, amountPaise) => api(path + '/payments/order', { amountPaise });
  const verify = (path, result) => api(path + '/payments/verify', result);
  const key = accounts[a._id];
  const callback = payment => ({
    razorpay_payment_id: payment.id, razorpay_order_id: payment.order_id,
    razorpay_signature: sign(key.keySecret, payment.order_id + '|' + payment.id),
  });
  const webhook = (payment, studio = a, secret = key.webhookSecret) => {
    // Purposeful whitespace verifies that signatures use the original bytes.
    const raw = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: payment } } }, null, 2);
    return api('/invoice-payments/razorpay/test/' + studio._id + '/webhook', raw, {
      'X-Razorpay-Signature': sign(secret, raw), 'X-Razorpay-Event-Id': 'evt_' + payment.id,
    });
  };

  let offline = false, orders = 0, reads = 0;
  const payments = new Map();
  t.mock.method(global, 'fetch', async (url, opts) => {
    const headers = new Headers(opts.headers);
    assert.equal(headers.get('authorization'), 'Basic ' + Buffer.from(key.keyId + ':' + key.keySecret).toString('base64'));
    if (url === 'https://api.razorpay.com/v1/orders' && opts.method === 'POST') {
      if (offline) return Response.json({ error: key.keySecret }, { status: 503 });
      const body = JSON.parse(opts.body);
      assert.equal(body.currency, 'INR');
      assert.ok(body.receipt.length > 0 && body.receipt.length <= 40);
      assert.ok(!opts.body.includes('Client') && !opts.body.includes('example.test'));
      return Response.json({ ...body, id: 'order_Fixture' + ++orders, status: 'created' });
    }
    const paymentId = /^https:\/\/api\.razorpay\.com\/v1\/payments\/(pay_\w+)$/.exec(url)?.[1];
    assert.ok(payments.has(paymentId));
    reads++;
    return Response.json(payments.get(paymentId));
  });

  const current = studio => runInWorkspace(studio, () => Invoice.findById(invoiceId).select('+testCheckout').lean().exec());
  const snapshotB = await current(b);
  const setA = (Model, update) => runInWorkspace(a, () => gate.withShared(() => Model.updateOne({}, update).exec()));
  assert.equal((await api(a.invoice)).data.razorpayTest, true);
  assert.equal((await api(a.smart + '/project')).data.invoice.document.razorpayTest, true);
  assert.equal((await order(a.invoice, 70000)).status, 400); // Skip the next unpaid instalment.
  assert.equal((await order(a.invoice, 89976)).status, 400);
  assert.equal((await order(a.invoice.replace(String(a._id), String(b._id)), 19975)).status, 404);
  await setA(Invoice, { linkRevokedAt: new Date() });
  assert.equal((await order(a.invoice, 19975)).status, 404);
  await setA(Invoice, { $unset: { linkRevokedAt: 1 } });
  await setA(Quotation, { 'clientLinkOptions.showPayments': false });
  assert.equal((await order(a.smart, 19975)).status, 404);
  await setA(Quotation, { 'clientLinkOptions.showPayments': true, linkExpiresAt: new Date(0) });
  assert.equal((await order(a.smart, 19975)).status, 404);
  await setA(Quotation, { $unset: { linkExpiresAt: 1 } });
  assert.equal(orders, 0);
  offline = true;
  assert.equal((await order(a.invoice, 19975)).status, 502);
  offline = false;

  const first = await order(a.invoice, 19975);
  assert.deepEqual(first.data, { amountPaise: 19975, currency: 'INR', testMode: true, keyId: key.keyId, orderId: 'order_Fixture1' });
  assert.equal((await order(a.smart, 19975)).data.orderId, first.data.orderId);
  assert.equal(orders, 1);
  const oldBalance = await order(a.smart, 89975);
  assert.equal(oldBalance.data.amountPaise, 89975);
  const partial = { id: 'pay_Fixture1', order_id: first.data.orderId, amount: 19975, currency: 'INR',
    method: 'upi', status: 'authorized', captured: false, amount_refunded: 0 };
  payments.set(partial.id, partial);
  const receipt = callback(partial);
  assert.equal((await verify(a.invoice, { ...receipt, razorpay_signature: '0'.repeat(64) })).status, 400);
  assert.equal((await verify(b.invoice, receipt)).status, 400);
  assert.equal((await webhook(partial, b)).status, 400);
  assert.equal(reads, 0);
  assert.equal((await verify(a.smart, receipt)).data.status, 'pending');
  assert.equal((await current(a)).advancePaid, 100.25);
  Object.assign(partial, { status: 'captured', captured: true });
  payments.set(partial.id, { ...partial, amount: 19974 });
  assert.equal((await webhook(partial)).status, 400); // Provider disagrees with the signed event.
  assert.equal((await current(a)).advancePaid, 100.25);
  payments.set(partial.id, partial);
  const results = await Promise.all([verify(a.invoice, receipt), verify(a.smart, receipt), webhook(partial)]);
  assert.ok(results.every(result => result.status >= 200 && result.status < 300), JSON.stringify(results));
  assert.equal((await verify(a.smart, receipt)).data.status, 'verified');
  const stale = { ...partial, id: 'pay_Stale', order_id: oldBalance.data.orderId, amount: 89975 };
  payments.set(stale.id, stale);
  assert.equal((await verify(a.invoice, callback(stale))).status, 400);
  const paidOnce = await current(a);
  assert.equal(paidOnce.advancePaid, 300);
  assert.equal(paidOnce.status, 'Pending');
  assert.equal(paidOnce.editVersion, 1);
  assert.equal(paidOnce.testCheckout.receipts.length, 1);
  const publicView = (await api(a.invoice)).data;
  assert.equal(publicView.advancePaid, 300);
  assert.doesNotMatch(JSON.stringify(publicView), /pay_Fixture|order_Fixture|rzp_test_/);

  const final = await order(a.smart, 70000);
  const balance = { ...partial, id: 'pay_Fixture2', order_id: final.data.orderId, amount: 70000 };
  payments.set(balance.id, balance);
  assert.ok((await webhook(balance)).status < 300); // Browser closed before the success callback.
  assert.ok((await webhook(balance)).status < 300);
  const paid = await current(a);
  assert.equal(paid.advancePaid, 1000);
  assert.equal(paid.status, 'Paid');
  assert.equal(paid.editVersion, 2);
  assert.deepEqual(paid.testCheckout.receipts.map(row => row.amountPaise), [19975, 70000]);
  assert.equal((await order(a.invoice, 70000)).status, 409);
  assert.equal((await api(a.smart + '/project')).data.invoice.document.status, 'Paid');
  assert.deepEqual(await current(b), snapshotB);
});
