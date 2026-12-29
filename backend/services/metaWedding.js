'use strict';

// Only the isolated Meta simulator creates this fixture. There is deliberately
// no Mongo connection, external checkout, SMS or live Smart Link in this module.
// The caller commits these changes together with the outbox in one transaction.
const { randomBytes } = require('node:crypto');
const { quotation, bookingPayment } = require('../utils/studioRecords');
const { quoteDefaults, linkIsActive, addDays } = require('../utils/documentDefaults');
const { expired, invoiceFromQuote, tokenHash } = require('../utils/quoteLifecycle');
const { basisPointAmount } = require('../utils/paise');
const { eventFields } = require('../utils/studioCalendar');
const { extract, mergeFacts, availability, question } = require('./metaWeddingIntake');

const id = () => randomBytes(12).toString('hex');
const inr = paise => '₹' + (paise / 100).toLocaleString('en-IN');
const DAY = 86400000;
function fail(message, code = 'META_WORKFLOW') {
  throw Object.assign(new Error(message), { status: 409, code });
}

function fixture(data) {
  if (!data.studioId) fail('A simulation studio is required.');
  if (data.weddingFixture) return;
  const timezone = 'Asia/Kolkata';
  const crew = ['Demo photographer', 'Demo cinematographer'];
  const hold = eventFields({
    title: 'Studio hold', allDay: true, startDate: '2027-12-25', endDateExclusive: '2027-12-26',
    dateTimezone: timezone, teamMembers: crew,
  });
  data.weddingFixture = {
    studioId: data.studioId, studioName: data.studioName || 'Demo Studio', timezone,
    mode: 'synthetic', crew, calendar: [hold], currency: 'INR', advanceBps: 2500,
    package: { revision: 1, title: 'Wedding photography and cinematography', unitPricePaise: 20000000 },
    billingDefaults: { defaultTaxPercent: 0, defaultDiscountValue: 0 },
  };
  data.weddings = [];
}

function config(data) {
  const settings = data.weddingFixture;
  if (!data.studioId || settings?.mode !== 'synthetic' || settings.studioId !== data.studioId || settings.currency !== 'INR')
    fail('Open a local wedding simulation first.', 'META_SIMULATION');
  return settings;
}

function find(data, thread) {
  config(data);
  const row = data.weddings.find(item => item.threadId === thread.id);
  if (row && (row.studioId !== data.studioId || row.participant !== thread.participant
    || row.sender !== thread.sender || row.scope !== thread.scope))
    fail('Review this client connection.', 'META_IDENTITY');
  return row;
}

function packageAmount(settings) {
  const subtotal = settings.package.unitPricePaise;
  const discount = Math.round(settings.billingDefaults.defaultDiscountValue * 100);
  return subtotal - discount + basisPointAmount(subtotal - discount, Math.round(settings.billingDefaults.defaultTaxPercent * 100));
}

function summary(data, row, thread) {
  const settings = config(data);
  const total = row.quote?.totalPaise ?? packageAmount(settings);
  const threshold = Number.isSafeInteger(data.priorityBudget) && data.priorityBudget > 0 ? data.priorityBudget : null;
  const priority = threshold != null && row.budget != null && row.budget >= threshold;
  const priorityReason = row.budget == null ? 'Budget pending' : threshold == null ? 'No threshold set'
    : (priority ? 'Meets ' : 'Below ') + inr(threshold * 100) + ' studio threshold';
  const client = {
    name: row.name, email: row.email || '', city: row.city || '', date: row.date || '', venue: row.venue || '',
    events: [...row.events], services: [...row.services], album: row.album || '', budget: row.budget ?? null,
    priority, priorityReason, availability: availability(settings, row), review: [...row.review],
    stage: row.stage, currency: settings.currency, quoteTotal: total / 100,
    quoteRevision: row.quote?.revision || settings.package.revision, receipts: row.receipts.length,
    advanceAmount: basisPointAmount(total, settings.advanceBps) / 100,
    balance: row.invoice ? (total - row.paidPaise) / 100 : null,
    humanRequired: Boolean(row.handoff), followUpAt: thread.reminderAt || null,
  };
  thread.client = client;
  return client;
}

function ingest(data, thread, event, now) {
  if (!event?.id || !thread?.participant || paused(thread) || event.history || event.echo || event.direction === 'out'
      || (event.participant && event.participant !== thread.participant)) return;
  let row = find(data, thread);
  if (!row) {
    row = {
      studioId: data.studioId, threadId: thread.id, participant: thread.participant, sender: thread.sender, scope: thread.scope,
      name: String(thread.name || event.name || '').slice(0, 120).trim(),
      contactId: id(), leadId: id(), stage: 'Enquiry', createdAt: now,
      source: thread.source || 'WhatsApp', services: [], events: [], review: [],
      eventsSeen: [], receipts: [], paidPaise: 0, interactions: [],
    };
    data.weddings.push(row);
  }
  if (row.eventsSeen.includes(event.id)) return;
  row.eventsSeen.push(event.id);
  if (event.referral && typeof event.referral === 'object') {
    const referral = { at: event.at, sourceId: String(event.referral.source_id ?? '').slice(0, 100),
      clickId: String(event.referral.ctwa_clid ?? '').slice(0, 500) };
    row.firstReferral ||= referral;
    row.interactions.push(referral);
  }
  const facts = extract(String(event.text || '').slice(0, 4096), !row.quote);
  mergeFacts(row, facts);
  if (facts.handoff || row.review.length) thread.handoff = true;
  return summary(data, row, thread);
}

function paused(thread) {
  return !thread || thread.blocked || thread.identityReview || thread.status === 'resolved';
}

function suggest(data, thread, language = 'en') {
  if (paused(thread) || thread.handoff || !data?.weddingFixture || !Array.isArray(data.weddings)) return '';
  return question(find(data, thread), language);
}

function currentQuote(settings, row, now) {
  const quote = row.quote;
  return row.stage === 'Quoted' && quote?.status === 'Sent' && quote.date === row.date
    && quote.revision === settings.package.revision && quote.totalPaise === packageAmount(settings)
    && !expired(quote, new Date(now));
}

// A scheduler must still check the latest channel policy, consent, staff action
// and reply state before delivering a reminder. This only checks business state.
function canRemind(data, thread, now) {
  if (!Number.isSafeInteger(now) || paused(thread) || thread.handoff || !data?.weddingFixture) return false;
  const row = find(data, thread);
  if (!row || row.handoff || row.financialHold || row.review.length || row.invoice || row.project) return false;
  const settings = config(data);
  if (row.date && (row.date < quoteDefaults(settings, new Date(now)).issueDate
    || availability(settings, row) !== 'Available')) return false;
  return row.stage === 'Enquiry' || currentQuote(settings, row, now);
}

function requireAvailable(settings, row) {
  if (row.review.length || availability(settings, row) !== 'Available')
    fail('Confirm the date and check crew availability first.', 'META_CALENDAR');
}

function reviewAndQuote(settings, row, now) {
  if (!row.name || row.name === 'WhatsApp client' || !row.email) fail('Confirm the client name and email before quoting.', 'META_CONTACT');
  requireAvailable(settings, row);
  const defaults = quoteDefaults(settings, new Date(now));
  if (row.date < defaults.issueDate) fail('Check the event date before quoting.');
  const line = settings.package;
  let draft;
  try {
    draft = quotation({
      ...defaults, lead: row.leadId, contactId: row.contactId, clientName: row.name, email: row.email,
      title: line.title, items: [{ title: line.title, quantity: 1, unitPricePaise: line.unitPricePaise }],
      documentNumber: 'SIM-Q-' + row.leadId.slice(-8), status: 'Sent',
    });
  } catch {
    fail('Review the quotation details before continuing.', 'META_QUOTE');
  }
  row.quote = { ...draft, _id: id(), revision: line.revision, approvedAt: now, date: row.date };
  row.stage = 'Quoted';
  return { text: 'Reviewed wedding quote ' + draft.documentNumber + ' · version ' + line.revision
    + ' · ' + inr(draft.totalPaise) + ' · valid through ' + draft.validUntil + '.' };
}

function simulateAcceptance(settings, row, now) {
  const quote = row.quote;
  if (!currentQuote(settings, row, now)) fail('Review the current quote and its expiry.', 'META_QUOTE_STALE');
  requireAvailable(settings, row);
  // Only an explicit owner action simulates client acceptance. A chat message
  // or message receipt never enters this path.
  const accepted = { ...quote, status: 'Accepted', acceptedAt: new Date(now).toISOString(), invoiceId: id() };
  row.invoice = {
    ...invoiceFromQuote(accepted, settings), _id: accepted.invoiceId, currency: settings.currency,
    documentStatus: 'Sent',
  };
  row.quote = accepted;
  row.stage = 'Accepted';
  return { text: 'Quotation accepted. Your invoice ' + row.invoice.documentNumber + ' is ready for review.' };
}

// This boundary is called only after the trusted, local payment simulator has
// matched an order. It never takes browser fields, conversation text or media.
function settle(data, thread, event, now) {
  const settings = config(data);
  const row = find(data, thread);
  const invoice = row?.invoice;
  if (!invoice || row.quote?.status !== 'Accepted' || event?.source !== 'synthetic-gateway'
    || event.studioId !== data.studioId || event.contactId !== row.contactId
    || event.bookingId !== row.leadId || event.invoiceId !== invoice._id || event.currency !== settings.currency
    || invoice.currency !== settings.currency || invoice.contactId !== row.contactId || invoice.leadId !== row.leadId
    || invoice.sourceQuotation !== row.quote._id || invoice.sourceRevision !== row.quote.revision
    || Math.round(invoice.total * 100) !== row.quote.totalPaise || invoice.documentStatus !== 'Sent'
    || !/^sim-[a-z0-9-]{1,100}$/i.test(event.transactionId) || !Number.isSafeInteger(event.amountPaise)
    || event.amountPaise <= 0) fail('Payment details require review.', 'META_PAYMENT_REVIEW');

  const prior = data.weddings.flatMap(item => item.receipts).find(item => item.transactionId === event.transactionId);
  if (prior) {
    if (prior.invoiceId !== invoice._id || prior.amountPaise !== event.amountPaise || prior.type !== event.type)
      fail('This transaction needs a manual review.', 'META_PAYMENT_REVIEW');
    return { duplicate: true };
  }
  const advance = basisPointAmount(row.quote.totalPaise, settings.advanceBps);
  const refund = event.type === 'refund';
  const expected = event.type === 'advance' ? advance : row.quote.totalPaise - row.paidPaise;
  if (!['advance', 'balance', 'refund'].includes(event.type)
    || (refund ? event.amountPaise > row.paidPaise : event.amountPaise !== expected)
    || (event.type === 'advance' && row.paidPaise !== 0) || row.financialHold)
    fail('Payment amount or status needs review.', 'META_PAYMENT_REVIEW');
  if (!refund && !row.project) requireAvailable(settings, row);

  const paid = row.paidPaise + (refund ? -1 : 1) * event.amountPaise;
  const full = paid === row.quote.totalPaise;
  row.payment = bookingPayment({
    totalAmount: row.quote.totalPaise / 100, depositAmount: paid / 100,
    paymentStatus: full ? 'Paid' : paid ? 'Deposit Paid' : 'Unpaid',
  });
  row.paidPaise = paid;
  invoice.status = full ? 'Paid' : 'Pending';
  invoice.advancePaid = paid / 100;
  row.receipts.push({ transactionId: event.transactionId, type: event.type,
    amountPaise: event.amountPaise, invoiceId: invoice._id, at: now });
  if (refund) {
    row.financialHold = true;
    row.handoff = true;
    if (row.link) row.link.linkRevokedAt = now;
  } else if (!row.project) {
    row.project = { _id: id(), contactId: row.contactId, leadId: row.leadId, status: 'Booked',
      startDate: row.date, tasks: ['Confirm crew', 'Confirm shoot schedule'] };
    row.stage = 'Booked';
    invoice.studioProjectId = row.project._id;
    row.quote.studioProjectId = row.project._id;
    settings.calendar.push(eventFields({
      title: 'Demo wedding', lead: row.leadId, studioProjectId: row.project._id, contactId: row.contactId,
      startDate: row.date, endDateExclusive: addDays(row.date, 1), allDay: true,
      dateTimezone: settings.timezone, teamMembers: settings.crew,
    }));
  }
  summary(data, row, thread);
  return { text: (refund ? 'Refund recorded for ' : 'Payment received for ') + invoice.documentNumber
    + ' · ' + inr(event.amountPaise) + '. Remaining balance ' + inr(row.quote.totalPaise - paid) + '.' };
}

function issueLink(row, now) {
  if (!row.invoice || row.financialHold || row.review.length) fail('Review the booking before sharing a link.');
  const token = randomBytes(32).toString('base64url');
  row.link = { hash: tokenHash(token), linkExpiresAt: now + DAY, contactId: row.contactId, bookingId: row.leadId,
    participant: row.participant, invoiceId: row.invoice._id, revision: row.quote.revision };
  return { text: 'Demo Client Smart Link · valid for 24 hours · #/demo-client/' + token };
}

function resolveLink(data, thread, token, now) {
  const row = find(data, thread);
  const link = row?.link;
  if (!link || !Number.isSafeInteger(now) || row.financialHold || !linkIsActive(link, new Date(now)) || link.contactId !== row.contactId
    || link.participant !== thread.participant || link.bookingId !== row.leadId
    || link.invoiceId !== row.invoice._id || row.quote.revision !== link.revision
    || typeof token !== 'string' || token.length !== 43 || link.hash !== tokenHash(token))
    fail('This client link is unavailable.', 'META_LINK');
  return { stage: row.stage, eventDate: row.date, quoteNumber: row.quote.documentNumber,
    invoiceNumber: row.invoice.documentNumber, currency: row.invoice.currency,
    balancePaise: row.quote.totalPaise - row.paidPaise, totalPaise: row.quote.totalPaise };
}

function advance(data, thread, action, payload = {}, now) {
  const settings = config(data);
  const row = find(data, thread);
  if (!row || !Number.isSafeInteger(now)) fail('Choose a valid wedding enquiry.');
  if (action === 'revokeLink') {
    if (row.link) row.link.linkRevokedAt = now;
    return {};
  }
  if (row.financialHold || paused(thread)) fail('Review this conversation first.');
  if (payload.revision != null && payload.revision !== (row.quote?.revision ?? settings.package.revision))
    fail('The quote has changed. Review it before continuing.', 'META_QUOTE_STALE');
  let result;
  if (action === 'quote') {
    if (row.quote) return { duplicate: true };
    result = reviewAndQuote(settings, row, now);
  } else if (action === 'accept') {
    if (row.invoice) return { duplicate: true };
    result = simulateAcceptance(settings, row, now);
  } else if (action === 'advance') {
    if (!row.invoice) fail('Accept the reviewed quote before simulating payment.');
    return settle(data, thread, {
      source: 'synthetic-gateway', type: 'advance', currency: settings.currency, studioId: data.studioId,
      contactId: row.contactId, bookingId: row.leadId, invoiceId: row.invoice._id,
      amountPaise: basisPointAmount(row.quote.totalPaise, settings.advanceBps),
      transactionId: 'sim-advance-' + row.invoice._id,
    }, now);
  } else if (action === 'edit' || action === 'deliver') {
    if (row.stage === 'Delivered' || (action === 'edit' && row.stage === 'Editing')) return { duplicate: true };
    if (!row.project || row.review.length || row.stage !== (action === 'edit' ? 'Booked' : 'Editing'))
      fail('Review the current project stage before sharing an update.');
    row.stage = action === 'edit' ? 'Editing' : 'Delivered';
    row.project.production = row.stage;
    result = { text: action === 'edit' ? 'Editing has started on your wedding project.' : 'Your wedding deliverables are ready for review.' };
  } else if (action === 'link') {
    result = issueLink(row, now);
  } else fail('Unknown wedding workflow action.');
  summary(data, row, thread);
  return result;
}

module.exports = { fixture, ingest, advance, suggest, canRemind, settle, resolveLink };
