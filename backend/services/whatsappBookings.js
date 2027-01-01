const { isDeepStrictEqual } = require('node:util');
const { currentWorkspace } = require('../saas/tenantContext');
const { parseShareWorkspaceId } = require('../saas/publicTokens');
const { accessStatus } = require('../saas/plans');
const { hasFeature } = require('../saas/entitlements');
const { linkIsActive, addDays } = require('../utils/documentDefaults');
const { validTimezone, dateStart } = require('../utils/calendarDateRange');
const { DEFAULT_STUDIO_TIMEZONE } = require('../utils/studioDay');
const { localDay } = require('../utils/productionDeadlines');
const { tokenHash } = require('../utils/quoteLifecycle');
const { deliveryCandidates } = require('./deliveryCandidates');
const { validUrl } = require('./whatsappDeliverables');
const { normalizePhone } = require('./whatsappService');
const { singleAddress } = require('./workspaceChannels');

const DAY = 86400000;
const date = value => value instanceof Date && Number.isFinite(+value);
const emailOf = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
function phoneOf(value) {
  try { return '+' + normalizePhone(value, true); }
  catch { return ''; }
}

// A reminder becomes due at 09:00 on the studio calendar, even across a
// daylight-saving transition. Turning it on later cannot replay that morning.
async function reminderWindow(since, now) {
  const studio = await require('../models/StudioConfig').findOne({ key: 'studio' }).select('timezone').lean();
  const timeZone = studio?.timezone || DEFAULT_STUDIO_TIMEZONE;
  if (!validTimezone(timeZone)) return;
  const time = new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' });
  const [hour, minute] = time.format(now).split(':').map(Number);
  if (hour < 9 || hour >= 18) return;
  const at = new Date(Math.floor(+now / 60000) * 60000 - ((hour - 9) * 60 + minute) * 60000);
  if (at <= since || time.format(at) !== '09:00') return;
  const day = addDays(localDay(now, timeZone), 15);
  const start = dateStart(day, timeZone), end = dateStart(addDays(day, 1), timeZone);
  const label = new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'short', year: 'numeric' }).format(start);
  return { day, label, at, start, end };
}

// The accepted quote's Smart Link may already show an invoice. A newly
// generated draft is legitimate, but a different client or source is not.
async function safeInvoice(quote, target, email, phone, now, reminder) {
  if (!quote.invoiceId) return quote.autoCreateInvoice === false;
  const invoice = await require('../models/Invoice').findOne({
    _id: quote.invoiceId, sourceQuotation: quote._id, sourceRevision: quote.revision,
    ...target, leadId: quote.lead, documentStatus: { $in: ['Draft', 'Sent'] }, status: { $in: ['Pending', 'Paid'] },
  }).select('clientEmail clientPhone linkRevokedAt linkExpiresAt clientLinkOptions').lean();
  return invoice && linkIsActive(invoice, now) && (!reminder || invoice.clientLinkOptions?.allowChat !== false) &&
    emailOf(invoice.clientEmail) === email && (!invoice.clientPhone || phoneOf(invoice.clientPhone) === phone);
}

async function candidate(row, clock) {
  const { kind, reminder, tenant, now, origin } = clock;
  if (!row.lead || !row.studioProjectId || !row.contactId || currentWorkspace()?._id !== tenant) return;
  const target = { studioProjectId: row.studioProjectId, contactId: row.contactId };
  const lead = await require('../models/Lead').findOne({
    _id: row.lead, ...target, status: 'Converted', quotationStatus: 'Accepted', whatsappRevokedAt: null,
  }).select('quotationId phone email').lean();
  if (!lead?.quotationId || (!reminder && String(lead.quotationId) !== String(row._id))) return;
  const phone = phoneOf(lead.phone), email = emailOf(lead.email);
  if (!phone || !singleAddress(email)) return;

  const at = reminder ? reminder.at : row.acceptedAt;
  const Quote = require('../models/Quotation');
  const quote = await Quote.findOne({
    _id: lead.quotationId, ...target, lead: lead._id, status: 'Accepted', cancelledAt: null, archivedAt: null,
    sharedAt: { $lte: at }, acceptedAt: reminder ? { $lte: at } : at,
  }).select('lead email clientPhone revision acceptedAt timeline.kind timeline.at linkRevokedAt linkExpiresAt ' +
    'clientLinkOptions invoiceId autoCreateInvoice +shareToken +shareTokenHash').lean();
  if (!quote || !linkIsActive(quote, now) || emailOf(quote.email) !== email ||
      (quote.clientPhone && phoneOf(quote.clientPhone) !== phone) ||
      parseShareWorkspaceId(quote.shareToken) !== tenant || tokenHash(quote.shareToken) !== quote.shareTokenHash ||
      (reminder && quote.clientLinkOptions?.allowChat === false)) return;
  // A later reassignment must not grant another client access to a previous
  // project's conversation. Only the original acceptance is a booking signal.
  const last = quote.timeline?.findLast(item => ['accepted', 'linked', 'revised', 'shared'].includes(item.kind));
  if (last?.kind !== 'accepted' || +last.at !== +quote.acceptedAt) return;

  const [project, contact, invoice] = await Promise.all([
    require('../models/StudioProject').exists({ _id: row.studioProjectId, contactId: row.contactId,
      leadId: lead._id, status: 'Booked' }),
    require('../models/StudioContact').findOne({ _id: row.contactId, archived: { $ne: true } }).select('email phone').lean(),
    safeInvoice(quote, target, email, phone, now, reminder),
  ]);
  if (!project || !contact || emailOf(contact.email) !== email || phoneOf(contact.phone) !== phone || !invoice) return;

  if (!reminder && await Quote.exists({ _id: { $ne: quote._id }, studioProjectId: row.studioProjectId,
    status: 'Accepted', acceptedAt: { $lte: at } })) return;
  // ClientShootBrief writes the event date on the second line of a message.
  // Never include any of the client's message or internal calendar data.
  if (reminder && await require('../models/ProjectMessage').exists({
    quotation: quote._id, author: 'client',
    text: new RegExp('^Shoot details · [^\\r\\n]+\\nDate · ' + reminder.day + '(?:\\n|$)'),
  })) return;
  const link = origin + '/quote/' + quote.shareToken + (reminder ? '#project-brief' : '');
  if (link.length > 200) return;
  return {
    kind, key: kind + ':' + row.studioProjectId + (reminder ? ':' + reminder.day : ''), at, email, phone,
    contactId: String(row.contactId), projectId: String(row.studioProjectId), leadId: String(lead._id),
    quoteId: String(quote._id), ...(reminder && { eventId: String(row._id) }),
    parameters: reminder ? [reminder.label, link] : [link],
  };
}

async function* scan(kind, since, now, origin, tenant, sourceId) {
  const workspace = currentWorkspace();
  const base = validUrl(origin, true);
  if (!tenant || workspace?._id !== tenant || workspace.setupStep != null || !base ||
      !date(since) || !date(now) || now <= since || !['active', 'trialing'].includes(accessStatus(workspace, +now))) return;
  let Model, filter, reminder;
  if (kind === 'welcome') {
    Model = require('../models/Quotation');
    filter = { status: 'Accepted', acceptedAt: { $gt: new Date(Math.max(+since, +now - DAY)), $lte: now } };
  } else if (kind === 'eventReminder' && hasFeature(workspace, 'team')) {
    reminder = await reminderWindow(since, now);
    if (!reminder) return;
    Model = require('../models/Event');
    filter = {
      origin: 'local', lastUpdatedFrom: 'local', isReadOnly: false, createdAt: { $lte: reminder.at },
      type: { $in: ['Wedding', 'Pre-Wedding', 'Engagement', 'Birthday'] },
      // Timed starts are instants, but an all-day session retains its
      // literal calendar date even after a studio changes time zones.
      $or: [
        { allDay: false, start: { $gte: reminder.start, $lt: reminder.end } },
        { allDay: true, startDate: reminder.day,
          start: { $gte: new Date(Date.parse(reminder.day) - DAY), $lt: new Date(Date.parse(reminder.day) + DAY) } },
      ],
    };
  } else return;
  if (sourceId) filter._id = sourceId;
  const fields = 'lead studioProjectId contactId ' + (reminder ? 'start end allDay dateTimezone' : 'acceptedAt');
  const projection = { find: query => Model.find(query).select(fields).lean() };
  const seen = new Set();
  for await (const row of deliveryCandidates(projection, filter)) {
    if (reminder && (!date(row.end) || row.end <= row.start || (row.allDay &&
        (!validTimezone(row.dateTimezone) || localDay(row.start, row.dateTimezone) !== reminder.day)))) continue;
    if (seen.has(String(row.studioProjectId))) continue;
    const result = await candidate(row, { kind, reminder, tenant, now, origin: base });
    if (!result) continue;
    seen.add(result.projectId);
    yield result;
  }
}

// Dispatch owns the exact original opt-in, recipient keys, opt-outs and claims.
// Read the same source again immediately before submission, including its link.
function bookingCandidates(kind, since, now, origin, tenant) {
  return scan(kind, since, now, origin, tenant);
}
async function recheckBooking(original, since, now, origin, tenant) {
  const sourceId = original?.kind === 'welcome' ? original.quoteId : original?.eventId;
  if (typeof sourceId !== 'string' || !/^[a-f\d]{24}$/.test(sourceId)) return null;
  for await (const fresh of scan(original.kind, since, now, origin, tenant, sourceId)) {
    if (Object.keys(fresh).every(key => isDeepStrictEqual(fresh[key], original[key]))) return fresh;
  }
  return null;
}

module.exports = { bookingCandidates, recheckBooking };
