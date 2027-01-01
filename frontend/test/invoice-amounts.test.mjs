import test from 'node:test';
import assert from 'node:assert/strict';
import { invoicePayment } from '../src/admin/components/operations/invoicePayment.js';

test('invoice balance uses actual receipts in whole paise, independent of requested instalments', () => {
  const draft = { status: 'Pending', paymentSchedule: [{ amount: 45000 }] };
  const total = 15000000;
  assert.deepEqual(invoicePayment(draft, total), { balancePaise: total, error: '' });
  assert.deepEqual(invoicePayment({ ...draft, advancePaid: 45000 }, total), { balancePaise: 10500000, error: '' });
  assert.deepEqual(invoicePayment({ advancePaid: 0.29 }, 30), { balancePaise: 1, error: '' });
  assert.deepEqual(invoicePayment({ advancePaid: 0.1 }, 30), { balancePaise: 20, error: '' });
  assert.deepEqual(invoicePayment({ advancePaid: 150000 }, total), { balancePaise: 0, error: '' });
  assert.deepEqual(invoicePayment({}, 0), { balancePaise: 0, error: '' });
});

test('settled invoices preserve their zero balance without hiding invalid receipts', () => {
  assert.deepEqual(invoicePayment({ status: 'Paid', advancePaid: 45000 }, 15000000), { balancePaise: 0, error: '' });
  for (const status of ['Pending', 'Paid']) {
    for (const [advancePaid, message] of [
      [-100, /zero or a positive/],
      [NaN, /zero or a positive/],
      [Infinity, /zero or a positive/],
      [45000.001, /two decimal places/],
      [150000.01, /cannot exceed the total/],
      [160000, /cannot exceed the total/],
    ]) {
      const { balancePaise, error } = invoicePayment({ status, advancePaid }, 15000000);
      assert.equal(balancePaise, null);
      assert.match(error, message);
    }
  }
});

test('the invoice balance remains unavailable while the total is invalid', () => {
  for (const total of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    const result = invoicePayment({ advancePaid: 0 }, total);
    assert.equal(result.balancePaise, null);
    assert.match(result.error, /invoice items/);
  }
});
