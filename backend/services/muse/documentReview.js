'use strict';

const { createHash } = require('node:crypto');
const Invoice = require('../../models/Invoice');
const Quotation = require('../../models/Quotation');
const QuoteDelivery = require('../../models/QuoteDelivery');
const StudioConfig = require('../../models/StudioConfig');
const StudioContact = require('../../models/StudioContact');
const StudioProject = require('../../models/StudioProject');
const Lead = require('../../models/Lead');
const { currentWorkspace } = require('../../saas/tenantContext');
const { parseShareWorkspaceId } = require('../../saas/publicTokens');
const { communicationValues, clientLinkOptions, linkIsActive, dateOnly } = require('../../utils/documentDefaults');
const { expired, tokenHash } = require('../../utils/quoteLifecycle');
const { invoiceIssuer } = require('../../utils/invoiceBranding');
const mailer = require('../studioMailer');

const conflict = () => Object.assign(new Error('This document changed or is no longer an unsent draft. Review it in Studio X OS.'), { status: 409 });
const model = kind => kind === 'quote' ? Quotation : Invoice;

// A native quotation can be revised after sharing. Muse can only edit a
// pristine draft. Check updatedAt as well as the version on the atomic write,
// since issue, share and scheduling can all occur without a version bump.
function draftGuard(kind, doc) {
  const quote = kind === 'quote';
  if (!doc || doc.sharedAt || doc.linkRevokedAt || doc.approvedAt || doc.acceptedAt ||
      (quote ? doc.status !== 'Draft' || doc.invoiceId
        : doc.documentStatus !== 'Draft' || doc.status !== 'Pending' || doc.advancePaid ||
          doc.deliveries?.length || doc.deliveryRequests?.length ||
          (doc.scheduledDelivery?.state && doc.scheduledDelivery.state !== 'cancelled'))) throw conflict();
  return {
    updatedAt: doc.updatedAt ?? { $exists: false },
    sharedAt: { $exists: false },
    ...(quote ? { status: 'Draft', revision: doc.revision } : { documentStatus: 'Draft', status: 'Pending' }),
  };
}

async function editable(kind, doc, input) {
  const guard = draftGuard(kind, doc);
  if (kind === 'quote') {
    if (input.revision !== doc.revision) throw conflict();
    await noPendingQuote(doc);
  } else if (doc.sourceQuotation || input.editVersion !== (doc.editVersion ?? 0)) throw conflict();
  return guard;
}

async function noPendingQuote(doc) {
  if (await QuoteDelivery.exists({ quotation: doc._id, revision: doc.revision,
    status: { $in: ['queued', 'processing', 'unknown'] } })) throw conflict();
}

// An accepted quotation may unlock the linked project. A saved but unrelated
// email must never receive that capability through a connector action.
async function checkQuoteRecipient(doc) {
  const address = doc.email.toLowerCase();
  const lead = doc.lead && await Lead.findById(doc.lead).select('email studioProjectId');
  if (doc.lead && !lead) throw conflict();
  const projectId = doc.studioProjectId || lead?.studioProjectId;
  if (projectId && lead?.studioProjectId && String(projectId) !== String(lead.studioProjectId)) throw conflict();
  if (projectId) {
    const project = await StudioProject.findById(projectId).select('contactId additionalClients');
    if (!project) throw conflict();
    const contacts = [project.contactId, ...(project.additionalClients || [])];
    if (doc.contactId && !contacts.some(id => String(id) === String(doc.contactId))) throw conflict();
    const ids = doc.contactId ? [doc.contactId] : contacts;
    if (!await StudioContact.exists({ _id: { $in: ids }, email: address, archived: { $ne: true } })) throw conflict();
  } else {
    if (lead && lead.email?.toLowerCase() !== address) throw conflict();
    if (doc.contactId && !await StudioContact.exists({ _id: doc.contactId, email: address, archived: { $ne: true } })) throw conflict();
  }
}

function stableJSON(data) {
  return JSON.stringify(data, (_key, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
}

// Bind the full document, including issuer, installment and design fields,
// without returning any private settings. Ignore only bookkeeping produced by
// the native share/claim operation between the approval and SMTP handoff.
function snapshot(kind, doc, studio) {
  const quote = kind === 'quote';
  if (!doc || !linkIsActive(doc) || (quote ? expired(doc) : doc.clientLinkOptions?.showPayments === false)) throw conflict();
  const recipient = quote ? doc.email : doc.clientEmail;
  const amount = quote ? doc.totalPaise / 100 : doc.total;
  if (!mailer.singleAddress(recipient) || !Number.isFinite(amount) || amount < 0) {
    throw Object.assign(new Error('Check the client email and total in Studio X OS.'), { status: 400 });
  }
  const sender = mailer.senderAddress({ muse: true });
  if (!mailer.mailerReady({ muse: true }) || !mailer.singleAddress(sender)) {
    throw Object.assign(new Error('Studio document email is not configured.'), { status: 503 });
  }
  const document = doc.toObject?.() || { ...doc };
  for (const key of ['__v', 'updatedAt', 'sharedAt', 'shareToken', 'shareTokenHash', 'linkExpiresAt', 'deliveryRequests']) delete document[key];
  if (quote) {
    delete document.status;
    if (doc.status === 'Sent' && document.timeline?.at(-1)?.kind === 'shared') document.timeline = document.timeline.slice(0, -1);
  }
  document.clientLinkOptions = clientLinkOptions({}, document.clientLinkOptions);
  const documentId = String(doc._id);
  const number = doc.documentNumber || (quote
    ? (studio.invoicePrefix || 'TA') + '-Q-' + documentId.slice(-6).toUpperCase()
    : 'INV-' + documentId.slice(-8).toUpperCase());
  const defaults = communicationValues(studio, kind, doc);
  const subject = defaults.subject.trim();
  if (!subject || /[\x00-\x1f\x7f]/.test(defaults.subject) || defaults.subject.length > 200 ||
      !defaults.message.trim() || defaults.message.length > (quote ? 8000 : 12000)) throw conflict();
  const message = quote
    ? defaults.message.trim() + '\n\n' + (studio.studioName || 'Team Alpha') + '\n' + (doc.documentNumber || 'Quotation')
    : defaults.message;
  const revision = createHash('sha256').update(stableJSON({
    kind, document, number, sender, subject, message, origin: mailer.frontendOrigin(),
    workspace: currentWorkspace()?._id, studioName: studio.studioName, communication: studio.communication,
    issuer: invoiceIssuer(studio, document.issuer || {}),
  })).digest('hex');
  const due = quote ? (doc.expiryEnabled !== false && doc.validUntil) : doc.dueDate;
  const terms = [due && (quote ? 'Valid through ' : 'Due ') + dateOnly(due), doc.terms].filter(Boolean).join('\n');
  return { documentId, number, recipient, amount, currency: doc.currency || 'INR', sender, subject, message, terms, revision };
}

async function review(kind, id) {
  if (!currentWorkspace()) throw conflict();
  const doc = await model(kind).findById(id);
  if (!doc) throw Object.assign(new Error('Document not found.'), { status: 404 });
  draftGuard(kind, doc);
  const summary = snapshot(kind, doc, await StudioConfig.findOne({ key: 'studio' }) || {});
  if (kind === 'quote') await Promise.all([noPendingQuote(doc), checkQuoteRecipient(doc)]);
  return summary;
}

// Only server-side dispatch may supply approval. Never take a digest or
// recipient override from the native HTTP request body.
async function verifyDraft(kind, doc, studio, approval) {
  const guard = draftGuard(kind, doc);
  if (snapshot(kind, doc, studio || {}).revision !== approval.revision) throw conflict();
  if (kind === 'quote') await Promise.all([noPendingQuote(doc), checkQuoteRecipient(doc)]);
  return guard;
}

async function checkDelivery({ kind, id, revision, url }, studio, to, subject, text) {
  if (!['quote', 'invoice'].includes(kind)) throw conflict();
  const doc = await model(kind).findById(id).select('+shareTokenHash');
  const quote = kind === 'quote';
  const token = url.split('/').at(-1);
  if (!doc || (quote ? doc.status !== 'Sent' : doc.documentStatus !== 'Draft') ||
      parseShareWorkspaceId(token) !== currentWorkspace()?._id || url !== mailer.frontendOrigin() + '/' + kind + '/' + token ||
      !doc.shareTokenHash || tokenHash(token) !== doc.shareTokenHash) throw conflict();
  const current = snapshot(kind, doc, studio);
  const expectedText = current.message + (quote ? '\n' : '\n\nView invoice: ') + url;
  if (current.revision !== revision || to !== current.recipient || subject !== current.subject || text !== expectedText) throw conflict();
  if (quote) await checkQuoteRecipient(doc);
}

module.exports = { review, verifyDraft, editable, checkDelivery };
