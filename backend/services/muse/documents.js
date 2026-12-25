'use strict';

const { object, text, nonblank, choice, id, day, paging, page, checkedId, ref, fields, array, error, listOutput } = require('./fields');
const { validDay } = require('../../utils/calendarDateRange');
const { singleAddress } = require('../studioMailer');
const { review } = require('./documentReview');

const quotes = '/api/studio/quotations';
const invoices = '/api/invoices';
const byId = object({ id }, ['id']);
const integer = (minimum, maximum) => ({ type: 'integer', minimum, maximum });
const items = {
  type: 'array', minItems: 1, maxItems: 40,
  items: object({
    title: nonblank(240), description: text(4000), quantity: integer(1, 1000), unitPricePaise: integer(0, 1e9),
  }, ['title', 'quantity', 'unitPricePaise']),
};
const details = { title: nonblank(160), items, notes: text(8000), terms: text(8000), taxRateBps: integer(0, 10000) };
const quoteDetails = { ...details, validUntil: day };
const invoiceDetails = { ...details, dueDate: day };
const client = { clientName: nonblank(120), clientEmail: { ...nonblank(254), pattern: "^[a-zA-Z0-9._%+'-]+@[a-zA-Z0-9-]+(?:\\.[a-zA-Z0-9-]+)+$" }, leadId: id, contactId: id, projectId: id };
const required = ['clientName', 'clientEmail', 'title', 'items'];
const cursor = { ...text(512), pattern: '^[a-zA-Z0-9_-]+$' };
const units = 'Use YYYY-MM-DD dates, integer unitPricePaise (100 = INR 1) and taxRateBps (1800 = 18%).';
const sendOutput = 'Owner approval required. Only sent means the mail server accepted the message. Check history before retrying any other result.';

function plain(value) {
  if (typeof value !== 'string' || /(?:\/\/|www\.|\/(?:invoice|quote|project)\/|[\x00-\x08\x0b-\x1f\x7f])/i.test(value))
    throw error('Use plain document text without links or control characters.');
  return value.trim();
}
function edits(input, allowed) {
  const body = {};
  for (const [key, schema] of Object.entries(allowed)) {
    if (!Object.hasOwn(input, key)) continue;
    const value = input[key];
    if (schema === day && !validDay(value)) throw error('Check the document date.');
    if (key === 'items') {
      body.items = value.map(item => ({
        title: plain(item.title), ...(item.description && { description: plain(item.description) }),
        quantity: item.quantity, unitPricePaise: item.unitPricePaise,
      }));
    } else body[key] = typeof value === 'string' ? plain(value) : value;
  }
  if (!Object.keys(body).length) throw error('Specify at least one draft field to change.');
  return body;
}
function createDraft(input, quote) {
  if (!singleAddress(input.clientEmail)) throw error('A single client email is required.');
  if (/[\r\n]/.test(input.clientName)) throw error('Use one line for the client name.');
  return {
    ...edits(input, quote ? quoteDetails : invoiceDetails),
    clientName: plain(input.clientName), [quote ? 'email' : 'clientEmail']: input.clientEmail,
    ...(input.leadId && { [quote ? 'lead' : 'leadId']: checkedId(input.leadId) }),
    ...(input.contactId && { contactId: checkedId(input.contactId) }),
    ...(input.projectId && { studioProjectId: checkedId(input.projectId) }),
  };
}
const links = row => ({
  contactId: ref(row.contactId), projectId: ref(row.studioProjectId), leadId: ref(row.leadId ?? row.lead),
});
function lines(row) {
  return array(row.items).slice(0, 40).map(item => fields(item, 'title description quantity unitPricePaise', 4000));
}
function quoteSummary(row) {
  return {
    id: ref(row), ...links(row), invoiceId: ref(row.invoiceId), currency: 'INR',
    ...fields(row, 'clientName email title documentNumber status issueDate validUntil totalPaise revision'),
  };
}
function quote(row) {
  return {
    ...quoteSummary(row), ...fields(row, 'notes terms discountPaise subtotalPaise taxRateBps taxPaise expiryEnabled autoCreateInvoice', 8000),
    items: lines(row),
  };
}
function invoiceSummary(row) {
  return { id: ref(row), ...fields(row, 'clientName title documentNumber documentStatus invoiceDate total currency') };
}
function invoice(row) {
  return {
    ...invoiceSummary(row), ...links(row), quoteId: ref(row.sourceQuotation),
    ...fields(row, 'clientEmail dueDate notes terms discount taxRateBps taxAmount extraCharges advancePaid status editVersion', 8000),
    items: lines(row), installments: array(row.paymentSchedule).slice(0, 20).map(item => fields(item, 'label amountPaise dueDate')),
    deliveries: array(row.deliveries).slice(-5).map(item => fields(item, 'sentAt channel state')),
  };
}
const statuses = ['sent', 'queued', 'processing', 'cancelled', 'failed', 'unknown'];
const deliveryStatus = status => statuses.includes(status) ? status : 'unknown';

module.exports = [
  {
    name: 'list_quotes', access: 'read',
    summary: 'Find quotes by number, client, title, status or lead. Results are most recently updated first.',
    input: object({ ...paging, status: choice('Draft', 'Sent', 'Accepted', 'Declined', 'Cancelled', 'Archived'), leadId: id }),
    route: () => ({ method: 'GET', path: quotes }),
    project: (rows, input = {}) => page(rows, input, quoteSummary, 'documentNumber clientName email title', row =>
      (!input.status || input.status === row.status) && (!input.leadId || checkedId(input.leadId) === row.leadId)),
    output: 'IDs, clients, totals in paise, validity, status and revision. ' + listOutput,
  },
  {
    name: 'get_quote', access: 'read', summary: 'Review the current client preview and revision of a quote.',
    input: byId, route: input => ({ method: 'GET', path: quotes + '/' + checkedId(input.id) + '/preview' }),
    project: quote, output: 'Quote number, client name, revision, line items and totals in paise, dates, terms and status.',
  },
  {
    name: 'create_quote_draft', access: 'write',
    summary: 'Create an unsent quote with studio defaults. Match linked client email. Reminders, automatic invoicing and task creation are off. ' + units,
    input: object({ ...client, ...quoteDetails }, required),
    route: input => ({ method: 'POST', path: quotes, body: {
      ...createDraft(input, true), status: 'Draft', autoCreateInvoice: false, autoCreateDeliveryTasks: false, remindersEnabled: false,
    } }),
    project: quote, output: 'Saved draft ID, number, revision, client, dates, items, total in paise and terms.',
  },
  {
    name: 'update_quote_draft', access: 'write',
    summary: 'Edit an unsent draft using its current revision. Supply only changed fields. Items replace all lines. ' + units,
    input: object({ id, revision: integer(1, Number.MAX_SAFE_INTEGER), ...quoteDetails }, ['id', 'revision']),
    route: input => ({ method: 'PUT', path: quotes + '/' + checkedId(input.id), body: { ...edits(input, quoteDetails), revision: input.revision } }),
    project: quote, output: 'Updated draft with its new revision and total in paise.',
  },
  {
    name: 'send_quote', access: 'send',
    summary: 'Request owner approval to email an unsent quote to its saved client using the studio message.',
    input: byId, review: input => review('quote', checkedId(input.id)),
    route: (input, key) => ({ method: 'POST', path: quotes + '/' + checkedId(input.id) + '/email', body: { idempotencyKey: key } }),
    project: data => ({ status: deliveryStatus(data.delivery?.status) }), output: sendOutput,
  },
  {
    name: 'list_invoices', access: 'read',
    summary: 'Search the invoice register by client, number or title. For the next page, repeat filters with the returned cursor.',
    input: object({
      search: paging.search, filter: choice('all', 'outstanding', 'overdue', 'today', 'upcoming', 'unscheduled', 'paid', 'draft'),
      sort: choice('overdue', 'due', 'newest', 'balance'), cursor,
    }),
    route: ({ search, filter, sort, cursor }) => ({ method: 'GET', path: invoices + '/register', query: {
      ...(search && { q: search }), ...(filter && { filter }), ...(sort && { sort }), ...(cursor && { cursor }),
    } }),
    project: data => ({
      ...fields(data, 'matched'), nextCursor: typeof data.nextCursor === 'string' && /^[a-zA-Z0-9_-]{1,512}$/.test(data.nextCursor) ? data.nextCursor : null,
      items: array(data.rows).slice(0, 50).map(row => ({
        ...invoiceSummary(row.invoice), ...fields(row, 'documentStatus paymentStatus balance daysOverdue state'),
        nextDue: row.nextDue ? fields(row.nextDue, 'label amountPaise dueDate') : null,
      })),
    }),
    output: 'Up to 50 items with IDs, clients, status, totals and balance in INR, due amounts in paise, matched count and nextCursor.',
  },
  {
    name: 'get_invoice', access: 'read', summary: 'Review invoice details, installments and recent delivery states.',
    input: byId, route: input => ({ method: 'GET', path: invoices + '/' + checkedId(input.id) }),
    project: invoice, output: 'Invoice and editVersion, client, totals in INR, line prices and installment amounts in paise, terms, status and recent deliveries.',
  },
  {
    name: 'create_invoice_draft', access: 'write',
    summary: 'Create an unsent standalone invoice using studio defaults with payment reminders off. ' + units,
    input: object({ ...client, ...invoiceDetails }, required),
    route: (input, key) => ({ method: 'POST', path: invoices, body: {
      ...createDraft(input, false), status: 'Pending', documentStatus: 'Draft', paymentReminders: false, creationKey: key,
    } }),
    project: invoice, output: 'Saved draft ID, number, client, editVersion, line items, totals in INR and payment dates.',
  },
  {
    name: 'update_invoice_draft', access: 'write',
    summary: 'Edit an unsent standalone invoice with its current editVersion. Supply only changes. Items replace all lines. ' + units,
    input: object({ id, editVersion: integer(0, Number.MAX_SAFE_INTEGER), ...invoiceDetails }, ['id', 'editVersion']),
    route: input => ({ method: 'PUT', path: invoices + '/' + checkedId(input.id), body: { ...edits(input, invoiceDetails), editVersion: input.editVersion } }),
    project: invoice, output: 'Updated invoice draft including the new editVersion, totals in INR and payment dates.',
  },
  {
    name: 'send_invoice', access: 'send',
    summary: 'Request owner approval to issue and email an unsent invoice to its saved client using the studio message.',
    input: byId, review: input => review('invoice', checkedId(input.id)),
    route: (input, key) => ({ method: 'POST', path: invoices + '/' + checkedId(input.id) + '/send', body: { requestId: key } }),
    project: data => {
      if (data.message === 'This invoice email was already sent') return { status: 'sent', alreadySent: true };
      return { status: data.message === 'Invoice email sent' ? 'sent' : 'unknown' };
    },
    output: sendOutput,
  },
];
