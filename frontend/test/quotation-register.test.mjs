import assert from 'node:assert/strict';
import test from 'node:test';
import { buildQuotationRegister, quoteDateOnly, quoteDeadlineDay, quoteReference } from '../src/admin/utils/quotationRegister.js';

const now = Date.parse('2026-12-05T12:00:00Z');
const build = (quotes, options) => buildQuotationRegister(quotes, { now, ...options });
const ids = ({ rows }) => rows.map(({ quote }) => quote._id);

const draft = { _id: 'draft-a', title: 'Wedding collection', clientName: 'Zoë & Amir', status: 'Draft', updatedAt: '2026-12-05', totalPaise: 25000 };
const open = { _id: 'open-one', documentNumber: 'QT-0042', status: 'Sent', validUntil: '2026-12-06', updatedAt: '2026-12-04', totalPaise: 90000 };
const expired = { _id: 'older', documentNumber: 'QT-0018', status: 'Sent', validUntil: '2026-12-01', updatedAt: '2026-12-01' };
const accepted = { _id: 'accepted', status: 'Accepted', expiryEnabled: false, validUntil: '2026-11-21', createdAt: '2026-12-02', totalPaise: 0 };
const quotes = [accepted, expired, draft, open];

test('quotation register counts the server lifecycle statuses with Sent shown as Open and elapsed dates shown as Expired', () => {
  const result = build(quotes, { status: 'Open' });
  assert.deepEqual(result.rows, [{ quote: open, status: 'Open' }]);
  assert.deepEqual(result.counts, { All: 4, Draft: 1, Open: 1, Accepted: 1, Expired: 1, Declined: 0, Cancelled: 0, Archived: 0 });
  assert.deepEqual(ids(build(quotes, { status: 'Expired' })), ['older']);
  assert.deepEqual(ids(build(quotes, { status: 'Accepted' })), ['accepted']);
});

test('quotation search matches relaxed client/title spelling and the displayed legacy reference', () => {
  assert.deepEqual(ids(build(quotes, { query: ' zoe &  amir ' })), ['draft-a']);
  assert.deepEqual(ids(build(quotes, { query: 'COLLECTION' })), ['draft-a']);
  assert.deepEqual(ids(build(quotes, { query: 'QT-0042' })), ['open-one']);
  assert.deepEqual(ids(build(quotes, { query: quoteReference(draft) })), ['draft-a']);
  assert.deepEqual(ids(build(quotes, { query: 'QT-0042', status: 'Draft' })), []);
});

test('quotation sort respects current update order, acceptance deadlines and amounts without changing the API array', () => {
  assert.deepEqual(ids(build(quotes)), ['draft-a', 'open-one', 'accepted', 'older']);
  assert.deepEqual(ids(build(quotes, { sort: 'deadline' })), ['older', 'open-one', 'draft-a', 'accepted']);
  assert.deepEqual(ids(build(quotes, { sort: 'amount' })), ['open-one', 'draft-a', 'accepted', 'older']);
  assert.deepEqual(quotes, [accepted, expired, draft, open]);
});

test('quotation display normalizes absent and invalid legacy dates without using the viewing timezone', () => {
  assert.equal(quoteDateOnly('bad date'), '');
  assert.equal(quoteDateOnly(null), '');
  assert.equal(quoteDeadlineDay(accepted), '');
  assert.equal(quoteDeadlineDay({ validUntil: '2026-12-06T00:00:00.000Z' }), '2026-12-06');
});
