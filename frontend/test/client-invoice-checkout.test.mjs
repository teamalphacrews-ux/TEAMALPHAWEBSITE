import test from 'node:test';
import assert from 'node:assert/strict';
import { createInvoiceCheckout } from '../src/utils/clientInvoiceCheckout.js';
import { paymentOptions, upiAppLinks } from '../src/utils/clientPayment.js';

const invoice = {
  documentStatus: 'Sent', status: 'Pending', currency: 'INR', total: 1000, advancePaid: 100,
  documentNumber: 'INV-123', studio: { name: 'Example Studio' }, acceptedPaymentMethods: ['UPI'],
  paymentScheduleEnabled: true, paymentSchedule: [
    { amountPaise: 25000, dueDate: '2026-12-10' },
    { amountPaise: 75000, dueDate: '2026-12-15' },
  ], razorpayTest: true,
};
const order = { keyId: 'rzp_test_example', orderId: 'order_example', amountPaise: 15000, currency: 'INR', testMode: true };
const receipt = { razorpay_payment_id: 'pay_example', razorpay_order_id: 'order_example', razorpay_signature: 'a'.repeat(64) };
const publicInvoice = '/api/public-invoices/opaque-link';
const smartLink = '/api/quotes/another-link';

test('test checkout requires both a public client context and an eligible server-issued invoice', () => {
  assert.equal(paymentOptions(invoice).available, false);
  for (const change of [
    { razorpayTest: undefined }, { razorpayTest: 'true' }, { currency: 'USD' }, { status: 'Paid' },
    { status: 'Cancelled' }, { documentStatus: 'Draft' }, { acceptedPaymentMethods: ['BANKING'] },
  ]) {
    assert.equal(paymentOptions({ ...invoice, ...change }, { allowCheckout: true }).available, false);
  }
  for (const method of ['UPI', 'G-pay']) {
    const eligible = { ...invoice, acceptedPaymentMethods: [method] };
    const next = paymentOptions(eligible, { allowCheckout: true });
    assert.equal(next.razorpayTest, true);
    assert.equal(next.amountPaise, 15000);
    assert.equal(next.canChooseBalance, true);
    const full = paymentOptions(eligible, { allowCheckout: true, fullBalance: true });
    assert.equal(full.razorpayTest, true);
    assert.equal(full.amountPaise, 90000);
    assert.equal(paymentOptions(eligible, { allowCheckout: true, amountPaise: 75000 }).available, false);
  }
});

test('manual transfer details survive alongside checkout and use the same selected amount', () => {
  const both = { ...invoice, acceptedPaymentMethods: ['UPI', 'BANKING'], studio: { ...invoice.studio, upiId: 'example@bank', bankDetails: 'Saved bank instructions' } };
  for (const [selection, amount, gateway] of [[{}, '150.00', true], [{ fullBalance: true }, '900.00', true], [{ amountPaise: 75000 }, '750.00', false]]) {
    const options = paymentOptions(both, { allowCheckout: true, ...selection });
    assert.equal(new URL(options.upiUrl).searchParams.get('am'), amount);
    assert.equal(options.bankDetails, both.studio.bankDetails);
    assert.equal(options.razorpayTest, gateway);
  }
});

test('a sub-rupee instalment keeps its exact direct amount and permits only a full-balance test', () => {
  const small = { ...invoice, advancePaid: 249.99, studio: { ...invoice.studio, upiId: 'example@bank' } };
  const next = paymentOptions(small, { allowCheckout: true });
  assert.equal(next.razorpayTest, false);
  assert.equal(next.canChooseBalance, true);
  assert.equal(new URL(next.upiUrl).searchParams.get('am'), '0.01');
  const full = paymentOptions(small, { allowCheckout: true, fullBalance: true });
  assert.equal(full.razorpayTest, true);
  assert.equal(full.amountPaise, 75001);
  const almostPaid = paymentOptions({ ...small, advancePaid: 999.99 }, { allowCheckout: true });
  assert.equal(almostPaid.razorpayTest, false);
  assert.equal(almostPaid.canChooseBalance, false);
  assert.equal(almostPaid.amountPaise, 1);
});

test('a later instalment with an identical amount cannot launch checkout for the first row', () => {
  const equal = { ...invoice, advancePaid: 0, paymentSchedule: invoice.paymentSchedule.map(row => ({ ...row, amountPaise: 50000 })) };
  const selection = { allowCheckout: true, amountPaise: 50000 };
  assert.equal(paymentOptions(equal, { ...selection, rowNumber: 1 }).razorpayTest, true);
  assert.equal(paymentOptions(equal, { ...selection, rowNumber: 2 }).razorpayTest, false);
});

test('a refreshed schedule disables every method on an already credited or changed row', () => {
  const selection = { allowCheckout: true, amountPaise: 15000, rowNumber: 1 };
  const saved = { ...invoice, acceptedPaymentMethods: ['UPI', 'BANKING'], studio: {
    ...invoice.studio, upiId: 'example@bank', bankDetails: 'Fixture account',
  } };
  assert.ok(paymentOptions(saved, selection).upiUrl);
  for (const advancePaid of [101, 250]) {
    const options = paymentOptions({ ...saved, advancePaid }, selection);
    assert.equal(options.reason, 'instalment_changed');
    assert.equal(options.available, false);
    assert.equal(options.upiUrl, '');
    assert.equal(options.bankDetails, '');
  }
});

test('iOS app choices and Android chooser share validated UPI fields and owner previews cannot launch', () => {
  const { upiUrl } = paymentOptions({ ...invoice, studio: { name: 'A & B Studio', upiId: 'example@bank' } });
  const query = upiUrl.slice('upi://pay?'.length);
  assert.match(query, /pn=A%20%26%20B%20Studio&am=150.00/);
  for (const device of [{ userAgent: 'iPhone' }, { userAgent: 'iPad' }, { platform: 'MacIntel', maxTouchPoints: 5 }]) {
    assert.deepEqual(upiAppLinks(upiUrl, { device }), [
      { label: 'PhonePe', url: 'phonepe://upi/pay?' + query },
      { label: 'Google Pay', url: 'gpay://upi/pay?' + query },
    ]);
    assert.deepEqual(upiAppLinks(upiUrl, { device, preview: true }), []);
    assert.deepEqual(upiAppLinks('https://example.test/', { device }), []);
    assert.deepEqual(upiAppLinks('', { device }), []);
  }
  const android = { userAgent: 'Android 16' };
  assert.deepEqual(upiAppLinks(upiUrl, { device: android }), [{ label: 'Pay with UPI', url: upiUrl }]);
  assert.deepEqual(upiAppLinks(upiUrl, { device: android, preview: true }), []);
});

function harness({ endpoint = publicInvoice, serverOrder = order, interaction, verify } = {}) {
  const requests = [], states = [], opened = [], refreshed = [];
  class MockCheckout {
    constructor(options) { this.options = options; }
    on(event, callback) { if (event === 'payment.failed') this.fail = callback; }
    open() {
      opened.push(this.options);
      if (interaction) interaction(this);
      else {
        this.options.handler({ ...receipt, other: 'never forward' });
        this.options.modal.ondismiss();
      }
    }
  }
  const gateway = createInvoiceCheckout({
    endpoint, payee: invoice.studio.name, loadCheckout: async () => MockCheckout,
    post: async (url, body) => {
      requests.push({ url, body });
      if (url.endsWith('/order')) return serverOrder;
      return verify ? verify() : { status: 'verified' };
    },
    onState: state => states.push(state.status),
    onVerified: () => refreshed.push(true),
  });
  return { gateway, requests, states, opened, refreshed };
}

for (const endpoint of [publicInvoice, smartLink]) {
  test('one verified test order refreshes once despite repeated clicks or checkout dismissal on ' + endpoint, async () => {
    const { gateway, opened, requests, states, refreshed } = harness({ endpoint });
    await Promise.all([gateway.run(15000), gateway.run(15000)]);
    await gateway.run(15000);
    assert.deepEqual(states, ['starting', 'open', 'verifying', 'verified']);
    assert.equal(refreshed.length, 1);
    assert.equal(opened.length, 1);
    assert.equal(opened[0].key, order.keyId);
    assert.equal(opened[0].name, invoice.studio.name);
    assert.equal(opened[0].order_id, order.orderId);
    assert.equal(opened[0].amount, order.amountPaise);
    assert.equal(opened[0].currency, 'INR');
    assert.deepEqual(opened[0].config.display.blocks.upi.instruments, [{ method: 'upi' }]);
    assert.equal(opened[0].config.display.preferences.show_default_blocks, false);
    assert.equal(JSON.stringify(opened).includes(endpoint), false);
    assert.deepEqual(requests, [
      { url: endpoint + '/payments/order', body: { amountPaise: 15000 } },
      { url: endpoint + '/payments/verify', body: receipt },
    ]);
  });
}

test('live keys, malformed orders, changed currency or amount never open checkout', async () => {
  for (const change of [{ keyId: 'rzp_live_example' }, { testMode: false }, { currency: 'USD' }, { amountPaise: 15001 }, { orderId: '' }]) {
    const { gateway, opened, states, refreshed } = harness({ serverOrder: { ...order, ...change } });
    await gateway.run(15000);
    assert.equal(states.at(-1), 'failed');
    assert.equal(opened.length, 0);
    assert.equal(refreshed.length, 0);
  }
});

test('cancel, failed payment and mismatched callback cannot confirm an invoice', async () => {
  for (const [interaction, expected] of [
    [checkout => checkout.options.modal.ondismiss(), 'cancelled'],
    [checkout => checkout.fail(), 'failed'],
    [checkout => checkout.options.handler({ ...receipt, razorpay_order_id: 'order_wrong' }), 'failed'],
    [checkout => checkout.options.handler({ ...receipt, razorpay_signature: '' }), 'failed'],
  ]) {
    const { gateway, requests, states, refreshed } = harness({ interaction });
    await gateway.run(15000);
    assert.equal(states.at(-1), expected);
    assert.equal(requests.length, 1);
    assert.equal(gateway.busy, false);
    assert.equal(refreshed.length, 0);
  }
});

test('pending and disconnected verification retries reuse the proof, without new orders or false success', async () => {
  let checks = 0;
  const { gateway, requests, opened, states, refreshed } = harness({ verify: () => {
    checks++;
    if (checks === 1) throw new Error('network interrupted');
    return { status: checks === 2 ? 'pending' : 'verified' };
  } });
  for (let index = 0; index < 2; index++) {
    await gateway.run(15000);
    assert.equal(states.at(-1), 'pending');
    assert.equal(refreshed.length, 0);
  }
  await gateway.run(15000);
  assert.equal(states.at(-1), 'verified');
  assert.equal(opened.length, 1);
  assert.equal(refreshed.length, 1);
  assert.deepEqual(requests.slice(1).map(request => request.body), [receipt, receipt, receipt]);
});

test('a rejected verification never retries as a fresh payment or reports success', async () => {
  for (const status of [400, 404, 409]) {
    const { gateway, requests, states, refreshed } = harness({ verify: () => {
      throw Object.assign(new Error('Rejected'), { response: { status } });
    } });
    await gateway.run(15000);
    await gateway.run(15000);
    assert.equal(states.at(-1), 'unverified');
    assert.equal(refreshed.length, 0);
    assert.equal(requests.length, 2);
  }
});

test('closing a link during script loading cancels checkout before creating an order', async () => {
  const { gateway, requests, opened } = harness();
  const task = gateway.run(15000);
  gateway.dispose();
  await task;
  assert.equal(requests.length, 0);
  assert.equal(opened.length, 0);
});

test('automatic capture checks reuse the signed test receipt and stop after verification', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let count = 0;
  const { gateway, states, requests, refreshed } = harness({ verify: () => {
    if (++count === 1) throw new Error('offline');
    return { status: count === 2 ? 'pending' : 'verified' };
  } });
  await gateway.run(15000);
  assert.equal(states.at(-1), 'pending');
  for (const delay of [2000, 5000, 60000]) {
    t.mock.timers.tick(delay);
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(states.at(-1), 'verified');
  assert.equal(refreshed.length, 1);
  assert.equal(requests.length, 4);
  assert.deepEqual(requests.slice(1), Array(3).fill({ url: publicInvoice + '/payments/verify', body: receipt }));
});

test('limited retries leave manual recheck available and disposal cancels timers', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const cancel of [true, false]) {
    const { gateway, requests, refreshed, states } = harness({ verify: () => ({ status: 'pending' }) });
    await gateway.run(15000);
    if (cancel) gateway.dispose();
    for (let index = 0; index < 6; index++) {
      t.mock.timers.tick(60000);
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.equal(requests.length, cancel ? 2 : 5);
    await gateway.run(90000);
    assert.equal(requests.length, cancel ? 2 : 6);
    assert.deepEqual(requests.at(-1).body, receipt);
    assert.equal(refreshed.length, 0);
    assert.equal(states.at(-1), 'pending');
  }
});
