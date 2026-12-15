const { test } = require('node:test');
const assert = require('node:assert/strict');
const Lead = require('../models/Lead');
const Project = require('../models/StudioProject');
const Contact = require('../models/StudioContact');
const Quotation = require('../models/Quotation');
const recovery = require('../services/studioRecovery');
const { deleteDraftQuote, restoreQuoteEnquiry } = require('../services/quoteDeletion');

const draft = { _id: 'draft', status: 'Draft', lead: 'enquiry', studioProjectId: 'project',
  contactId: 'client', documentNumber: 'Q-1', totalPaise: 40050, revision: 2 };
const summary = { _id: draft.lead, studioProjectId: draft.studioProjectId, status: 'New', paymentStatus: 'Unpaid',
  quotationId: draft._id, quotationNumber: draft.documentNumber, quotationStatus: 'Draft', totalAmount: 400.50 };
const options = { id: draft._id, actorId: 'actor', revision: 2 };
const session = {};

function prepare(t, { row = draft, lead = summary, others = [], linked, booked, matchedCount = 1 } = {}) {
  const writes = [];
  const query = value => ({ session(actual) {
    assert.equal(actual, session);
    return { lean: async () => value };
  } });
  const exists = present => ({ async session(actual) {
    assert.equal(actual, session);
    return present;
  } });
  t.mock.method(recovery, 'recoverableDelete', async ({ Model, actorId, filter, beforeDelete }) => {
    assert.equal(Model, Quotation);
    assert.equal(actorId, options.actorId);
    assert.equal(filter._id, draft._id);
    assert.equal(filter.revision, options.revision);
    assert.equal(filter.status, 'Draft');
    for (const key of ['shareToken', 'shareTokenHash', 'sharedAt', 'acceptedAt', 'invoiceId', 'archivedAt'])
      assert.equal(filter[key], null);
    await beforeDelete({ row, session });
    return row;
  });
  for (const name of ['Invoice', 'QuoteDelivery', 'ProjectMessage'])
    t.mock.method(require('../models/' + name), 'exists', filter => {
      assert.deepEqual(filter, name === 'Invoice' ? { sourceQuotation: draft._id } : { quotation: draft._id });
      return exists(name === linked);
    });
  t.mock.method(Lead, 'find', filter => {
    assert.deepEqual(filter, { quotationId: draft._id });
    return { limit: () => query([lead]) };
  });
  t.mock.method(Quotation, 'find', filter => {
    assert.deepEqual(filter, { _id: { $ne: draft._id }, lead: draft.lead, studioProjectId: draft.studioProjectId });
    return query(others);
  });
  t.mock.method(Project, 'exists', filter => exists(!booked && filter.status === 'Inquiry'));
  t.mock.method(Lead, 'updateOne', async (filter, update, opts) => {
    assert.equal(opts.session, session);
    assert.deepEqual(filter, { _id: lead._id, quotationId: lead.quotationId });
    writes.push(update.$set);
    return { matchedCount };
  });
  return writes;
}

test('deleting a linked draft clears its mirrored enquiry value and leaves the project in place', async t => {
  const writes = prepare(t);
  assert.equal(await deleteDraftQuote(options), draft);
  assert.deepEqual(writes, [{ quotationId: null, quotationStatus: '', quotationNumber: '', totalAmount: 0 }]);
});

test('the next authoritative quote supplies the enquiry summary', async t => {
  const writes = prepare(t, { others: [{ ...draft, _id: 'another' },
    { _id: 'sent', status: 'Sent', documentNumber: 'Q-2', totalPaise: 10055 }] });
  await deleteDraftQuote(options);
  assert.deepEqual(writes, [{ quotationId: 'sent', quotationStatus: 'Sent', quotationNumber: 'Q-2', totalAmount: 100.55 }]);
});

test('manual, booked, deposited and paid amounts survive quote deletion', async t => {
  for (const changes of [{ totalAmount: 200 }, { status: 'Converted' }, { depositAmount: 10 }, { paymentStatus: 'Paid' }, { quotationNumber: 'Q-2' }, { booked: true }])
    await t.test(JSON.stringify(changes), async t => {
      const writes = prepare(t, { lead: { ...summary, ...changes }, booked: changes.booked });
      await deleteDraftQuote(options);
      assert.deepEqual(writes, [{ quotationId: null, quotationStatus: '', quotationNumber: '' }]);
    });
});

test('outbound jobs, linked records and previously shared drafts cannot be deleted', async t => {
  for (const scenario of [{ linked: 'Invoice' }, { linked: 'QuoteDelivery' }, { linked: 'ProjectMessage' },
    { row: { ...draft, timeline: [{ kind: 'shared' }] } }, { row: { ...draft, history: [{ status: 'Sent' }] } },
    { lead: { ...summary, studioProjectId: 'other-project' } }])
    await t.test(scenario.linked || JSON.stringify(scenario.row?.timeline || scenario.row?.history || 'wrong project'), async t => {
      const writes = prepare(t, scenario);
      await assert.rejects(deleteDraftQuote(options), { status: 409 });
      assert.deepEqual(writes, []);
    });
});

test('a concurrent enquiry change aborts deletion', async t => {
  prepare(t, { matchedCount: 0 });
  await assert.rejects(deleteDraftQuote(options), { status: 409, message: /enquiry changed/ });
});

test('restore keeps a newer quotation and refuses stale client links', async t => {
  const writes = prepare(t);
  const project = { leadId: draft.lead, contactId: draft.contactId };
  t.mock.method(Contact, 'exists', () => ({ session: async () => true }));
  t.mock.method(Project, 'findById', () => ({ session: () => ({ lean: async () => project }) }));
  t.mock.method(Lead, 'findById', () => ({ session: () => ({ lean: async () => ({ ...summary, quotationId: 'newer' }) }) }));
  await restoreQuoteEnquiry(draft, session);
  project.contactId = 'different-client';
  await assert.rejects(restoreQuoteEnquiry(draft, session), { status: 409, message: /original project/ });
  assert.deepEqual(writes, []);
});
