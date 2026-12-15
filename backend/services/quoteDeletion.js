const Quotation = require('../models/Quotation');
const Invoice = require('../models/Invoice');
const QuoteDelivery = require('../models/QuoteDelivery');
const ProjectMessage = require('../models/ProjectMessage');
const Lead = require('../models/Lead');
const Project = require('../models/StudioProject');
const Contact = require('../models/StudioContact');
const { authoritativeQuote } = require('./enquiryPipeline');
const recovery = require('./studioRecovery');

const conflict = message => Object.assign(new Error(message), { status: 409 });
const protectedQuote = () => conflict('Only unshared draft quotes without client or invoice history can be deleted. Archive this quote to keep its history.');
const same = (a, b) => String(a || '') === String(b || '');
const draftEvents = new Set(['created', 'revised', 'linked']);

async function setEnquiryQuote(lead, quote, previousAmount, session) {
  const values = {
    quotationId: quote?._id || null,
    quotationStatus: quote?.status || '',
    quotationNumber: quote?.documentNumber || '',
  };
  // The pipeline mirrors the draft amount into an unpaid enquiry. Never
  // overwrite an edited amount, a booking balance or a recorded payment.
  if (lead.studioProjectId && !['Converted', 'Archived'].includes(lead.status) && !lead.depositAmount &&
      (!lead.paymentStatus || lead.paymentStatus === 'Unpaid') &&
      Number.isFinite(previousAmount) && lead.totalAmount === previousAmount &&
      (!quote || Number.isSafeInteger(quote.totalPaise)) &&
      await Project.exists({ _id: lead.studioProjectId, leadId: lead._id, status: 'Inquiry' }).session(session))
    values.totalAmount = quote ? quote.totalPaise / 100 : 0;
  const result = await Lead.updateOne(
    { _id: lead._id, quotationId: lead.quotationId || null },
    { $set: values }, { session },
  );
  if (result.matchedCount !== 1) throw conflict('The enquiry changed. Refresh and try again.');
}

async function detachDraft({ row, session }) {
  // Revising a sent document can return it to Draft and clear sharedAt.
  if (row.timeline?.some(event => !draftEvents.has(event.kind)) ||
      row.history?.some(entry => entry.status && entry.status !== 'Draft') ||
      await Invoice.exists({ sourceQuotation: row._id }).session(session) ||
      await ProjectMessage.exists({ quotation: row._id }).session(session) ||
      await QuoteDelivery.exists({ quotation: row._id }).session(session))
    throw protectedQuote();

  const [lead, duplicate] = await Lead.find({ quotationId: row._id }).limit(2).session(session).lean();
  if (!lead) return;
  if (duplicate || !same(lead._id, row.lead) || !same(lead.studioProjectId, row.studioProjectId) ||
      (lead.quotationStatus && lead.quotationStatus !== 'Draft'))
    throw conflict('Review the enquiry linked to this draft before deleting it.');

  const others = await Quotation.find({
    _id: { $ne: row._id }, lead: lead._id, studioProjectId: row.studioProjectId || null,
  }, 'status documentNumber totalPaise createdAt updatedAt').session(session).lean();
  const mirrored = lead.quotationStatus === 'Draft' && (lead.quotationNumber || '') === (row.documentNumber || '');
  await setEnquiryQuote(lead, authoritativeQuote(others), mirrored ? row.totalPaise / 100 : null, session);
}

async function deleteDraftQuote({ id, actorId, revision }) {
  // Recovery reads and deletes with the same predicate in one transaction,
  // including tokens hidden by the default quotation projection.
  const removed = await recovery.recoverableDelete({
    Model: Quotation, actorId, beforeDelete: detachDraft,
    filter: {
      _id: id, status: 'Draft', ...(revision !== undefined && { revision }),
      shareToken: null, shareTokenHash: null, sharedAt: null, linkRevokedAt: null, linkExpiresAt: null,
      acceptedAt: null, acceptedBy: null, acceptedNotifiedAt: null, expiredNotifiedAt: null,
      invoiceId: null, invoiceGeneratedAt: null, deliveryTasksCreatedAt: null, pendingProductionTemplate: null,
      cancelledAt: null, archivedAt: null, emailConfirmationStatus: { $in: [null, 'none'] },
    },
  });
  if (removed) return removed;
  const existing = await Quotation.findById(id).select('revision').lean();
  if (!existing) throw Object.assign(new Error('Quotation not found.'), { status: 404 });
  if (revision !== undefined && existing.revision !== revision)
    throw conflict('This quotation changed. Refresh and try again.');
  throw protectedQuote();
}

async function restoreQuoteEnquiry(quote, session) {
  if (quote.contactId && !await Contact.exists({ _id: quote.contactId }).session(session))
    throw conflict('Restore the linked contact before restoring this quote.');
  if (quote.studioProjectId) {
    const project = await Project.findById(quote.studioProjectId).session(session).lean();
    if (!project || (quote.lead && !same(project.leadId, quote.lead)) ||
        (quote.contactId && ![project.contactId, ...(project.additionalClients || [])].some(id => same(id, quote.contactId))))
      throw conflict('Restore the original project and its client links before restoring this quote.');
  }
  if (!quote.lead) return;
  const lead = await Lead.findById(quote.lead).session(session).lean();
  if (!lead || !same(lead.studioProjectId, quote.studioProjectId))
    throw conflict('Restore the original enquiry link before restoring this quote.');
  // Standalone drafts do not own a pipeline summary. Never replace a newer
  // association when the owner restores a previous project draft.
  if (quote.studioProjectId && !lead.quotationId && lead.status !== 'Converted')
    await setEnquiryQuote(lead, quote, 0, session);
}

module.exports = { deleteDraftQuote, restoreQuoteEnquiry };
