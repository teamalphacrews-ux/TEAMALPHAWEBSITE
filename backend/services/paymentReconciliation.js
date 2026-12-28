// The booking, invoice and cash ledger can describe the same transfer. Never add
// their totals or infer a receipt from a due date, percentage or requested advance.
const Invoice = require('../models/Invoice');
const Lead = require('../models/Lead');
const Finance = require('../models/Finance');
const { date } = require('../utils/studioRecords');

const active = { documentStatus: { $in: ['Draft', 'Sent'] }, status: { $ne: 'Cancelled' } };
const id = value => String(value || '');
const objectId = value => typeof value === 'string' && /^[a-f\d]{24}$/.test(value);
const fail = (message, status = 409) => { throw Object.assign(new Error(message), { status }); };
const stale = () => fail('The booking, invoice or ledger changed. Reload Finance and review the amounts again.');
function paise(value) {
  const amount = Math.round(value * 100);
  return Number.isSafeInteger(amount) && amount >= 0 && amount / 100 === value ? amount : null;
}
function validSchedule(invoice, total) {
  if (!invoice.paymentScheduleEnabled) return true;
  const rows = invoice.paymentSchedule;
  let prior = -Infinity, sum = 0;
  if (!Array.isArray(rows) || !rows.length) return false;
  for (const row of rows) {
    const due = row?.dueDate && new Date(row.dueDate).getTime();
    if (!Number.isFinite(due) || due < prior || !Number.isSafeInteger(row.amountPaise) || row.amountPaise <= 0) return false;
    prior = due;
    sum += row.amountPaise;
  }
  return sum === total;
}

function checkPair(booking, invoices, posted = []) {
  const issued = invoices.filter(item => item.documentStatus === 'Sent');
  const candidates = issued.length ? issued : invoices;
  const base = { bookingId: id(booking._id), name: booking.name, invoiceIds: candidates.map(item => id(item._id)) };
  if (candidates.length !== 1) return { ...base, issue: 'Several invoices match. Check each invoice individually.' };
  const invoice = candidates[0];
  const row = { ...base, invoiceId: id(invoice._id), number: invoice.documentNumber, draft: invoice.documentStatus === 'Draft' };
  if ((invoice.leadId && id(invoice.leadId) !== base.bookingId) ||
      (invoice.studioProjectId && id(invoice.studioProjectId) !== id(booking.studioProjectId)) ||
      (invoice.contactId && booking.contactId && id(invoice.contactId) !== id(booking.contactId))) {
    return { ...row, issue: 'The client or project links differ. Review the invoice and booking.' };
  }
  const total = paise(booking.totalAmount), billed = paise(invoice.total);
  if (invoice.currency && invoice.currency !== 'INR') return { ...row, issue: 'This invoice uses a different currency.' };
  if (!total || total !== billed) return { ...row, issue: 'The booking and invoice totals differ. Check the agreed price.' };
  const deposit = paise(booking.depositAmount ?? 0), advance = paise(invoice.advancePaid ?? 0);
  if (advance === null || deposit === null || deposit > total || advance > total ||
      !['Unpaid', 'Deposit Paid', 'Paid'].includes(booking.paymentStatus) ||
      (booking.paymentStatus === 'Unpaid' && deposit > 0) || (booking.paymentStatus === 'Deposit Paid' && !deposit) ||
      !['Pending', 'Paid'].includes(invoice.status) || !validSchedule(invoice, total)) {
    return { ...row, issue: 'Review the recorded amounts and payment schedule.' };
  }
  const bookingPaid = booking.paymentStatus === 'Paid' ? total : deposit;
  const invoicePaid = invoice.status === 'Paid' ? total : advance;
  let ledgerPaid = 0;
  for (const entry of posted) {
    const amount = paise(entry.amount);
    if (id(entry.paymentBookingId) !== base.bookingId || id(entry.paymentInvoiceId) !== row.invoiceId ||
        !amount || entry.type !== 'income' || entry.status !== 'Received' ||
        (entry.studioProjectId && id(entry.studioProjectId) !== id(booking.studioProjectId))) {
      return { ...row, issue: 'A linked ledger receipt belongs to another record. Review the links.' };
    }
    ledgerPaid += amount;
  }
  if (ledgerPaid > Math.max(bookingPaid, invoicePaid)) return { ...row, issue: 'Linked cash receipts exceed recorded payments. Check the ledger.' };
  return { ...row, total, bookingPaid, invoicePaid, ledgerPaid,
    mismatch: bookingPaid !== invoicePaid,
    // Guard both documents (including link changes and concurrent receipts).
    version: [booking.updatedAt, invoice.updatedAt].map(time => time ? +new Date(time) : 0)
      .concat(invoice.editVersion || 0, total, bookingPaid, invoicePaid, ledgerPaid).join('-'),
  };
}

function indexBy(items, field) {
  const indexed = new Map();
  for (const item of items) {
    const key = id(item[field]);
    if (!key) continue;
    if (!indexed.has(key)) indexed.set(key, []);
    indexed.get(key).push(item);
  }
  return indexed;
}
function matchPayments(leads, invoices, entries, withMargins = false) {
  const current = invoices.filter(item => active.documentStatus.$in.includes(item.documentStatus) && item.status !== 'Cancelled');
  const bookings = leads.filter(item => item.status === 'Converted');
  const jobs = indexBy(bookings, 'studioProjectId');
  const byBooking = indexBy(current, 'leadId');
  const byProject = indexBy(current, 'studioProjectId');
  const byReceipt = indexBy(entries, 'paymentBookingId');
  const byInvoice = indexBy(entries, 'paymentInvoiceId');
  const byExpense = withMargins && indexBy(entries.filter(item => item.type === 'expense'), 'studioProjectId');
  const matches = [];
  for (const lead of bookings) {
    const key = id(lead._id), projectId = id(lead.studioProjectId);
    const linked = [...new Set([...(byBooking.get(key) || []), ...(byProject.get(projectId) || [])])];
    if (!linked.length) continue;
    const receipts = [...new Set([...(byReceipt.get(key) || []), ...linked.flatMap(i => byInvoice.get(id(i._id)) || [])])];
    const row = checkPair(lead, linked, receipts);
    if ((jobs.get(projectId)?.length || 0) > 1) {
      row.issue = 'Multiple bookings share this project. Check the booking link before recording a payment.';
      delete row.version;
    }
    if (withMargins && !row.issue && projectId) {
      const invoice = linked.find(i => id(i._id) === row.invoiceId);
      const tax = paise(invoice.taxAmount ?? 0);
      if (tax !== null && tax <= row.total) {
        const costs = byExpense.get(projectId) || [];
        const sum = status => costs.filter(item => item.status === status).reduce((amount, item) => amount + paise(item.amount), 0);
        const paid = sum('Paid'), pending = sum('Pending');
        if (Number.isSafeInteger(paid + pending) && costs.every(item => paise(item.amount) !== null && ['Paid','Pending'].includes(item.status))) {
          row.margin = { projectId, paid, pending, tax, net: row.total - tax - paid - pending, count: costs.length };
        }
      }
    }
    matches.push(row);
  }
  return matches;
}

// Query both directions so a second invoice linked only through the project
// cannot quietly pass as an unambiguous booking. Always within the current tenant.
function related(lead, session) {
  const links = [{ leadId: lead._id }];
  if (lead.studioProjectId) links.push({ studioProjectId: lead.studioProjectId });
  return Invoice.find({ ...active, $or: links }).session(session).lean();
}
const linkedReceipts = (bookingId, invoiceId, session) =>
  Finance.find({ $or: [{ paymentBookingId: bookingId }, { paymentInvoiceId: invoiceId }] })
    .select('+paymentInvoiceId +paymentBookingId').session(session).lean();

const ambiguousProject = async (lead, session) => lead.studioProjectId &&
  Lead.exists({ _id: { $ne: lead._id }, status: 'Converted', studioProjectId: lead.studioProjectId }).session(session);

async function canRemindInvoice(invoice) {
  const total = paise(invoice.total), paid = paise(invoice.advancePaid ?? 0);
  if (!total || paid === null || paid >= total || (invoice.currency && invoice.currency !== 'INR') ||
      (invoice.status && invoice.status !== 'Pending') || (invoice.documentStatus && invoice.documentStatus !== 'Sent') ||
      !validSchedule(invoice, total)) return false;
  if (!invoice.leadId && !invoice.studioProjectId) return true;
  const lead = await Lead.findOne(invoice.leadId ? { _id: invoice.leadId } : { studioProjectId: invoice.studioProjectId }).lean();
  if (!lead) return !invoice.leadId;
  if (lead.status !== 'Converted' || await ambiguousProject(lead)) return false;
  const row = checkPair(lead, await related(lead), await linkedReceipts(lead._id, invoice._id));
  return !row.issue && !row.draft && !row.mismatch && row.invoiceId === id(invoice._id) && row.invoicePaid === paid && row.total === total;
}

async function assertPaymentDate(value) {
  if (!value) fail('Select the payment date.', 400);
  const config = await require('../models/StudioConfig').findOne({ key: 'studio' }).select('timezone').lean();
  const zone = require('../utils/calendarDateRange').validTimezone(config?.timezone) ? config.timezone : 'Asia/Kolkata';
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  if (value > today) fail('Choose a payment date on or before today.', 400);
}

async function reconcilePayment(bookingId, input, actor) {
  if (!objectId(bookingId) || !objectId(input?.invoiceId) || typeof input.version !== 'string' ||
      !Number.isSafeInteger(input.paidPaise) || input.paidPaise <= 0 || input.verified !== true ||
      !['skip', 'post', 'link'].includes(input.ledger)) fail('Confirm the received amount and choose a ledger action.', 400);
  if (input.ledger === 'link' && (!objectId(input.entryId) ||
      (input.entryUpdatedAt != null && (typeof input.entryUpdatedAt !== 'string' || !Number.isFinite(Date.parse(input.entryUpdatedAt)))))) fail('Choose a received ledger entry.', 400);
  const receivedDate = input.ledger === 'post' && date(input.date);
  if (input.ledger === 'post' && (!receivedDate || input.newReceipt !== true)) fail('Confirm this payment has not been entered before and select its date.', 400);
  if (receivedDate) await assertPaymentDate(receivedDate);
  try {
    return await Invoice.db.transaction(async session => {
      const lead = await Lead.findOne({ _id: bookingId, status: 'Converted' }).session(session).lean();
      if (!lead || await ambiguousProject(lead, session)) stale();
      const invoices = await related(lead, session);
      const entries = await linkedReceipts(bookingId, input.invoiceId, session);
      const row = checkPair(lead, invoices, entries);
      if (row.issue || row.invoiceId !== input.invoiceId || row.version !== input.version) stale();
      const paid = input.paidPaise;
      if (paid > row.total || paid < Math.max(row.bookingPaid, row.invoicePaid)) {
        fail('Enter the cumulative amount received, at least the highest amount on record and no more than the invoice total.', 400);
      }
      const difference = paid - row.ledgerPaid;
      if (input.ledger !== 'skip' && !difference) fail('The ledger already covers this amount.');
      if (input.ledger === 'skip' && paid === row.bookingPaid && paid === row.invoicePaid) fail('The invoice and booking already match.');
      const link = { paymentBookingId: lead._id, paymentInvoiceId: row.invoiceId, studioProjectId: lead.studioProjectId || null };
      let entry;
      if (input.ledger === 'link') {
        // Match one previously recorded receipt without silently creating income.
        entry = await Finance.findOneAndUpdate({
          _id: input.entryId, type: 'income', status: 'Received', paymentInvoiceId: null, paymentBookingId: null,
          studioProjectId: { $in: [null, lead.studioProjectId || null] },
          amount: { $gt: 0, $lte: difference / 100 },
          updatedAt: input.entryUpdatedAt ? new Date(input.entryUpdatedAt) : null,
        }, { $set: link }, { new: true, session, runValidators: true });
        if (!entry || !paise(entry.amount)) stale();
      } else if (input.ledger === 'post') {
        if (difference > 1e11) fail('The ledger amount exceeds its transaction limit.', 400);
        entry = new Finance({ ...link, type: 'income', amount: difference / 100, category: 'Client payment',
          description: [lead.name, row.number].filter(Boolean).join(' · '), date: receivedDate, status: 'Received' });
        await entry.save({ session });
      }
      const booking = await Lead.updateOne({ _id: lead._id, status: 'Converted' }, {
        $set: { depositAmount: paid / 100, paymentStatus: paid === row.total ? 'Paid' : 'Deposit Paid' },
      }, { session, runValidators: true });
      const invoice = await Invoice.updateOne({ _id: row.invoiceId, ...active }, {
        $set: { advancePaid: paid / 100, status: paid === row.total ? 'Paid' : 'Pending' },
        $inc: { editVersion: 1 },
        $push: { paymentMatches: {
          actor, at: new Date(), editVersion: (invoices.find(item => id(item._id) === row.invoiceId).editVersion ?? 0) + 1,
          previousBookingPaise: row.bookingPaid, previousInvoicePaise: row.invoicePaid,
          confirmedPaise: paid, ledgerAction: input.ledger, ledgerId: entry?._id,
        } },
        $unset: { 'testCheckout.installment': 1, 'testCheckout.balance': 1 },
      }, { session, runValidators: true });
      if (!invoice.matchedCount || !booking.matchedCount) stale();
      return { paidPaise: paid, balancePaise: row.total - paid, linkedLedgerPaise: row.ledgerPaid + (entry ? paise(entry.amount) : 0) };
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
  } catch (err) {
    if (err.code === 20) fail('Payment matching requires a transactional database. No partial payment was recorded.', 503);
    throw err;
  }
}
module.exports = { matchPayments, canRemindInvoice, reconcilePayment, assertPaymentDate };
