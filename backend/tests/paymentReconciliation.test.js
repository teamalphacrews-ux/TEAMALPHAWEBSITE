const test = require('node:test');
const assert = require('node:assert/strict');
const { matchPayments, canRemindInvoice, reconcilePayment } = require('../services/paymentReconciliation');
const { invoiceFromQuote } = require('../utils/quoteLifecycle');
const { quotation } = require('../utils/studioRecords');

const lead = { _id: 'lead-1', name: 'Example couple', status: 'Converted', totalAmount: 150000, paymentStatus: 'Unpaid',
  studioProjectId: 'job-1', contactId: 'contact-1' };
const quoted = quotation({ clientName: lead.name, email: 'example@example.test', title: 'Wedding collection',
  items: ['Photography', 'Film', 'Album'].map((title, i) => ({ title, quantity: 1, unitPricePaise: [8000000, 5000000, 2000000][i] })) });
const invoice = { ...invoiceFromQuote({ ...quoted, acceptedAt: '2026-10-11' }, {
  billingDefaults: { paymentScheduleEnabled: true, paymentMilestones: [
    { label: 'Requested advance', percent: 30, offsetDays: 0 }, { label: 'Before delivery', percent: 70, offsetDays: 20 },
  ] },
}), _id: 'invoice-1', leadId: lead._id, studioProjectId: lead.studioProjectId, documentStatus: 'Sent' };

test('₹45,000 requested is never a receipt on a ₹1,50,000 quote, or an extra charge on conversion', () => {
  assert.equal(invoice.total, 150000);
  assert.equal(invoice.paymentSchedule[0].amountPaise, 4500000);
  const [empty] = matchPayments([lead], [invoice], []);
  assert.equal(empty.invoicePaid, 0);
  assert.equal(empty.bookingPaid, 0);
  assert.equal(empty.total, 15000000);
  const paid = { ...lead, paymentStatus: 'Deposit Paid', depositAmount: 45000 };
  assert.equal(matchPayments([paid], [invoice], [])[0].mismatch, true);
  const [row] = matchPayments([paid], [{ ...invoice, advancePaid: 45000 }], [
    { type: 'income', status: 'Received', amount: 45000, paymentInvoiceId: invoice._id, paymentBookingId: lead._id },
  ]);
  assert.equal(row.ledgerPaid, 4500000);
  assert.equal(row.total - row.invoicePaid, 10500000);
  assert.equal(row.total - row.bookingPaid, 10500000);
  assert.equal(row.mismatch, false);
  assert.equal(row.margin, undefined);
});

test('mixed project, client, invoice, currency and ledger links prevent unsafe merges', () => {
  for (const patch of [{ leadId: 'other' }, { contactId: 'other' }, { studioProjectId: 'other' },
    { total: 149999 }, { currency: 'USD' }, { advancePaid: -1 }, { paymentSchedule: [] }]) {
    assert.ok(matchPayments([lead], [{ ...invoice, ...patch }], [])[0].issue);
  }
  assert.ok(matchPayments([lead], [invoice, { ...invoice, _id: 'invoice-2' }], [])[0].issue);
  const ambiguous = matchPayments([lead, { ...lead, _id: 'other' }], [{ ...invoice, leadId: null }], [], true);
  assert.equal(ambiguous.length, 2);
  assert.ok(ambiguous.every(item => item.issue && !item.margin && !item.version));
  assert.equal(matchPayments([lead], [invoice, { ...invoice, _id: 'other', documentStatus: 'Draft' }], [])[0].issue, undefined);
  assert.equal(matchPayments([lead], [{ ...invoice, status: 'Cancelled' }], []).length, 0);
  assert.equal(matchPayments([lead], [{ ...invoice, leadId: null }], [])[0].invoiceId, invoice._id);
  assert.ok(matchPayments([lead], [invoice], [{ paymentBookingId: lead._id, paymentInvoiceId: 'other' }])[0].issue);
  assert.equal(matchPayments([lead], [{ ...invoice, studioProjectId: null, leadId: null }], []).length, 0);
});

test('contribution excludes income, output tax, overhead and other jobs, includes pending costs', () => {
  const expense = { type: 'expense', amount: 50000, status: 'Paid', studioProjectId: lead.studioProjectId };
  const entries = [expense, { ...expense, status: 'Pending', amount: 35000 }, { ...expense, type: 'income', status: 'Received' },
    { ...expense, studioProjectId: 'job-2' }, { ...expense, studioProjectId: null }];
  const [row] = matchPayments([lead], [invoice], entries, true);
  assert.deepEqual(row.margin, { projectId: lead.studioProjectId, paid: 5000000, pending: 3500000, net: 6500000, count: 2, tax: 0 });
  assert.equal(matchPayments([lead], [{ ...invoice, taxAmount: 500.01 }], entries, true)[0].margin.net, 6449999);
});

test('reminders only run on outstanding valid installments with exact paise', async () => {
  const small = { total: 0.30, advancePaid: 0.29, status: 'Pending', documentStatus: 'Sent', paymentScheduleEnabled: true,
    paymentSchedule: [{ amountPaise: 29, dueDate: '2026-12-01' }, { amountPaise: 1, dueDate: '2026-12-02' }] };
  assert.ok(await canRemindInvoice(small));
  for (const patch of [{ advancePaid: 0.30 }, { paymentSchedule: [small.paymentSchedule[0]] }, { total: 0.301 },
    { currency: 'USD' }, { status: 'Paid' }, { documentStatus: 'Draft' }, { paymentSchedule: [...small.paymentSchedule].reverse() }]) {
    assert.equal(await canRemindInvoice({ ...small, ...patch }), false);
  }
});
test('malformed or unconfirmed receipts cannot start a write', async () => {
  const valid = { invoiceId: 'a'.repeat(24), ledger: 'post', date: '2026-12-23', paidPaise: 1, version: '0', verified: true, newReceipt: true };
  for (const invalid of [{ verified: false }, { paidPaise: 0.1 }, { paidPaise: -1 }, { newReceipt: false }, { date: '2026-11-31' },
    { ledger: 'link', entryId: 'a'.repeat(24), entryUpdatedAt: { $gt: 0 } }]) {
    await assert.rejects(reconcilePayment('b'.repeat(24), { ...valid, ...invalid }, 'test'), { status: 400 });
  }
});
