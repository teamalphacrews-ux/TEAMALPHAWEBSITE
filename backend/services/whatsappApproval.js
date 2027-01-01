const crypto = require('node:crypto');
const { currentWorkspace } = require('../saas/tenantContext');
const { parseShareWorkspaceId } = require('../saas/publicTokens');
const { tokenHash, expired } = require('../utils/quoteLifecycle');
const { linkIsActive } = require('../utils/documentDefaults');
const channels = require('./workspaceChannels');
const provider = require('./whatsappService');
const Challenge = require('../models/ApprovalChallenge');

const minute = 60000;
const fail = (status, message) => { throw Object.assign(new Error(message), { status, approvalError: true }); };
const unavailable = () => fail(503, 'WhatsApp verification is unavailable. Please contact the studio.');
const changed = () => fail(409, 'The document or recipient changed. Contact the studio to review the latest version.');
const incorrect = () => fail(400, 'Check the latest WhatsApp code and the name you entered, or request a new code.');
const id = value => String(value?._id || value || '');
const email = value => String(value || '').trim().toLowerCase();
const digits = phone => { try { return provider.normalizePhone(phone, true); } catch { return ''; } };
const requested = kind => channels.channelConfig().whatsapp?.approval?.[kind] === true;
const quoteConsent = 'I agree to the services, total and terms of this quotation.';
function mac(...parts) {
  const secret = process.env.SAAS_APPROVAL_SECRET;
  if (Buffer.byteLength(secret?.trim() || '') < 32) unavailable();
  return crypto.createHmac('sha256', secret).update(JSON.stringify(['studio-approval-v1', currentWorkspace()?._id, ...parts])).digest('hex');
}

// Authentication is separate from the UTILITY message registry. Meta returns a
// URL button for a COPY_CODE template. Only accept the pinned, approved template.
function approved(item, config) {
  if (item?.id !== config.approval.templateId || item.name !== config.template ||
      item.language !== config.language || item.status !== 'APPROVED' || item.category !== 'AUTHENTICATION' ||
      item.parameter_format === 'NAMED' || !Array.isArray(item.components)) return false;
  const body = item.components.find(c => c.type === 'BODY');
  const footer = item.components.find(c => c.type === 'FOOTER');
  const buttons = item.components.find(c => c.type === 'BUTTONS')?.buttons;
  if (item.components.length !== (footer ? 3 : 2) || (footer && footer.code_expiration_minutes !== 5) ||
      !/^[^{}]*\{\{1\}\}[^{}]*$/.test(body?.text || '') || buttons?.length !== 1 || buttons[0].type !== 'URL') return false;
  try {
    const url = new URL(buttons[0].url);
    return url.origin === 'https://www.whatsapp.com' && !url.username && !url.password &&
      url.pathname === '/otp/code/' && url.searchParams.get('otp_type') === 'COPY_CODE' &&
      url.searchParams.get('code') === 'otp{{1}}';
  } catch { return false; }
}

// Only these flags and issue names can leave the backend. Loading settings
// must be offline, even if a template is configured and both controls are off.
function setup() {
  const workspace = currentWorkspace();
  const raw = channels.channelConfig().whatsapp;
  const approval = raw?.approval;
  const config = channels.senderConfig(raw, approval?.template);
  const webhook = require('../routes/studioWhatsAppWebhook');
  const missing = [];
  if (!workspace || workspace.state !== 'active' || workspace.planId === 'free') missing.push('workspace');
  if (!webhook.configured()) missing.push('webhook');
  if (!workspace || !webhook.mapped(workspace._id) || !channels.senderConfig(raw, 'approval')) missing.push('sender');
  if (typeof approval?.template !== 'string' || !/^[a-z0-9_]{1,512}$/.test(approval.template) ||
      typeof approval?.templateId !== 'string' ||
      !/^\d{5,30}$/.test(approval.templateId)) missing.push('template');
  if (Buffer.byteLength(process.env.SAAS_APPROVAL_SECRET?.trim() || '') < 32) missing.push('key');
  return { config, status: { quote: approval?.quote === true, contract: approval?.contract === true, missing } };
}
const ownerStatus = () => setup().status;

async function configuration(kind) {
  const workspace = currentWorkspace();
  const { config, status } = setup();
  if (!config || status.missing.length || status[kind] !== true) unavailable();
  const fresh = await require('../saas/models').Workspace.findById(workspace._id).lean();
  if (fresh?.state !== 'active' || fresh.planId === 'free' || id(fresh.ownerAccountId) !== id(workspace.ownerAccountId) ||
      !await require('./clientDispatch').activeOwner(fresh)) unavailable();
  return config;
}

async function inspect(config, graph) {
  try { await channels.checkSender(config, graph); }
  catch { return 'sender'; }
  try {
    const { businessAccountId, token, version, template: name } = config;
    const result = await graph({ token, version, path: businessAccountId + '/message_templates',
      query: { name, fields: 'id,name,language,status,category,components,parameter_format', limit: 100 } });
    if (!Array.isArray(result.data)) return 'unavailable';
    const item = result.data.find(row => row?.id === config.approval.templateId &&
      row.name === name && row.language === config.language);
    if (!item) return 'missing';
    if (item.status !== 'APPROVED') return 'unapproved';
    return approved(item, config) ? 'approved' : 'ineligible';
  } catch { return 'unavailable'; }
}

async function inspectForOwner() {
  const { config, status } = setup();
  if (!config || status.missing.length) return status;
  const result = await inspect(config, provider.createGraphRequest());
  return { ...status, result, checkedAt: new Date() };
}

async function verifySetup(kind, graph = provider.createGraphRequest()) {
  const config = await configuration(kind);
  if (await inspect(config, graph) !== 'approved') unavailable();
  return config;
}

async function target(quote, agreement, session = null) {
  if (!currentWorkspace() || !quote.contactId || !channels.singleAddress(email(quote.email)) ||
      quote.archivedAt || quote.cancelledAt) changed();
  const contact = await require('../models/StudioContact').findOne({
    _id: quote.contactId, email: email(quote.email), archived: { $ne: true },
  }).select('phone').session(session).lean();
  const phone = digits(contact?.phone);
  if (!phone || (quote.clientPhone && digits(quote.clientPhone) !== phone) ||
      await require('./clientDispatch').blocked(phone, session)) changed();
  if (quote.studioProjectId && !await require('../models/StudioProject').exists({
    _id: quote.studioProjectId, contactId: quote.contactId, status: { $ne: 'Archived' },
  }).session(session)) changed();
  const bind = purpose => mac('recipient', quote._id, quote.revision, quote.contactId, quote.studioProjectId,
    email(quote.email), phone, quote.documentNumber, quote.clientName, quote.title, quote.totalPaise,
    quote.terms, quote.notes, quote.issueDate, quote.expiryEnabled, quote.validUntil,
    quote.subtotalPaise, quote.discountType, quote.discountValue, quote.discountPaise, quote.taxRateBps, quote.taxPaise,
    quote.softCopyDeliverables, quote.albumOptions,
    quote.items?.map(i => [i.title, i.description, i.quantity, i.unitPricePaise]),
    purpose);
  const quoteBinding = bind(['quote', quoteConsent]);
  // A verified quote can have no explicit clientPhone. A subsequent phone
  // change on the linked contact must not silently redirect its contract.
  if (agreement && quote.whatsappApproval && quote.whatsappApproval !== quoteBinding) changed();
  const binding = agreement ? bind(['contract', agreement.digest, agreement.version, agreement.consent]) : quoteBinding;
  return { binding, phone };
}

function assent(body, contract) {
  const name = contract ? body?.name : body?.acceptedBy;
  if (body?.consent !== true || typeof name !== 'string' || !name.trim() || name.length > 120 ||
      /[\x00-\x1f]/.test(name)) fail(400, 'Enter your name and confirm you agree to this version.');
  return name.trim();
}

async function context(quote, token, body, record, session = null) {
  const agreement = record?.agreement;
  const binding = agreement ? agreement.whatsappApproval : quote.whatsappApproval;
  const kind = agreement ? 'contract' : 'quote';
  const name = assent(body, !!agreement);
  if (!binding || parseShareWorkspaceId(token) !== id(currentWorkspace()) ||
      (agreement ? body.digest !== agreement.digest : body.revision !== quote.revision)) changed();
  const live = await require('../models/Quotation').findOne({
    _id: quote._id, revision: quote.revision, shareTokenHash: tokenHash(token),
    status: agreement ? 'Accepted' : 'Sent', archivedAt: null, cancelledAt: null,
    ...(agreement ? { agreementVersion: agreement.version } : { whatsappApproval: binding }),
  }).session(session);
  if (!live || !linkIsActive(live) || (!agreement && expired(live))) changed();
  if (agreement && !await require('../models/ContactDocument').exists({
    _id: record._id, status: 'Pending', type: 'Contract', 'agreement.quote': live._id,
    'agreement.version': agreement.version, 'agreement.digest': agreement.digest,
    'agreement.whatsappApproval': binding, 'agreement.consent': agreement.consent,
    title: record.title, content: record.content, contactId: live.contactId, studioProjectId: live.studioProjectId,
  }).session(session)) changed();
  const destination = await target(live, agreement, session);
  if (destination.binding !== binding) changed();
  const phone = destination.phone;
  return { kind, phone, _id: mac('phone', phone),
    context: mac('assent', kind, binding, tokenHash(token), record?._id, name) };
}

async function issue(quote, token, body, record) {
  if (body?.requestWhatsApp !== true) fail(400, 'Request a WhatsApp code to continue.');
  const bound = await context(quote, token, body, record);
  const { kind, _id, phone } = bound;
  if (!requested(kind)) unavailable();
  const now = Date.now(), window = new Date(now - 60 * minute);
  const code = crypto.randomInt(1000000).toString().padStart(6, '0');
  const nonce = crypto.randomBytes(16).toString('hex');
  const expiresAt = new Date(now + 5 * minute);
  const proof = mac('proof', bound.context, nonce, code);
  try {
    await Challenge.updateOne({
      _id, $or: [{ requestedAt: null }, { requestedAt: { $lte: new Date(now - minute) } }],
      $and: [{ $or: [{ windowStart: null }, { windowStart: { $lte: window } }, { sentCount: { $lt: 4 } }] }],
    }, [{ $set: { nonce, context: bound.context, proof, expiresAt, remaining: 0,
      requestedAt: new Date(now), purgeAt: new Date(now + 61 * minute),
      windowStart: { $cond: [{ $gt: ['$windowStart', window] }, '$windowStart', new Date(now)] },
      sentCount: { $cond: [{ $gt: ['$windowStart', window] }, { $add: ['$sentCount', 1] }, 1] },
    } }], { upsert: true, updatePipeline: true });
  } catch (error) {
    if (error.code === 11000) fail(429, 'Wait a minute before requesting another code. Up to four codes are available per hour.');
    unavailable();
  }
  const filter = { _id, nonce };
  try {
    const graph = provider.createGraphRequest();
    const config = await verifySetup(kind, graph);
    // The metadata checks can take time. Do not send after a rotation,
    // withdrawal, phone edit, STOP, or superseding reservation.
    if (JSON.stringify(await configuration(kind)) !== JSON.stringify(config) ||
        (await context(quote, token, body, record)).context !== bound.context ||
        !await Challenge.exists({ ...filter, expiresAt: { $gt: new Date() } })) changed();
    const { token: credential, version, phoneNumberId, language, template: name } = config;
    const parameters = [{ type: 'text', text: code }];
    const result = await graph({ method: 'POST', version, token: credential, path: phoneNumberId + '/messages',
      body: { messaging_product: 'whatsapp', recipient_type: 'individual', to: phone, type: 'template',
        template: { name, language: { code: language }, components: [
          { type: 'body', parameters }, { type: 'button', sub_type: 'url', index: '0', parameters },
        ] } } });
    const messageId = result?.messages?.[0]?.id;
    const recipient = result?.contacts?.[0];
    if (typeof messageId !== 'string' || !messageId || messageId.length > 300 ||
        result.messages.length !== 1 || result.contacts?.length !== 1 ||
        digits(recipient?.input?.replace(/^\+?/, '+')) !== phone ||
        (recipient.wa_id !== undefined && recipient.wa_id !== phone)) unavailable();
    const armed = await Challenge.updateOne({ ...filter, expiresAt: { $gt: new Date() } }, { $set: { remaining: 5 } });
    if (!armed.matchedCount) changed();
  } catch {
    await Challenge.updateOne(filter, { $unset: { proof: 1 }, $set: { remaining: 0 } });
    unavailable();
  }
  return { expiresAt, resendAfter: new Date(now + minute) };
}

// Decrement before comparison, outside the subsequent transaction. A rejected
// attempt cannot recover its budget by causing the document write to roll back.
async function authorize(quote, token, body, record) {
  if (typeof body?.code !== 'string' || !/^\d{6}$/.test(body.code)) incorrect();
  const bound = await context(quote, token, body, record);
  await configuration(bound.kind);
  const filter = { _id: bound._id, context: bound.context };
  const row = await Challenge.findOneAndUpdate({ ...filter, expiresAt: { $gt: new Date() }, remaining: { $gt: 0 } },
    { $inc: { remaining: -1 } }, { returnDocument: 'after' }).select('+proof').lean();
  if (!/^[a-f0-9]{64}$/.test(row?.proof) || !crypto.timingSafeEqual(Buffer.from(row.proof, 'hex'),
    Buffer.from(mac('proof', bound.context, row.nonce, body.code), 'hex'))) incorrect();
  return async session => {
    if (!session || (await context(quote, token, body, record, session)).context !== bound.context) changed();
    const result = await Challenge.updateOne({ ...filter, nonce: row.nonce, proof: row.proof, expiresAt: { $gt: new Date() } },
      { $unset: { proof: 1 }, $set: { remaining: 0 } }, { session });
    if (!result.matchedCount) incorrect();
  };
}

module.exports = { requested, verifySetup, target, issue, authorize, quoteConsent, ownerStatus, inspectForOwner };
