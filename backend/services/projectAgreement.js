const crypto = require('node:crypto');
const Document = require('../models/ContactDocument');
const Project = require('../models/StudioProject');
const Contact = require('../models/StudioContact');
const Quote = require('../models/Quotation');
const { identifier } = require('../utils/contactRecords');
const { linkIsActive } = require('../utils/documentDefaults');
const { tokenHash } = require('../utils/quoteLifecycle');
const mail = require('./studioMailer');
const { currentWorkspace } = require('../saas/tenantContext');
const approval = require('./whatsappApproval');

const consent = 'I have read these terms and agree to sign this version of the contract electronically.';
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const changed = () => fail(409, 'This contract has changed. Refresh the project and review the latest version.');
const invalidCode = () => fail(400, 'This code is incorrect or expired. Check the most recent email or request another code.');
const address = quote => String(quote.email || '').trim().toLowerCase();
const configured = () => mail.mailerReady() && Buffer.byteLength(process.env.JWT_SECRET?.trim() || '') >= 32;
const unavailable = () => fail(503, 'Email verification is unavailable. Please contact the studio.');
const digest = (quote, version, title, content, consentText = consent) => crypto.createHash('sha256')
  .update(JSON.stringify(['sx-contract-v1', currentWorkspace()?._id, quote._id, quote.revision,
    quote.contactId, quote.studioProjectId, address(quote), version, title, content, consentText]))
  .digest('hex');
const challenge = (record, token, nonce, code) => crypto.createHmac('sha256', process.env.JWT_SECRET)
  .update(JSON.stringify(['sx-sign-v1', record._id, record.agreement.digest, tokenHash(token), nonce, code]))
  .digest();
const fields = (body = {}) => {
  const { title, content } = body || {};
  if (typeof title !== 'string' || title.length > 200 || !title.trim() || /[\x00-\x1f]/.test(title))
    fail(400, 'Enter a title of up to 200 characters.');
  if (typeof content !== 'string' || content.length > 50000 || !content.trim() || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(content))
    fail(400, 'Enter contract terms of up to 50,000 characters.');
  return { title: title.trim(), content: content.trim() };
};
const templateFilter = { type: 'Contract', status: 'Template', contactId: null, studioProjectId: null };
async function templates() {
  return { emailReady: configured(), whatsappVerification: approval.requested('contract'), templates: await Document.find(templateFilter)
    .select('title content').sort({ title: 1 }).lean() };
}
async function saveTemplate(body) {
  return Document.create({ ...templateFilter, ...fields(body) });
}
async function removeTemplate(id) {
  const result = await Document.deleteOne({ ...templateFilter, _id: identifier(id, 'Template') });
  if (!result.deletedCount) fail(404, 'Template not found.');
  return { removed: true };
}
function member(req) {
  if (!require('../utils/moduleAccess').hasFullAccess(req.user) || req.workspaceRole === 'staff')
    fail(403, 'A studio owner or administrator with full access is required.');
}
async function publish(body, actor) {
  const whatsapp = approval.requested('contract');
  if (!whatsapp && !configured()) fail(409, 'Set up outgoing studio email before publishing a contract for signing.');
  if (whatsapp !== (body?.whatsappVerification === true)) changed();
  if (body?.confirm !== true) fail(400, 'Review the contract and confirm publication.');
  const text = fields(body);
  const studioProjectId = identifier(body.studioProjectId, 'Project');
  const contactId = identifier(body.contactId, 'Client');
  const quoteId = identifier(body.quoteId, 'Quote');
  const target = { studioProjectId, contactId, type: 'Contract' };
  if (whatsapp) await approval.verifySetup('contract');
  return Quote.db.transaction(async session => {
    // Serialize publication on the accepted quotation. A concurrent publisher
    // must retry and will see the pending/signed version before any insert.
    const quote = await Quote.findOneAndUpdate({
      _id: quoteId, contactId, studioProjectId, status: 'Accepted', shareTokenHash: { $type: 'string' },
    }, { $inc: { agreementVersion: 1 } }, { returnDocument: 'after', session });
    if (!quote || !linkIsActive(quote)) fail(409, 'Choose an accepted quote with an active Smart Link for this project’s primary client.');
    const contact = await Contact.findOne({ _id: contactId, archived: { $ne: true } }).session(session);
    if (!contact || !mail.singleAddress(address(quote)) || address(quote) !== address(contact) ||
        address(contact) !== body.recipient)
      fail(409, 'Check that the primary client and the accepted quote have the same current email.');
    if (!await Project.exists({ _id: studioProjectId, contactId, status: { $ne: 'Archived' } }).session(session)) changed();
    if (await Document.exists({ 'agreement.quote': quoteId, status: { $in: ['Pending', 'Signed'] } }).session(session))
      fail(409, 'This quote already has a pending or signed contract. Withdraw a pending version before replacing it.');
    const version = quote.agreementVersion;
    const values = { ...text, status: 'Pending', agreement: {
      quote: quoteId, quoteNumber: quote.documentNumber, quoteRevision: quote.revision,
      version, consent, publishedAt: new Date(), publishedBy: actor, digest: digest(quote, version, text.title, text.content),
    } };
    if (whatsapp) {
      const destination = await approval.target(quote, values.agreement, session);
      if (body.recipientPhone !== contact.phone) changed();
      values.agreement.whatsappApproval = destination.binding;
    }
    if (body.draftId) {
      if (typeof body.updatedAt !== 'string' || !Number.isFinite(Date.parse(body.updatedAt))) changed();
      const existing = await Document.findOneAndUpdate({
        ...target, _id: identifier(body.draftId, 'Draft'), status: 'Draft', updatedAt: body.updatedAt,
      }, { $set: values }, { session, returnDocument: 'after', runValidators: true });
      if (!existing) changed();
      return existing;
    }
    const [created] = await Document.create([{ ...target, ...values }], { session });
    return created;
  });
}
async function withdraw(id, body) {
  if (body?.confirm !== true || typeof body.digest !== 'string') changed();
  const result = await Document.findOneAndUpdate({
    _id: identifier(id, 'Contract'), type: 'Contract', status: 'Pending', 'agreement.digest': body.digest,
  }, { $set: { status: 'Withdrawn', 'agreement.withdrawnAt': new Date() }, $unset: { signingSecret: 1 } }, { returnDocument: 'after' });
  if (!result) changed();
  return { withdrawn: true };
}
const active = quote => ({
  type: 'Contract', contactId: quote.contactId, studioProjectId: quote.studioProjectId,
  'agreement.quote': quote._id, 'agreement.version': quote.agreementVersion, 'agreement.quoteRevision': quote.revision,
});
async function matching(quote) {
  if (!quote.agreementVersion || !quote.studioProjectId || !quote.contactId || quote.status !== 'Accepted' || !linkIsActive(quote)) return null;
  const record = await Document.findOne({ ...active(quote), status: { $in: ['Pending', 'Signed'] } });
  if (!record || digest(quote, quote.agreementVersion, record.title, record.content, record.agreement.consent) !== record.agreement.digest) return null;
  if (!await Project.exists({ _id: quote.studioProjectId, contactId: quote.contactId, status: { $ne: 'Archived' } })) return null;
  return record;
}
async function clientView(quote) {
  const record = await matching(quote);
  if (!record) return null;
  const { version, digest, publishedAt, signedBy, signedAt, consent } = record.agreement;
  return { title: record.title, content: record.content, status: record.status,
    quoteNumber: record.agreement.quoteNumber, version, digest, publishedAt, signedBy, signedAt, consent,
    ...(record.agreement.whatsappApproval
      ? { whatsappVerification: true, verification: record.agreement.verification }
      : { emailHint: address(quote).replace(/^(.).*@/, '$1•••@') }) };
}
async function pending(quote, body) {
  const workspace = currentWorkspace();
  const record = await matching(quote);
  if (!record || record.status !== 'Pending' || body?.digest !== record.agreement.digest) changed();
  if (!record.agreement.whatsappApproval &&
      (!configured() || (workspace && !['trialing', 'active'].includes(require('../saas/plans').accessStatus(workspace))))) unavailable();
  if (!await Contact.exists({ _id: quote.contactId, email: address(quote), archived: { $ne: true } })) changed();
  return { record, filter: { _id: record._id, ...active(quote), status: 'Pending', 'agreement.digest': record.agreement.digest } };
}
const minute = 60000;
async function issueCode(quote, token, body) {
  const { record, filter } = await pending(quote, body);
  if (record.agreement.whatsappApproval) return approval.issue(quote, token, body, record);
  const time = Date.now();
  const nonce = crypto.randomBytes(16).toString('hex');
  const code = crypto.randomInt(1000000).toString().padStart(6, '0');
  const window = new Date(time - 60 * minute);
  const values = { hash: challenge(record, token, nonce, code).toString('hex'), nonce, remaining: 0,
    requestedAt: new Date(time), expiresAt: new Date(time + 10 * minute) };
  // Reserve before sending. Concurrent requests cannot bypass the cooldown
  // or the four-per-hour ceiling. Late mail responses cannot re-arm old codes.
  const reserve = await Document.updateOne({
    ...filter,
    $or: [{ 'signingSecret.requestedAt': null }, { 'signingSecret.requestedAt': { $lte: new Date(time - minute) } }],
    $and: [{ $or: [{ 'signingSecret.windowStart': null }, { 'signingSecret.windowStart': { $lte: window } },
      { 'signingSecret.sentCount': { $lt: 4 } }] }],
  }, [{ $set: { signingSecret: { ...values,
    windowStart: { $cond: [{ $gt: ['$signingSecret.windowStart', window] }, '$signingSecret.windowStart', new Date(time)] },
    sentCount: { $cond: [{ $gt: ['$signingSecret.windowStart', window] }, { $add: ['$signingSecret.sentCount', 1] }, 1] },
  } } }], { timestamps: false, updatePipeline: true });
  if (!reserve.matchedCount) fail(429, 'Wait a minute before requesting a new code. Up to four codes are available per hour.');
  const current = { ...filter, 'signingSecret.nonce': nonce };
  try {
    const result = await mail.sendStudioMail({
      to: address(quote), subject: 'Your contract verification code',
      text: ['Your one-time code to sign the contract for quote ' + (quote.documentNumber || 'on your Smart Link') +
        ' (version ' + record.agreement.version + ')', code,
        'This code expires in 10 minutes. Only enter it on the Smart Link after reviewing the terms.',
        'Never share this code. If you did not request it, ignore this email.'].join('\n\n'),
    });
    if (!result?.accepted) unavailable();
  } catch {
    await Document.updateOne(current, { $unset: { 'signingSecret.hash': 1 } }, { timestamps: false });
    unavailable();
  }
  const armed = await Document.updateOne(current, { $set: { 'signingSecret.remaining': 5 } }, { timestamps: false });
  if (!armed.matchedCount) changed();
  return { expiresAt: values.expiresAt, resendAfter: new Date(time + minute) };
}
async function sign(quote, token, body) {
  const { record, filter } = await pending(quote, body);
  if (body.consent !== true || typeof body.name !== 'string' || !body.name.trim() ||
      body.name.length > 120 || /[\x00-\x1f]/.test(body.name)) fail(400, 'Enter your name and agree to the displayed contract.');
  const whatsapp = record.agreement.whatsappApproval;
  const consume = whatsapp && await approval.authorize(quote, token, body, record);
  if (!whatsapp) {
    if (typeof body.code !== 'string' || !/^\d{6}$/.test(body.code)) invalidCode();
    const reservation = await Document.findOneAndUpdate({
      ...filter, 'signingSecret.expiresAt': { $gt: new Date() }, 'signingSecret.remaining': { $gt: 0 },
    }, { $inc: { 'signingSecret.remaining': -1 } }, { returnDocument: 'after', timestamps: false }).select('+signingSecret');
    const saved = reservation?.signingSecret;
    if (!saved || !/^[a-f0-9]{64}$/.test(saved.hash) || !crypto.timingSafeEqual(Buffer.from(saved.hash, 'hex'), challenge(record, token, saved.nonce, body.code))) invalidCode();
    filter['signingSecret.nonce'] = saved.nonce;
  }
  // Claim the quote in the same transaction, so revocation, revision or
  // rotation of the Smart Link cannot race a successful confirmation.
  const signedAt = new Date();
  await Quote.db.transaction(async session => {
    if (consume) await consume(session);
    const claim = await Quote.updateOne({
      _id: quote._id, email: quote.email, status: 'Accepted', revision: quote.revision, agreementVersion: quote.agreementVersion,
      contactId: quote.contactId, studioProjectId: quote.studioProjectId, shareTokenHash: tokenHash(token),
      linkRevokedAt: null, $or: [{ linkExpiresAt: null }, { linkExpiresAt: { $gt: signedAt } }],
    }, { $push: { timeline: { kind: 'contract', message: whatsapp ? 'Contract signed by WhatsApp verification.' :
      'Contract signed by email verification.', at: signedAt } } }, { session });
    if (!claim.matchedCount) changed();
    const result = await Document.updateOne({ ...filter, 'agreement.whatsappApproval': whatsapp || null,
      ...(!whatsapp && { 'signingSecret.expiresAt': { $gt: new Date() } }),
      title: record.title, content: record.content,
    }, { $unset: { signingSecret: 1 }, $set: {
      status: 'Signed', 'agreement.signedBy': body.name.trim(), 'agreement.signedAt': signedAt,
      ...(whatsapp ? { 'agreement.verification': 'WhatsApp code' } :
        { 'agreement.verifiedEmail': address(quote), 'agreement.verification': 'Email code' }),
    } }, { session });
    if (!result.matchedCount) changed();
  });
  return { signedBy: body.name.trim(), signedAt, status: 'Signed', ...(whatsapp && { verification: 'WhatsApp code' }) };
}
module.exports = { member, templates, saveTemplate, removeTemplate, publish, withdraw, clientView, issueCode, sign };
