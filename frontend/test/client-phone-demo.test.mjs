import test from 'node:test';
import assert from 'node:assert/strict';
import { deliveries, instalments, sampleQuote, sampleSummary, services } from '../src/saas/clientPhoneSample.js';
import { eventWish } from '../src/utils/smartLinkWelcome.js';

test('the public gift has a wedding greeting and only fictional, offline project data', () => {
  assert.match(eventWish(sampleQuote.title), /wedding/);
  assert.match(sampleQuote.studio.name, /sample/i);
  const data = JSON.stringify({ sampleQuote, sampleSummary, instalments, services, deliveries });
  assert.doesNotMatch(data, /https?:|upi:|tel:|mailto:|token|paymentLink|@/i);
});

test('the sample quotation, invoice, payment schedule and overview agree', () => {
  const { quotation, invoice, payments } = sampleSummary;
  assert.equal(quotation.total, services.reduce((n, [, price]) => n + price, 0));
  assert.equal(invoice.total, quotation.total);
  assert.equal(invoice.balance, invoice.total - invoice.paid);
  assert.equal(invoice.total * 100, instalments.reduce((n, row) => n + row.amountPaise, 0));
  assert.equal(invoice.balance * 100, instalments.reduce((n, row) => n + row.remaining, 0));
  assert.deepEqual(instalments.map(row => row.state), ['Paid', 'Upcoming', 'Upcoming']);
  assert.equal(payments.next.amount * 100, instalments[1].remaining);
  assert.equal(payments.next.dueDate, instalments[1].dueDate);
});

test('the delivery screen and the progress indicator describe the same deliverables', () => {
  const { production } = sampleSummary;
  assert.equal(production.total, deliveries.length);
  assert.equal(production.completed, deliveries.filter(row => row.stage === 'Delivered').length);
  assert.equal(production.completionPercent, 25);
});
