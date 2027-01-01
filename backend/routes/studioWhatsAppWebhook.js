const express = require('express');
const { createHash, timingSafeEqual } = require('node:crypto');
const { verifySignature } = require('../services/whatsappService');
const { runInWorkspace, currentWorkspace } = require('../saas/tenantContext');
const connection = require('../services/studioMetaConnection');
const gate = require('../services/studioArchiveGate');
const { Workspace } = require('../saas/models');
const Dispatch = require('../models/ClientDispatch');
const Lead = require('../models/Lead');
const Photographer = require('../models/Photographer');
const Form = require('../models/EnquiryForm');
const OptOut = require('../models/WhatsAppOptOut');

const router = express.Router();
const validSecret = value => typeof value === 'string' && /^\S{16,512}$/.test(value);
const digest = value => createHash('sha256').update(value).digest();
function configured(env = process.env) {
  return env.SAAS_ENABLED === 'true' && !(env.STUDIO_LOCAL_PREVIEW === 'true' && env.NODE_ENV !== 'production') &&
    validSecret(env.SAAS_WHATSAPP_APP_SECRET) && validSecret(env.SAAS_WHATSAPP_VERIFY_TOKEN) &&
    env.SAAS_WHATSAPP_APP_SECRET !== env.SAAS_WHATSAPP_VERIFY_TOKEN;
}

// Only an operator mapping can select a tenant. Ambiguous sender numbers are
// unavailable to both studios, even if the business account IDs differ.
const metaId = value => typeof value === 'string' && /^\d{5,30}$/.test(value);
function senders(env) {
  const result = new Map();
  let records;
  try { records = JSON.parse(env.SAAS_STUDIO_CHANNELS); }
  catch { return result; }
  if (!records || typeof records !== 'object' || Array.isArray(records)) return result;
  for (const [studio, channels] of Object.entries(records)) {
    if (channels?.whatsapp?.provider !== undefined && channels.whatsapp.provider !== 'meta') continue;
    const { phoneNumberId, businessAccountId } = channels?.whatsapp || {};
    if (!metaId(phoneNumberId)) continue;
    result.set(phoneNumberId, !result.has(phoneNumberId) && /^[a-f0-9]{24}$/.test(studio) &&
      metaId(businessAccountId) ? { studio, businessAccountId } : null);
  }
  return result;
}

function mapped(workspaceId, env = process.env) {
  const id = String(workspaceId);
  if (env === process.env && currentWorkspace()?._id === id) {
    if (connection.blocked()) return false;
    if (connection.current()) return true;
  }
  return [...senders(env).values()].some(sender => sender?.studio === id);
}

// A late sent/failed notification cannot erase delivery or read evidence.
// The update predicate is atomic so retries and concurrent callbacks commute.
const advanceFrom = {
  sent: ['sending', 'submitted', 'unknown'],
  failed: ['sending', 'submitted', 'unknown', 'sent'],
  delivered: ['sending', 'submitted', 'unknown', 'sent', 'failed'],
  read: ['sending', 'submitted', 'unknown', 'sent', 'failed', 'delivered'],
};
const phone = value => typeof value === 'string' && /^[1-9]\d{6,14}$/.test(value);
const messageId = value => typeof value === 'string' && /^[a-z0-9._=:+/-]{1,300}$/i.test(value);
const stop = value => typeof value === 'string' && /^(?:stop(?:\s*all)?|unsubscribe|opt[ _-]?out)[.!]?$/i.test(value.trim());
function stops(message) {
  if (!phone(message?.from) || !messageId(message.id)) return false;
  if (message.type === 'text') return stop(message.text?.body);
  if (message.type === 'button') return stop(message.button?.text) || stop(message.button?.payload);
  const reply = message.type === 'interactive' && message.interactive?.button_reply;
  return stop(reply?.title) || stop(reply?.id);
}

// Parse and bound the entire signed batch before making any database calls.
function batches(payload, directory) {
  if (payload?.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) return null;
  const groups = new Map();
  let count = 0;
  for (const entry of payload.entry) {
    if (!Array.isArray(entry?.changes)) return null;
    for (const change of entry.changes) {
      if (change?.field !== 'messages') continue;
      const value = change.value;
      const sender = directory.get(value?.metadata?.phone_number_id);
      if (!sender || sender.businessAccountId !== entry.id || value.messaging_product !== 'whatsapp') continue;
      const { messages = [], statuses = [] } = value;
      if (!Array.isArray(messages) || !Array.isArray(statuses)) return null;
      count += messages.length + statuses.length;
      if (count > 1000) return null;
      const group = groups.get(sender.studio) || { blocked: new Set(), updates: [] };
      for (const msg of messages) if (stops(msg)) group.blocked.add(msg.from);
      for (const row of statuses) {
        if (messageId(row?.id) && phone(row.recipient_id) &&
            typeof row.status === 'string' && Object.hasOwn(advanceFrom, row.status)) {
          const at = typeof row.timestamp === 'string' && /^\d{1,12}$/.test(row.timestamp) ? Number(row.timestamp) * 1000 : 0;
          group.updates.push({ id: row.id, recipient: row.recipient_id, state: row.status, at });
        }
      }
      if (group.blocked.size || group.updates.length) groups.set(sender.studio, group);
      if (groups.size > 20) return null;
    }
  }
  return groups;
}

async function apply({ blocked, updates }) {
  const { keyFor } = require('../services/clientDispatch');
  if (blocked.size) {
    const keys = [...blocked].map(keyFor);
    const revokedAt = new Date();
    // Persist the suppression first. A deleted or newly created enquiry must
    // never reactivate this number. Replays keep the earliest recorded STOP.
    await OptOut.bulkWrite(keys.map(_id => ({ updateOne: {
      filter: { _id }, update: { $setOnInsert: { revokedAt } }, upsert: true,
    } })), { ordered: false });
    await Lead.updateMany({ formPhoneKey: { $in: keys }, whatsappRevokedAt: null },
      { $set: { whatsappRevokedAt: revokedAt } }).maxTimeMS(3000);
    // Retire the matching assignment permission and owner destination, too.
    // Removing each binding makes repeated callbacks idempotent. Incrementing
    // the revisions prevents an in-flight profile or settings edit undoing STOP.
    await Photographer.updateMany({ 'whatsappAssignmentPermission.phoneKey': { $in: keys } },
      { $set: { whatsappAssignmentPermission: { revokedAt } }, $inc: { __v: 1 } }).maxTimeMS(3000);
    await Form.updateOne({ _id: 'studio', 'ownerWhatsApp.digits': { $in: [...blocked] } }, {
      $set: { whatsappOwnerAlert: false },
      $unset: { ownerWhatsApp: 1, 'whatsappSince.whatsappOwnerAlert': 1 },
      $inc: { version: 1 },
    }).maxTimeMS(3000);
  }
  if (updates.length) {
    // A status may beat the API response. If a matching submission is still
    // waiting for its provider ID, request a retry instead of discarding the
    // status or attributing it to a message based only on a phone number.
    // Never retry unrelated or stale provider traffic indefinitely. The
    // signed timestamp and the local claim must both be under two minutes old.
    const now = Date.now(), cutoff = now - 120000;
    const recent = updates.filter(row => row.at >= cutoff && row.at <= now + 10000);
    const pending = recent.length > 0 && await Dispatch.exists({
      state: 'sending', updatedAt: { $gte: new Date(cutoff) }, kind: /^whatsapp/, providerMessageKey: null,
      recipientKey: { $in: recent.map(row => keyFor(row.recipient)) },
    }).maxTimeMS(1500);
    await Dispatch.bulkWrite(updates.map(({ id, recipient, state }) => ({ updateOne: {
      filter: { providerMessageKey: keyFor(id), recipientKey: keyFor(recipient),
        kind: /^whatsapp/, state: { $in: advanceFrom[state] } },
      update: { $set: { state } },
    } })), { ordered: false });
    return !!pending;
  }
  return false;
}

router.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (!configured()) return res.status(503).end();
  next();
});

router.get('/', (req, res) => {
  const { 'hub.mode': mode, 'hub.verify_token': token, 'hub.challenge': challenge } = req.query;
  if (mode !== 'subscribe' || typeof challenge !== 'string' || !/^\d{1,200}$/.test(challenge) ||
      !validSecret(token) || !timingSafeEqual(digest(token), digest(process.env.SAAS_WHATSAPP_VERIFY_TOKEN))) {
    return res.status(403).end();
  }
  res.type('text/plain').send(challenge);
});

// This route must be mounted before JSON parsing. Verify the original bytes.
router.post('/', express.raw({ type: 'application/json', limit: '100kb', inflate: false }), async (req, res) => {
  if (!req.is('application/json')) return res.status(415).end();
  if (!verifySignature(req.body, req.get('x-hub-signature-256'), process.env.SAAS_WHATSAPP_APP_SECRET)) {
    return res.status(401).end();
  }
  let payload;
  try { payload = JSON.parse(req.body.toString('utf8')); }
  catch { return res.status(400).end(); }
  const directory = senders(process.env);
  try { await connection.includeSenders(payload, directory); }
  catch { return res.status(503).end(); }
  const groups = batches(payload, directory);
  if (!groups) return res.status(400).end();
  if (!groups.size) return res.status(200).end();
  try {
    // Include suspended accounts so a STOP remains effective on resumption.
    const workspaces = await Workspace.find({ _id: { $in: [...groups.keys()] }, state: { $in: ['active', 'suspended'] } })
      .select('databaseName resetRevision').limit(groups.size).maxTimeMS(3000).lean();
    let retry = false;
    for (const workspace of workspaces) {
      const group = groups.get(String(workspace._id));
      try {
        if (await runInWorkspace(workspace, () => gate.withShared(() => apply(group),
          { integrations: true, rejectPaused: true }))) retry = true;
      } catch {
        // A paused studio cannot prevent processing another studio's STOP.
        retry = true;
      }
    }
    res.status(retry ? 503 : 200).end();
  } catch {
    // Meta can safely retry partial batches. Never log webhook bodies or errors.
    res.status(503).end();
  }
});

router.use((err, _req, res, _next) => res.status([413, 415].includes(err.status) ? err.status : 400).end());
module.exports = Object.assign(router, { configured, mapped });
