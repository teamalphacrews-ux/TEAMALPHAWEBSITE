const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const Invoice = require('../models/Invoice');
const { merchantFor, invoiceAmounts, createOrder, verify } = require('../services/invoicePayments');

const studio = 'a'.repeat(24), other = 'b'.repeat(24);
const merchant = { keyId: 'rzp_test_studio', keySecret: 'test-key-secret', webhookSecret: 'test-hook-secret' };
const config = (accounts, extra = {}) => ({ NODE_ENV: 'test', SAAS_ENABLED: 'true',
  STUDIO_INVOICE_RAZORPAY_TEST_ACCOUNTS: JSON.stringify(accounts), ...extra });
const invoice = { _id: 'c'.repeat(24), status: 'Pending', documentStatus: 'Sent', editVersion: 0,
  total: 300.25, advancePaid: 90.25, currency: 'INR', acceptedPaymentMethods: ['UPI'],
  paymentScheduleEnabled: true, paymentSchedule: [
    { dueDate: '2026-12-22', amountPaise: 20000 }, { dueDate: '2026-12-01', amountPaise: 10025 },
  ] };
const order = { orderId: 'order_1', amountPaise: 1000, keyId: merchant.keyId, paidPaise: 9025, totalPaise: 30025, editVersion: 0 };
const inProgress = { ...invoice, testCheckout: { installment: order } };
const checkout = { razorpay_payment_id: 'pay_1', razorpay_order_id: order.orderId,
  razorpay_signature: crypto.createHmac('sha256', merchant.keySecret).update('order_1|pay_1').digest('hex') };

test('test checkout requires an isolated test merchant and never inherits subscription credentials', () => {
  const accounts = { [studio]: merchant };
  assert.deepEqual(merchantFor(studio, config(accounts)), merchant);
  assert.equal(merchantFor(other, config(accounts)), null);
  assert.equal(merchantFor('legacy', config({ legacy: merchant })), null);
  assert.deepEqual(merchantFor('legacy', config({ legacy: merchant }, { SAAS_ENABLED: 'false' })), merchant);
  for (const overrides of [
    { NODE_ENV: 'production' }, { NODE_ENV: undefined }, { STUDIO_INVOICE_RAZORPAY_TEST_ACCOUNTS: 'oops' },
    { RAZORPAY_KEY_ID: merchant.keyId }, { RAZORPAY_WEBHOOK_SECRET: merchant.webhookSecret },
    { RAZORPAY_KEY_SECRET: merchant.keySecret },
  ]) assert.equal(merchantFor(studio, config(accounts, overrides)), null);
  for (const patch of [{ keyId: 'rzp_live_key' }, { keySecret: '' }, { webhookSecret: merchant.keySecret }, { webhookSecret: null }]) {
    assert.equal(merchantFor(studio, config({ [studio]: { ...merchant, ...patch } })), null);
  }
  const independent = { keyId: 'rzp_test_other', keySecret: 'another', webhookSecret: 'another-hook' };
  for (const field of Object.keys(merchant)) {
    const duplicate = { ...independent, [field]: merchant[field] };
    assert.equal(merchantFor(studio, config({ ...accounts, [other]: duplicate })), null);
  }
});

test('invoice eligibility and paise calculation follow the public schedule and manual payments', async () => {
  assert.deepEqual(invoiceAmounts(invoice), { totalPaise: 30025, paidPaise: 9025, installment: 1000, balance: 21000 });
  assert.equal(invoiceAmounts({ ...invoice, advancePaid: 100.25 }).installment, 20000);
  assert.equal(invoiceAmounts({ ...invoice, paymentSchedule: invoice.paymentSchedule.slice(0, 1) }).installment, 21000);
  for (const patch of [
    { status: 'Paid' }, { status: 'Cancelled' }, { documentStatus: 'Draft' }, { currency: 'USD' },
    { clientLinkOptions: { showPayments: false } }, { linkRevokedAt: new Date() }, { linkExpiresAt: new Date(0) },
    { acceptedPaymentMethods: ['BANKING'] }, { advancePaid: -1 }, { advancePaid: invoice.total },
    { advancePaid: 1.001 }, { total: NaN }, { total: Infinity },
  ]) assert.equal(invoiceAmounts({ ...invoice, ...patch }), null);
  for (const amount of ['1000', 0, 20000, 1000.5, 21001]) {
    await assert.rejects(createOrder(invoice, merchant, amount), { status: 400 });
  }
  await assert.rejects(createOrder({ ...invoice, advancePaid: 300 }, merchant, 25), { status: 400 });
});

test('an active claim cannot be raced and a failed reservation can be retried safely', async t => {
  const claim = { ...order, reservation: 'previous', orderId: undefined, startedAt: new Date() };
  const pending = { ...invoice, testCheckout: { installment: claim } };
  const writes = t.mock.method(Invoice, 'updateOne', async () => ({ matchedCount: 1 }));
  const requests = t.mock.method(global, 'fetch', async (_url, options) => {
    const body = JSON.parse(options.body);
    return Response.json({ ...body, id: 'order_2', status: 'created', amount: body.amount + 1 });
  });
  await assert.rejects(createOrder(pending, merchant, 1000), { status: 409 });
  assert.equal(writes.mock.callCount(), 0);
  assert.equal(requests.mock.callCount(), 0);
  claim.startedAt = new Date(0);
  await assert.rejects(createOrder(pending, merchant, 1000), { status: 502 });
  const [reserve, release] = writes.mock.calls.map(call => call.arguments);
  assert.equal(reserve[0]['testCheckout.installment.reservation'], 'previous');
  assert.equal(release[0]['testCheckout.installment.reservation'], reserve[1].$set['testCheckout.installment'].reservation);
  assert.equal(release[0]['testCheckout.installment.orderId'], null);
  assert.ok(release[1].$unset);
});

test('mismatches, stale versions and refunds never credit an invoice', async t => {
  const payment = { id: 'pay_1', order_id: 'order_1', method: 'upi', amount: 1000, captured: true,
    status: 'captured', currency: 'INR', amount_refunded: 0 };
  let response;
  const requests = t.mock.method(global, 'fetch', async () => Response.json(response));
  const writes = t.mock.method(Invoice, 'updateOne', async () => assert.fail('Unexpected receipt'));
  for (const fields of [{ razorpay_signature: 'bad' }, { razorpay_payment_id: 'pay_2' }, { razorpay_order_id: 'order_2' }]) {
    await assert.rejects(verify(inProgress, merchant, { ...checkout, ...fields }), { status: 400 });
  }
  for (const fields of [{ editVersion: 1 }, { advancePaid: 91 }, { status: 'Cancelled' }]) {
    await assert.rejects(verify({ ...inProgress, ...fields }, merchant, checkout), { status: 409 });
  }
  assert.equal(requests.mock.callCount(), 0);
  for (const patch of [{ order_id: 'order_2' }, { id: 'pay_2' }, { amount: 999 }, { currency: 'USD' },
    { method: 'card' }, { status: 'failed' }, { captured: false }, { amount_refunded: 1 }, { refund_status: 'partial' }]) {
    response = { ...payment, ...patch };
    await assert.rejects(verify(inProgress, merchant, checkout), { status: 400 });
  }
  assert.equal(writes.mock.callCount(), 0);
});
