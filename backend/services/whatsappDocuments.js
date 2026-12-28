const Quotation = require('../models/Quotation');
const Invoice = require('../models/Invoice');
const Finance = require('../models/Finance');
const Lead = require('../models/Lead');
const { currentWorkspace } = require('../saas/tenantContext');
const { parseShareWorkspaceId } = require('../saas/publicTokens');
const { tokenHash, expired } = require('../utils/quoteLifecycle');
const { linkIsActive } = require('../utils/documentDefaults');
const { validTimezone } = require('../utils/calendarDateRange');
const { matchPayments } = require('./paymentReconciliation');
const { validUrl } = require('./whatsappDeliverables');

const DAY = 86400000;
const id = value => String(value || '');
const date = value => value instanceof Date && Number.isFinite(+value);
const activeLink = (doc, now) => doc.documentNumber?.trim() && date(doc.sharedAt) && doc.sharedAt <= now &&
  linkIsActive(doc, now) && parseShareWorkspaceId(doc.shareToken) === currentWorkspace()?._id &&
  tokenHash(doc.shareToken) === doc.shareTokenHash;

// Restrict catch-up to the first day after an event, including the single
// follow-up at 48h. A prior issue must never become eligible on activation.
function issueKind(type, at, { since, now }, reminders) {
  if (!date(at) || at <= since || at > now) return;
  const age = now - at;
  if (age < DAY) return type;
  if (reminders && age >= 2 * DAY && age < 3 * DAY) return type + 'Reminder';
}

async function quoteEvents(quote, clock) {
  if (!quote.lead || !quote.email || quote.status !== 'Sent' || quote.acceptedAt || quote.archivedAt || quote.cancelledAt ||
      !activeLink(quote, clock.now) || (quote.expiryEnabled !== false && !date(quote.validUntil)) ||
      expired(quote, clock.now)) return [];
  if (quote.changeRequestedRevision === quote.revision) return [];
  const kind = issueKind('quote', quote.sharedAt, clock, quote.remindersEnabled);
  // Link regeneration updates sharedAt without issuing a new revision. A
  // project reassignment also requires a fresh issue before any automation.
  const lastAction = quote.timeline?.findLast(item => ['shared', 'linked', 'revised'].includes(item.kind));
  if (!kind || lastAction?.kind !== 'shared' || !date(lastAction.at) || lastAction.at < quote.sharedAt ||
      lastAction.at > clock.now || !await Lead.exists({ _id: quote.lead, quotationId: quote._id,
        status: { $nin: ['Archived', 'Converted'] }, quotationStatus: 'Sent' })) return [];
  return [{ kind, key: kind + ':' + quote._id + ':' + quote.revision, at: quote.sharedAt,
    phone: quote.clientPhone, email: quote.email, contactId: id(quote.contactId), leadId: id(quote.lead),
    projectId: id(quote.studioProjectId), quoteId: id(quote._id),
    parameters: [quote.documentNumber, clock.origin + '/quote/' + quote.shareToken] }];
}

// Use the same calendar and installment offsets as runInvoiceDeliveryJobs.
// If that reminder pre-empts a follow-up, don't send it after midnight either.
function dueReminder(invoice, instant) {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' }).format(instant);
  const rows = invoice.paymentScheduleEnabled ? invoice.paymentSchedule : [invoice];
  return invoice.reminderLog?.some(key => key.endsWith(':' + today)) || rows.some(row => date(row.dueDate) &&
    invoice.reminderOffsets?.includes((Date.parse(today) - Date.parse(row.dueDate.toISOString().slice(0, 10))) / DAY));
}

async function confirmedBalances(invoice) {
  const lead = await Lead.findOne({ _id: invoice.leadId, status: 'Converted' }).lean();
  if (!lead || (invoice.sourceQuotation && id(lead.quotationId) !== id(invoice.sourceQuotation))) return;
  const links = [{ leadId: lead._id }];
  if (lead.studioProjectId) links.push({ studioProjectId: lead.studioProjectId });
  if (await Invoice.exists({ _id: { $ne: invoice._id }, documentStatus: 'Sent', status: { $ne: 'Cancelled' }, $or: links })) return;
  const ledger = await Finance.find({ $or: [{ paymentBookingId: lead._id }, { paymentInvoiceId: invoice._id }] })
    .select('+paymentInvoiceId +paymentBookingId').lean();
  const [row] = matchPayments([lead], [invoice], ledger);
  if (!row || row.issue || row.mismatch || row.invoicePaid / 100 !== invoice.advancePaid ||
      (row.invoicePaid === row.total) !== (invoice.status === 'Paid')) return;
  return { ...row, ledger };
}

async function receipts(invoice, balances, clock) {
  const records = invoice.paymentMatches || [];
  const result = [];
  let paid = balances.invoicePaid, version = invoice.editVersion;
  if (!records.length || !paid || balances.ledgerPaid !== paid) return result;
  // Follow only an unbroken chain of confirmed posts. A manually edited total,
  // a linked historical receipt, a test checkout or a balance repair is not a
  // transfer. Use the actual increment in paise, never the cumulative payment.
  for (let i = records.length - 1; i >= 0; --i) {
    const match = records[i];
    if (!date(match.at) || match.at <= clock.since || match.at > clock.now || clock.now - match.at >= DAY ||
        match.at < invoice.sharedAt || !match.actor || match.editVersion !== version ||
        match.ledgerAction !== 'post' || !match.ledgerId || match.confirmedPaise !== paid ||
        !Number.isSafeInteger(match.previousBookingPaise) || match.previousBookingPaise < 0 ||
        match.previousBookingPaise !== match.previousInvoicePaise || match.previousBookingPaise >= paid) break;
    const delta = paid - match.previousBookingPaise;
    const entry = balances.ledger.find(item => id(item._id) === id(match.ledgerId));
    if (!entry || entry.amount !== delta / 100 || !date(entry.createdAt) || entry.createdAt <= clock.since ||
        entry.createdAt > match.at || !date(entry.date) ||
        entry.date.toISOString().slice(0, 10) < await clock.earliestReceiptDay()) break;
    result.push({ kind: 'receipt', key: 'receipt:' + invoice._id + ':' + entry._id, at: match.at,
      amount: 'INR ' + (delta / 100).toFixed(2) });
    paid -= delta;
    version--;
  }
  return result.reverse();
}

async function invoiceEvents(invoice, clock) {
  if (invoice.documentStatus !== 'Sent' || !['Pending', 'Paid'].includes(invoice.status) ||
      !invoice.leadId || !invoice.clientEmail || !invoice.clientPhone || invoice.currency !== 'INR' ||
      invoice.clientLinkOptions?.showPayments === false || !activeLink(invoice, clock.now)) return [];
  const issued = invoice.deliveries?.find(item => (item.channel === 'link' && item.state === 'shared') ||
    (item.channel === 'email' && item.state === 'sent'));
  if (!date(issued?.sentAt) || issued.sentAt < invoice.sharedAt || issued.sentAt > clock.now ||
      !Number.isSafeInteger(invoice.editVersion)) return [];
  const kind = issued.editVersion === invoice.editVersion && invoice.sharedAt > clock.since &&
    issueKind('invoice', issued.sentAt, clock, invoice.paymentReminders && invoice.status === 'Pending' &&
      !invoice.advancePaid && !invoice.paymentMatches?.length);
  const lastPost = invoice.paymentMatches?.at(-1);
  const newReceipt = lastPost?.ledgerAction === 'post' && lastPost.at > clock.since && clock.now - lastPost.at < DAY;
  if (!kind && !newReceipt) return [];
  const balances = await confirmedBalances(invoice);
  if (!balances) return [];
  const events = newReceipt ? await receipts(invoice, balances, clock) : [];
  if (kind && (kind === 'invoice' || (!dueReminder(invoice, clock.now) &&
      !dueReminder(invoice, new Date(+issued.sentAt + 2 * DAY))))) {
    events.push({ kind, key: kind + ':' + invoice._id, at: issued.sentAt });
  }
  return events.map(({ amount, ...event }) => ({
    ...event, phone: invoice.clientPhone, email: invoice.clientEmail, leadId: id(invoice.leadId),
    projectId: id(invoice.studioProjectId), contactId: id(invoice.contactId), invoiceId: id(invoice._id),
    parameters: [invoice.documentNumber, ...(amount ? [amount] : []), clock.origin + '/invoice/' + invoice.shareToken],
  }));
}

// Finish a bounded DB read before the caller contacts a provider. Validate
// again after its durable dedupe claim, including revocation and linked money.
async function* scan(Model, filter, select, build, clock) {
  let after;
  while (true) {
    const page = await Model.find(after ? { ...filter, _id: { $gt: after } } : filter)
      .select(select).sort({ _id: 1 }).limit(100).lean();
    for (const doc of page) {
      for (const event of await build(doc, clock)) {
        if (event.parameters.some(value => value.length > 200 || /[\x00-\x1f]/.test(value))) continue;
        const original = JSON.stringify(event);
        yield { ...event, async validate() {
          if (currentWorkspace()?._id !== clock.workspaceId) return false;
          const fresh = await Model.findOne({ ...filter, _id: doc._id, updatedAt: doc.updatedAt,
            shareTokenHash: doc.shareTokenHash }).select(select).lean();
          if (!fresh) return false;
          const now = new Date(+clock.now + Math.max(0, Date.now() - clock.started));
          const current = await build(fresh, { ...clock, now });
          return current.some(item => item.key === event.key && JSON.stringify(item) === original);
        } };
      }
    }
    if (page.length < 100) return;
    after = page.at(-1)._id;
  }
}

async function* documentEvents({ since, now = new Date(), origin }) {
  const workspaceId = currentWorkspace()?._id;
  if (!workspaceId || !since || !origin) return;
  const clock = { workspaceId, since: new Date(since), now: new Date(now), origin: validUrl(origin, true), started: Date.now() };
  if (!clock.origin || !date(clock.since) || !date(clock.now) || clock.since >= clock.now) return;
  const window = days => ({ $gt: new Date(Math.max(+clock.since, clock.now - days * DAY)), $lte: clock.now });
  // Ledger dates are studio calendar days. Posting an old transfer today
  // must not notify the client as though money just arrived.
  let firstDay;
  clock.earliestReceiptDay = async () => {
    if (firstDay) return firstDay;
    const config = await require('../models/StudioConfig').findOne({ key: 'studio' }).select('timezone').lean();
    const timeZone = validTimezone(config?.timezone) ? config.timezone : 'Asia/Kolkata';
    firstDay = new Intl.DateTimeFormat('sv-SE', { timeZone }).format(window(1).$gt);
    return firstDay;
  };
  const select = '+shareToken +shareTokenHash';
  yield* scan(Quotation, { status: 'Sent', sharedAt: window(3), lead: { $ne: null } }, select, quoteEvents, clock);
  yield* scan(Invoice, { documentStatus: 'Sent', status: { $in: ['Pending', 'Paid'] }, leadId: { $ne: null },
    'testCheckout.receipts.0': { $exists: false },
    $or: [{ sharedAt: window(3) }, { 'paymentMatches.at': window(1) }] },
  select + ' +paymentMatches', invoiceEvents, clock);
}

module.exports = { documentEvents };
