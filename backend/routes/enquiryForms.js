const express = require('express');
const Form = require('../models/EnquiryForm');
const Dispatch = require('../models/ClientDispatch');
const Lead = require('../models/Lead');
const Notification = require('../models/Notification');
const Lease = require('../models/StudioOperationLease');
const { currentWorkspace } = require('../saas/tenantContext');
const { createShareToken } = require('../saas/publicTokens');
const { accessFilter } = require('../saas/plans');
const { normalizePhone } = require('../services/whatsappService');
const { singleAddress } = require('../services/studioMailer');
const { rules } = require('../utils/whatsappRules');
const metaConnection = require('../services/studioMetaConnection');
const { keyFor, blocked, capabilities, deliveryReceipts, activeOwner, queueReplies, studioName } = require('../services/clientDispatch');
// Form dates are calendar values. Add days to the studio's local YYYY-MM-DD,
// then store UTC midnight like the existing enquiry editor.
function followUpDate(now, timezone, days) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(now);
  return new Date(Date.parse(today) + days * 86400000);
}

const publicForm = express.Router();
const manage = express.Router();
const unavailable = 'This enquiry form is closed. Please contact the studio directly.';
const unavailableService = 'We could not confirm your enquiry. Please retry with the same details.';
const fail = (status, message) => { throw Object.assign(new Error(message), { intakeStatus: status }); };
const fields = ['enabled', 'emailReply', 'ownerAlert', 'autoAssign', ...Object.keys(rules)];
const offersWhatsApp = (form, ready) => Object.entries(rules).some(([key, rule]) =>
  !rule.audience && form[key] && ready[key]);
function ownerPhone(form) {
  const target = form?.ownerWhatsApp;
  return target?.consentAt && String(target.owner) === String(currentWorkspace().ownerAccountId)
    ? '+' + target.digits : '';
}
const safeForm = form => ({ version: form?.version ?? 0, followUpDays: form?.followUpDays ?? 1,
  ...Object.fromEntries(fields.map(key => [key, !!form?.[key]])),
  whatsappOwnerPhone: ownerPhone(form), whatsappOwnerConsent: !!ownerPhone(form),
  path: form?.enabled ? '/enquiry/' + form.token : '' });

function handle(action, fallback) {
  return async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { await action(req, res); }
    catch (error) {
      if (error.feature === 'records') return res.status(409).json({ error: unavailable });
      res.status(error.intakeStatus || 503).json({ error: error.intakeStatus ? error.message : fallback || 'Please refresh and try again.' });
    }
  };
}

manage.use(require('../middleware/auth'), require('../middleware/requireAdmin'), (req, res, next) => {
  if (!currentWorkspace() || req.saas?.membership.role !== 'owner' || req.museOperation)
    return res.status(403).json({ error: 'Only the studio owner can manage this form.' });
  next();
});

function loadSender(_req, res, next) {
  return metaConnection.withSender(next).catch(() => res.status(503).json({ error: 'Studio messaging settings are unavailable.' }));
}
manage.use(loadSender);
publicForm.use(loadSender);

manage.post('/connect-whatsapp', handle(async (req, res) => {
  if (!req.is('application/json') || Number(req.get('content-length')) > 8192) fail(400, 'Check the connection request.');
  const workspace = currentWorkspace();
  if (workspace.planId === 'free' || !await activeOwner()) fail(403, 'An active studio owner is required.');
  const result = await require('../services/studioArchiveGate').withShared(async () => {
    const form = await Form.findById('studio').lean();
    if (Object.keys(rules).some(key => form?.[key])) fail(409, 'Turn off existing WhatsApp automations before connecting a number.');
    await takeSlot('whatsapp-connect', 8, 600000, null, new Date());
    return metaConnection.connect(req.body);
  }, { integrations: true, rejectPaused: true });
  res.json(result);
}, 'Unable to connect with Meta. Check business permissions and restart setup.'));

async function ownerView(form) {
  const recent = await Dispatch.find().sort({ createdAt: -1 }).limit(40).select('kind state createdAt updatedAt lead invoice quotation task event project photographer').lean();
  for (const row of recent) {
    if (row.state === 'sending' && Date.now() - row.updatedAt > 180000) row.state = 'unknown';
  }
  return { form: safeForm(form), connection: metaConnection.ownerStatus(), channels: capabilities(), delivery: await deliveryReceipts(), recent,
    approval: require('../services/whatsappApproval').ownerStatus() };
}
manage.get('/', handle(async (_req, res) => {
  res.json(await ownerView(await Form.findById('studio').select('+token +ownerWhatsApp').lean()));
}));

async function verifyWhatsApp(ready) {
  if (!ready.whatsappSender || !ready.whatsappCallback || !await activeOwner())
    fail(409, 'Configure a unique studio sender and signed webhook first.');
  try {
    return await require('../services/studioArchiveGate').withShared(
      () => require('../services/workspaceChannels').inspectTemplates(), { integrations: true, rejectPaused: true });
  } catch (err) {
    if (err.senderUnavailable) fail(409, 'Meta has not connected this number. Check its status in WhatsApp Manager.');
    if (err.subscriptionMissing) fail(409, 'Subscribe the Studio X OS app to this business account in Meta before enabling messages.');
    fail(503, 'Could not verify the sender. Check the number, business account and Meta permissions.');
  }
}

manage.post('/verify-whatsapp', handle(async (_req, res) => {
  res.json({ templates: await verifyWhatsApp(capabilities()) });
}));

manage.post('/verify-approval', handle(async (_req, res) => {
  if (!await activeOwner()) fail(409, 'An active studio owner is required.');
  const approval = await require('../services/studioArchiveGate').withShared(
    () => require('../services/whatsappApproval').inspectForOwner(), { integrations: true, rejectPaused: true });
  res.json({ approval });
}, 'Could not check WhatsApp verification. Try again later.'));

manage.put('/', handle(async (req, res) => {
  const input = req.body;
  // Older clients can change form preferences without resetting the new schedules.
  if (!input || fields.some(key => !((key === 'autoAssign' || (rules[key] && !['whatsappReply', 'whatsappPayment'].includes(key))) && input[key] === undefined) &&
      typeof input[key] !== 'boolean') ||
      !Number.isSafeInteger(input.version) || input.version < 0 ||
      !Number.isInteger(input.followUpDays) || input.followUpDays < 0 || input.followUpDays > 14 ||
      (input.rotate !== undefined && typeof input.rotate !== 'boolean')) fail(400, 'Check your enquiry form preferences.');
  const support = capabilities();
  const previous = await Form.findById('studio').select('+token +ownerWhatsApp').lean();
  const conflict = () => fail(409, 'Another session changed these preferences. Reopen the form settings.');
  if ((previous?.version || 0) !== input.version) conflict();
  for (const key of fields.slice(1)) {
    if (input[key] && !support[key] && !previous?.[key]) fail(409, 'Connect the required channel before enabling messages.');
  }
  const values = { followUpDays: input.followUpDays, token: input.rotate || !previous?.token ? createShareToken() : previous.token };
  for (const key of fields) {
    if (input[key] === undefined) continue;
    values[key] = input[key];
    if (rules[key] && input[key] && !previous?.[key]) values['whatsappSince.' + key] = new Date();
  }
  const ownerFields = input.whatsappOwnerConsent !== undefined || input.whatsappOwnerPhone !== undefined;
  const alertEnabled = input.whatsappOwnerAlert ?? previous?.whatsappOwnerAlert;
  let number = ownerPhone(previous);
  if (ownerFields) {
    if (typeof input.whatsappOwnerConsent !== 'boolean' || typeof input.whatsappOwnerPhone !== 'string')
      fail(400, 'Confirm your own WhatsApp number for studio alerts.');
    if (!input.whatsappOwnerConsent) {
      number = '';
      values.ownerWhatsApp = null;
    } else {
      try { number = '+' + normalizePhone(input.whatsappOwnerPhone, true); }
      catch { fail(400, 'Include your country code in the studio alert number.'); }
      if (number !== ownerPhone(previous)) {
        if (await blocked(number.slice(1))) fail(409, 'This number has opted out of studio messages.');
        values.ownerWhatsApp = { owner: currentWorkspace().ownerAccountId, digits: number.slice(1), consentAt: new Date() };
        if (alertEnabled) values['whatsappSince.whatsappOwnerAlert'] = new Date();
      }
    }
  }
  if (alertEnabled && !number) fail(400, 'Opt in with your own WhatsApp number before enabling enquiry alerts.');
  if (alertEnabled && !previous?.whatsappOwnerAlert && await blocked(number.slice(1)))
    fail(409, 'This number has opted out of studio messages.');
  // A form can resume confirmations and alerts without toggling those
  // switches. Check all transitions on the server, including older clients.
  // Disabling an automation must still work during a provider outage.
  {
    const enabling = Object.entries(rules).filter(([key, rule]) =>
      (input[key] ?? previous?.[key]) && (!previous?.[key] ||
        (rule.source === 'form' && input.enabled && !previous.enabled) ||
        (key === 'whatsappOwnerAlert' && number !== ownerPhone(previous))));
    if (enabling.some(([, rule]) => rule.source === 'form') && !input.enabled)
      fail(409, 'Open the enquiry form before enabling enquiry messages.');
    if (enabling.length) {
      const templates = await verifyWhatsApp(support);
      if (enabling.some(([key]) => !support[key] || templates[key] !== 'approved'))
        fail(409, 'Confirm template approval in WhatsApp before enabling the selected automations.');
    }
  }
  const saved = await Form.findOneAndUpdate({ _id: 'studio', version: input.version },
    { $set: values, $inc: { version: 1 } }, { upsert: !previous, new: true, runValidators: true })
    .select('+token +ownerWhatsApp').lean().catch(error => { if (error.code === 11000) conflict(); throw error; });
  if (!saved) conflict();
  res.json(await ownerView(saved));
}));

// For enquiries collected in person, the owner records permission already
// obtained from the client. This endpoint never accepts a new destination.
const recordPermission = handle(async (req, res) => {
  if (!currentWorkspace() || req.saas?.membership.role !== 'owner' || req.museOperation ||
      !/^[a-f0-9]{24}$/.test(req.params.id)) fail(403, 'Only the studio owner can record permission.');
  const expanded = req.body?.whatsappScope === 'booking-v3';
  const { source, confirmed, phone, email } = req.body || {};
  if (!['written','inPerson'].includes(source) || confirmed !== true || !singleAddress(email))
    fail(400, 'Confirm the client has requested booking messages at this number.');
  let digits;
  try { digits = normalizePhone(phone, true); }
  catch { fail(400, 'Save a phone number including the country code first.'); }
  if (await blocked(digits)) fail(409, 'This number has opted out of studio messages.');
  const now = new Date();
  const lead = await Lead.findOneAndUpdate({ _id: req.params.id, phone, email,
    whatsappRevokedAt: null, [expanded ? 'whatsappBookingAt' : 'whatsappUpdatesAt']: null, status: { $ne: 'Archived' } },
    { $set: { whatsappConsentAt: now, whatsappUpdatesAt: now, ...(expanded && { whatsappBookingAt: now }), whatsappRecordedBy: currentWorkspace().ownerAccountId,
      whatsappConsentSource: source, formPhoneKey: keyFor(digits), formEmailKey: keyFor(email.toLowerCase()) } },
    { new: true }).select('whatsappConsentAt whatsappUpdatesAt whatsappBookingAt whatsappConsentSource');
  if (!lead) fail(409, 'Permission or contact details changed. Reopen this enquiry.');
  res.json({ whatsappConsentAt: now, whatsappUpdatesAt: now, ...(expanded && { whatsappBookingAt: now }), whatsappConsentSource: source });
});

const stopWhatsApp = handle(async (req, res) => {
  if (!currentWorkspace() || !['owner','admin'].includes(req.saas?.membership.role) ||
      !/^[a-f0-9]{24}$/.test(req.params.id) || req.museOperation) fail(403, 'This action is unavailable.');
  const lead = await Lead.findOneAndUpdate({ _id: req.params.id, whatsappConsentAt: { $ne: null } },
    { $set: { whatsappRevokedAt: new Date() } }, { new: true }).select('whatsappRevokedAt');
  if (!lead) fail(404, 'Enquiry not found.');
  res.json({ whatsappRevokedAt: lead.whatsappRevokedAt });
});

function parseEnquiry(input, now = new Date(), timezone) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || input.website ||
      input.contactConsent !== true || typeof input.whatsapp !== 'boolean' ||
      typeof input.requestId !== 'string' || !/^[a-f0-9]{32}$/.test(input.requestId)) fail(400, 'Please check your contact permission and try again.');
  const clean = (key, max, required = true) => {
    const value = input[key] ?? '';
    if (typeof value !== 'string' || value.length > max || (required && !value.trim()) ||
        /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value) || (key !== 'remarks' && /[\r\n]/.test(value)))
      fail(400, 'Please check your contact and event details.');
    return value.trim();
  };
  const name = clean('name', 100), email = clean('email', 254).toLowerCase();
  if (!singleAddress(email)) fail(400, 'Enter a valid email address.');
  let phone = clean('phone', 35, false);
  if (phone || input.whatsapp) {
    try { phone = '+' + normalizePhone(phone, true); }
    catch { fail(400, 'Add the country code to your phone number, such as +91.'); }
  }
  const date = clean('eventDate', 10, false);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: timezone || 'Asia/Kolkata' }).format(now);
  if (date && (!/^\d{4}-\d\d-\d\d$/.test(date) || date < today || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0,10) !== date)) fail(400, 'Choose today or a future event date.');
  const source = clean('source', 32, false);
  return {
    name, email, phone, eventType: clean('eventType', 65), eventDate: date ? new Date(date) : undefined,
    eventLocation: clean('eventLocation', 180, false), remarks: clean('remarks', 1600, false),
    enquiryBudget: clean('budget', 60, false),
    source: ['Website','Instagram','WhatsApp','Referral','Google','Other'].includes(source) ? source : 'Enquiry form',
  };
}

async function publicContext(req) {
  const workspace = currentWorkspace();
  if (!workspace || !req.workspace || String(req.workspace._id) !== workspace._id) fail(404, unavailable);
  const form = await Form.findOne({ _id: 'studio', enabled: true, token: req.params.token }).select('+ownerWhatsApp').lean();
  if (!form) fail(404, unavailable);
  const owner = await activeOwner();
  if (!owner) fail(404, unavailable);
  const config = await require('../models/StudioConfig').findOne({ key: 'studio' }).select('timezone').lean();
  return { form, owner, workspace, timezone: config?.timezone || 'Asia/Kolkata' };
}

publicForm.get('/:token', handle(async (req, res) => {
  const { form, timezone } = await publicContext(req);
  const ready = capabilities();
  res.json({ studio: await studioName(), today: new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date()),
    whatsapp: offersWhatsApp(form, ready) });
}));

async function takeSlot(key, count, windowMs, session, now) {
  const bucket = Math.floor(now.getTime() / windowMs);
  const record = await Lease.findOneAndUpdate({ _id: 'intake:' + key + ':' + bucket }, {
    $inc: { revision: 1 }, $set: { until: new Date((bucket + 1) * windowMs), expiresAt: new Date((bucket + 2) * windowMs) },
  }, { new: true, upsert: true, session });
  if (record.revision > count) fail(429, 'Please wait before sending another enquiry, or contact the studio directly.');
}

publicForm.post('/:token', handle(async (req, res) => {
  if (!req.is('application/json') || Number(req.get('content-length')) > 16384) fail(400, 'Please check the enquiry fields.');
  const { form, owner, workspace, timezone } = await publicContext(req);
  const now = new Date();
  const fields = parseEnquiry(req.body, now, timezone);
  const ready = capabilities();
  const optIn = req.body.whatsapp && offersWhatsApp(form, ready);
  // Cached form clients only asked for confirmation and payment reminders.
  const expanded = req.body.whatsappScope === 'booking-v3';
  const fullScope = expanded || req.body.whatsappScope === 'booking-v2';
  const receipt = 'form:' + keyFor(req.params.token + ':' + req.body.requestId);
  const formSubmissionKey = keyFor(JSON.stringify([fields, req.body.whatsapp, ...(fullScope && req.body.whatsapp ? [req.body.whatsappScope] : [])]));
  const emailKey = keyFor(fields.email), phoneKey = fields.phone && keyFor(fields.phone.slice(1));
  const accepted = () => res.status(202).json({ received: true });
  // The shared form row serializes retries, rotations and duplicate submissions
  // before any customer data or monthly allowance is committed.
  await Lead.db.transaction(async session => {
    if (!await Form.findOneAndUpdate({ _id: 'studio', token: req.params.token, enabled: true, version: form.version },
      { $inc: { submissionRevision: 1 } }, { session, timestamps: false })) fail(409, unavailable);
    const prior = await Lead.findOne({ webhookEventId: receipt }).select('+formSubmissionKey').session(session).lean();
    if (prior) {
      if (prior.formSubmissionKey !== formSubmissionKey) fail(409, 'Your original enquiry was received. Contact the studio to change those details.');
      return;
    }
    if (!await require('../saas/models').Workspace.exists({ _id: workspace._id, state: 'active',
      setupStep: null, ownerAccountId: owner._id, $or: accessFilter() }).session(session)) fail(404, unavailable);
    await takeSlot('ip:' + keyFor(req.ip), 8, 3600000, session, now);
    await takeSlot('studio', 60, 3600000, session, now);
    await takeSlot('email:' + emailKey, 3, 86400000, session, now);
    if (phoneKey) await takeSlot('phone:' + phoneKey, 3, 86400000, session, now);
    const lead = new Lead({ ...fields, webhookEventId: receipt, formSubmissionKey, formEmailKey: emailKey, formPhoneKey: phoneKey || undefined,
      ...(optIn && !await blocked(fields.phone.slice(1), session) && { whatsappConsentAt: now,
        whatsappConsentSource: 'form', ...(fullScope && { whatsappUpdatesAt: now }), ...(expanded && { whatsappBookingAt: now }) }), followUpDate: followUpDate(now, timezone, form.followUpDays) });
    if (form.autoAssign) lead.salesOwner = await require('../services/enquiryAssignment').nextOwner(session);
    await lead.save({ session });
    await Notification.insertMany([{ title: 'New enquiry', type: 'Lead', eventKey: 'intake:' + lead._id,
      description: fields.name + ' · ' + fields.eventType, link: '/admin/crm?lead=' + lead._id }], { session, ordered: true });
    await queueReplies({ lead, form, owner, session });
  });
  accepted();
}, unavailableService));

module.exports = { manage, publicForm, recordPermission, stopWhatsApp, parseEnquiry, followUpDate };
