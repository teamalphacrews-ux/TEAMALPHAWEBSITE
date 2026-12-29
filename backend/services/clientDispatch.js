const { createHash } = require('node:crypto');
const Form = require('../models/EnquiryForm');
const Dispatch = require('../models/ClientDispatch');
const Lead = require('../models/Lead');
const Config = require('../models/StudioConfig');
const mail = require('./studioMailer');
const channels = require('./workspaceChannels');
const { currentWorkspace } = require('../saas/tenantContext');
const { accessStatus } = require('../saas/plans');
const { hasFeature } = require('../saas/entitlements');
const { normalizePhone } = require('./whatsappService');
const hash = value => createHash('sha256').update(value).digest('hex');
const { rules, eventRules, byTemplate } = require('../utils/whatsappRules');
const days = count => count * 86400000;
const expiresAt = () => new Date(Date.now() + days(60));
const keyFor = value => hash(currentWorkspace()._id + ':' + value);

function capabilities() {
  const email = mail.mailerReady();
  const workspace = currentWorkspace();
  const payment = hasFeature(workspace, 'paymentReminders');
  const config = channels.channelConfig().whatsapp;
  const telnyx = config?.provider === 'telnyx';
  const webhook = telnyx ? require('../routes/studioTelnyxWebhook') : require('../routes/studioWhatsAppWebhook');
  const callback = telnyx ? webhook.configured(workspace?._id) : webhook.configured();
  const mapped = !!workspace && webhook.mapped(workspace._id);
  const origin = secureOrigin();
  const whatsapp = Object.fromEntries(Object.entries(rules).map(([key, rule]) => [
    key, mapped && callback && !!channels.whatsAppConfig(rule.template, config) && (!rule.feature || hasFeature(workspace, rule.feature)) &&
      (['whatsappReply', 'whatsappPayment'].includes(key) || !!origin),
  ]));
  return { emailReply: email, ownerAlert: email, autoAssign: hasFeature(workspace, 'team'), ...whatsapp, payment, sender: mail.senderAddress(),
    whatsappProvider: telnyx ? 'telnyx' : mapped ? 'meta' : null,
    whatsappSender: mapped, whatsappCallback: callback, httpsLinks: !!origin };
}

function secureOrigin() {
  try {
    const origin = mail.frontendOrigin();
    return origin.startsWith('https://') ? origin : '';
  } catch { return ''; }
}

async function blocked(digits, session) {
  return !!await require('../models/WhatsAppOptOut').exists({ _id: keyFor(digits) }).session(session || null);
}

async function authorizedSender(kind, digits, verify) {
  if (!currentWorkspace() || !capabilities()[byTemplate.get(kind).key]) return false;
  const workspace = await require('../saas/models').Workspace.findById(currentWorkspace()._id).lean();
  const feature = byTemplate.get(kind).feature;
  if (workspace?.state !== 'active' || String(workspace.ownerAccountId) !== String(currentWorkspace().ownerAccountId) ||
      (feature && !hasFeature(workspace, feature)) || !await activeOwner(workspace)) return false;
  return !!(await verify() && !await blocked(digits));
}

async function submitWhatsApp(id, kind, digits, parameters, verify) {
  const authorize = () => authorizedSender(kind, digits, verify);
  if (!await authorize()) return 'skipped';
  const result = await channels.submitTemplate(kind, digits, parameters, undefined, undefined, {
    authorize,
    accepted: messageId => Dispatch.updateOne({ _id: id, state: 'sending' },
      { $set: { providerMessageKey: keyFor(messageId), state: 'submitted' } }),
  });
  return result?.skipped ? 'skipped' : 'submitted';
}

async function activeOwner(workspace = currentWorkspace()) {
  if (!workspace || !['active', 'trialing'].includes(accessStatus(workspace)) || workspace.setupStep != null) return null;
  return require('../saas/models').Account.findOne({ _id: workspace.ownerAccountId, state: 'active',
    frozen: { $ne: true } }).select('email').lean();
}

// Create the work in the same transaction as the enquiry. Delivery is never
// attempted until the transaction commits, even if Mongo retries the callback.
async function queueReplies({ lead, form, owner, session }) {
  const entries = [];
  for (const [kind, key] of Object.entries({ emailReply: lead.formEmailKey,
    whatsappReply: lead.whatsappConsentAt && lead.formPhoneKey, ownerAlert: keyFor(owner.email) })) {
    if (!key || !form[kind]) continue;
    entries.push({ _id: kind + ':' + lead._id, kind, recipientKey: key,
      lead: lead._id, state: 'queued', expiresAt: expiresAt() });
  }
  if (entries.length) await Dispatch.insertMany(entries, { session, ordered: true });
}

function optedInNumber(lead, phone) {
  if (!lead?.whatsappConsentAt || lead.whatsappRevokedAt || lead.status === 'Archived') return '';
  try {
    const digits = normalizePhone(lead.phone, true);
    return digits === normalizePhone(phone, true) && keyFor(digits) === lead.formPhoneKey ? digits : '';
  } catch { return ''; }
}

function sameRecipient(lead, email) {
  const address = String(email || '').trim().toLowerCase();
  return !!lead && mail.singleAddress(address) && address === String(lead.email).toLowerCase() && keyFor(address) === lead.formEmailKey;
}

async function invoicePhone(quote, session) {
  if (!currentWorkspace() || !quote.lead) return '';
  const lead = await Lead.findOne({ _id: quote.lead, status: 'Converted', quotationId: quote._id })
    .select('+formPhoneKey +formEmailKey').session(session || null).lean();
  if (!sameRecipient(lead, quote.email) ||
      (quote.contactId && String(lead.contactId) !== String(quote.contactId)) ||
      (quote.studioProjectId && String(lead.studioProjectId) !== String(quote.studioProjectId))) return '';
  return optedInNumber(lead, lead.phone) ? lead.phone : '';
}

async function sendReply(row, owner, studio) {
  const lead = await Lead.findById(row.lead).select('+formPhoneKey +formEmailKey').lean();
  if (!lead || lead.status === 'Archived' || !await Form.exists({ _id: 'studio', enabled: true, [row.kind]: true })) return 'skipped';
  if (row.kind === 'whatsappReply') {
    const digits = optedInNumber(lead, lead.phone);
    if (!digits || keyFor(digits) !== row.recipientKey) return 'skipped';
    return submitWhatsApp(row._id, 'acknowledgment', digits, [studio], async () =>
      await Form.exists({ _id: 'studio', enabled: true, whatsappReply: true }) &&
      await Lead.exists({ _id: lead._id, phone: lead.phone, formPhoneKey: row.recipientKey,
        whatsappRevokedAt: null, whatsappConsentAt: lead.whatsappConsentAt, status: { $ne: 'Archived' } }));
  } else {
    const alert = row.kind === 'ownerAlert';
    const to = alert ? owner.email : lead.email;
    if (!mail.singleAddress(to) || keyFor(to) !== row.recipientKey) return 'skipped';
    const text = alert
      ? 'A new enquiry is ready to review. Open the details in your studio.\n\n' + mail.frontendOrigin() + '/admin/crm?lead=' + lead._id
      : 'Thank you for getting in touch with ' + studio + '. We received your enquiry and will check availability before confirming a date. No booking or payment has been made.';
    await mail.sendStudioMail({ to, subject: alert ? 'New photography enquiry' : 'We received your enquiry · ' + studio,
      text, html: '<p>' + mail.escapeHtml(text).replace(/\n/g, '<br>') + '</p>' });
  }
  return 'submitted';
}

async function finish(id, submit) {
  let state;
  try { state = await submit(); }
  catch (err) {
    // A timeout may follow a successful submit. Never retry an uncertain send.
    state = err.beforeSubmission ? 'failed' : err.ambiguous || !err.httpStatus || err.httpStatus >= 500 ? 'unknown' : 'failed';
  }
  await Dispatch.updateOne({ _id: id, state: 'sending' }, { $set: { state } });
}

async function runReplies() {
  if (!currentWorkspace() || (!mail.mailerReady() && !channels.whatsAppConfig('acknowledgment'))) return;
  const pending = await Dispatch.exists({ state: 'queued' });
  if (!pending) return;
  const owner = await activeOwner();
  if (!owner) return;
  const studio = await studioName();
  for (let i = 0; i < 12; i++) {
    const row = await Dispatch.findOneAndUpdate({ state: 'queued' }, { $set: { state: 'sending' } },
      { sort: { createdAt: 1 }, new: true }).select('+recipientKey').lean();
    if (!row) break;
    await finish(row._id, () => Date.now() - row.createdAt > days(1) ? 'skipped' : sendReply(row, owner, studio));
  }
}

async function studioName() {
  const config = await Config.findOne({ key: 'studio' }).select('studioName').lean();
  return String(config?.studioName || currentWorkspace().name || 'Photography studio').replace(/[\x00-\x1f]/g, ' ').slice(0, 120);
}

async function paymentChannel() {
  if (!currentWorkspace() || !capabilities().whatsappPayment) return false;
  return !!(await Form.exists({ _id: 'studio', whatsappPayment: true }) && await activeOwner());
}

async function remindOnWhatsApp(invoice, key, owed, date) {
  if (!invoice.leadId || !invoice.clientPhone) return;
  const id = 'payment:' + invoice._id + ':' + key;
  if (await Dispatch.exists({ _id: id })) return;
  const lead = await Lead.findById(invoice.leadId).select('+formPhoneKey +formEmailKey').lean();
  if (!sameRecipient(lead, invoice.clientEmail)) return;
  const digits = optedInNumber(lead, invoice.clientPhone);
  if (!digits || lead.status !== 'Converted' || !await paymentChannel()) return;
  const name = await studioName();
  try {
    await Dispatch.create({ _id: id, kind: 'whatsappPayment', invoice: invoice._id, lead: lead._id, recipientKey: keyFor(digits),
      state: 'sending', expiresAt: expiresAt() });
  } catch (error) { if (error.code === 11000) return; throw error; }
  await finish(id, () => submitWhatsApp(id, 'payment', digits, [name, 'INR ' + (owed / 100).toFixed(2), date], async () => {
    const fresh = await require('../models/Invoice').findOne({ _id: invoice._id, documentStatus: 'Sent',
      paymentReminders: true, status: 'Pending', clientPhone: invoice.clientPhone, clientEmail: invoice.clientEmail, total: invoice.total,
      advancePaid: invoice.advancePaid, editVersion: invoice.editVersion, leadId: lead._id }).lean();
    if (!fresh || await recipient({ leadId: lead._id, phone: fresh.clientPhone, email: fresh.clientEmail,
        contactId: fresh.contactId, projectId: fresh.studioProjectId }, true) !== digits ||
        !require('../utils/documentDefaults').linkIsActive(fresh) || fresh.clientLinkOptions?.showPayments === false ||
        !await require('./paymentReconciliation').canRemindInvoice(fresh) ||
        !await Form.exists({ _id: 'studio', whatsappPayment: true }) ||
        !await Lead.exists({ _id: lead._id, phone: lead.phone, email: lead.email, formPhoneKey: keyFor(digits),
          whatsappConsentAt: lead.whatsappConsentAt, status: 'Converted', whatsappRevokedAt: null })) return false;
    return true;
  }));
  return true;
}
// Bind every private link to the original recipient, even if a lead, contact
// or project is later reassigned. Never infer consent from a saved phone number.
async function recipient(event, paymentOnly = false) {
  if (!event.leadId) return '';
  const lead = await Lead.findById(event.leadId).select('+formPhoneKey +formEmailKey').lean();
  if (!sameRecipient(lead, event.email) || (!paymentOnly && (!lead.whatsappUpdatesAt || lead.whatsappUpdatesAt > event.at)) ||
      (event.contactId && String(lead.contactId) !== String(event.contactId)) ||
      (event.projectId && String(lead.studioProjectId) !== String(event.projectId))) return '';
  const digits = optedInNumber(lead, event.phone || lead.phone);
  if (!digits) return '';
  if (lead.studioProjectId && !await require('../models/StudioProject').exists({
    _id: lead.studioProjectId, contactId: lead.contactId, status: { $ne: 'Archived' },
    $or: [{ leadId: lead._id }, { leadId: null }],
  })) return '';
  if (lead.contactId) {
    const contact = await require('../models/StudioContact').findOne({
      _id: lead.contactId, archived: { $ne: true },
    }).select('email phone').lean();
    if (!contact || !sameRecipient(lead, contact.email) ||
        (contact.phone && !optedInNumber(lead, contact.phone))) return '';
  }
  return digits;
}

async function runClientUpdates(now = new Date()) {
  if (!currentWorkspace() || !channels.channelConfig().whatsapp) return;
  const ready = capabilities();
  const form = await Form.findById('studio').lean();
  const enabled = new Map(eventRules.filter(([key]) => ready[key] && form?.[key] &&
    form.whatsappSince?.[key] instanceof Date).map(([key, rule]) => [rule.template, form.whatsappSince[key]]));
  if (!enabled.size || !await activeOwner()) return;
  const origin = secureOrigin(), name = await studioName();
  const since = new Date(Math.min(...enabled.values()));
  const sources = [];
  if ([...enabled.keys()].some(kind => !kind.startsWith('delivery')))
    sources.push(require('./whatsappDocuments').documentEvents);
  if (enabled.has('delivery') || enabled.has('deliveryReminder'))
    sources.push(require('./whatsappDeliverables').deliveryEvents);
  for (const scan of sources) {
    let claims = 0;
    for await (const event of scan({ since, now, origin })) {
      if (!enabled.has(event.kind) || !(event.at > enabled.get(event.kind))) continue;
      const { key } = byTemplate.get(event.kind);
      const id = key + ':' + keyFor(event.key);
      if (await Dispatch.exists({ _id: id })) continue;
      const digits = await recipient(event);
      if (!digits || await blocked(digits)) continue;
      // Claim the event before any external submission. A crashed or uncertain
      // attempt stays reserved longer than the event's entire eligibility window.
      try {
        await Dispatch.create({ _id: id, kind: key, recipientKey: keyFor(digits), state: 'sending',
          lead: event.leadId, invoice: event.invoiceId, quotation: event.quoteId, task: event.taskId,
          expiresAt: expiresAt() });
      } catch (error) { if (error.code === 11000) continue; throw error; }
      await finish(id, () => submitWhatsApp(id, event.kind, digits, [name, ...event.parameters], async () =>
        secureOrigin() === origin && await Form.exists({ _id: 'studio', [key]: true,
          ['whatsappSince.' + key]: enabled.get(event.kind) }) &&
        await recipient(event) === digits && await event.validate()));
      if (++claims >= 25) break;
    }
  }
}
module.exports = { blocked, runClientUpdates, capabilities, activeOwner, queueReplies, runReplies, optedInNumber, studioName,
  invoicePhone, paymentChannel, remindOnWhatsApp, keyFor };
