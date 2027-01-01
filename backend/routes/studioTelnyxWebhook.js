const express = require('express');
const { createPublicKey, verify } = require('node:crypto');
const { validRouting, validPublicKey } = require('../services/telnyxWhatsApp');
const { processGroups, stop } = require('./studioWhatsAppWebhook');

const router = express.Router();
const e164 = number => typeof number === 'string' && /^\+[1-9]\d{6,14}$/.test(number);
const uuid = id => typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
const enabled = env => env.SAAS_ENABLED === 'true' &&
  !(env.STUDIO_LOCAL_PREVIEW === 'true' && env.NODE_ENV !== 'production');

// Telnyx signs per account. Match the exact business number AND profile,
// never a workspace ID received from the client or a key shared by all studios.
function directory(env) {
  const numbers = new Map();
  let entries;
  try { entries = JSON.parse(env.SAAS_STUDIO_CHANNELS); }
  catch { return numbers; }
  if (!entries || typeof entries !== 'object' || Array.isArray(entries)) return numbers;
  for (const [studio, channel] of Object.entries(entries)) {
    const config = channel?.whatsapp;
    if (config?.provider !== 'telnyx' || !e164(config.from)) continue;
    // A duplicate mapping disables both senders even across profiles.
    numbers.set(config.from, !numbers.has(config.from) && /^[a-f0-9]{24}$/.test(studio) && validRouting(config)
      ? { studio, profile: config.messagingProfileId, publicKey: config.publicKey } : null);
  }
  return numbers;
}

function mapped(workspaceId, env = process.env) {
  return [...directory(env).values()].some(entry => entry?.studio === String(workspaceId));
}

function configured(workspaceId, env = process.env) {
  return enabled(env) && [...directory(env).values()].some(entry =>
    entry?.studio === String(workspaceId) && validPublicKey(entry.publicKey));
}

function authentic(req, key) {
  const timestamp = req.get('telnyx-timestamp');
  const signature = req.get('telnyx-signature-ed25519');
  if (!/^\d{10}$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 ||
      !/^[a-zA-Z0-9+/]{86}==$/.test(signature) || !validPublicKey(key)) return false;
  const bytes = Buffer.from(signature, 'base64');
  if (bytes.toString('base64') !== signature) return false;
  try {
    const publicKey = createPublicKey({ format: 'jwk', key: {
      kty: 'OKP', crv: 'Ed25519', x: Buffer.from(key, 'base64').toString('base64url'),
    } });
    return verify(null, Buffer.concat([Buffer.from(timestamp + '|'), req.body]), publicKey, bytes);
  } catch { return false; }
}

function optedOut(payload) {
  const body = payload.body;
  if (!body) return stop(payload.text);
  // Edits may add an opt-out. Revoking or editing away a STOP never restores consent.
  const content = body.type === 'edit' ? body.edit?.message : body;
  if (content?.type === 'text') return stop(content.text?.body) || stop(content.text);
  if (['image', 'video', 'document'].includes(content?.type)) return stop(content[content.type]?.caption);
  if (content?.type === 'button') return stop(content.button?.text) || stop(content.button?.payload);
  const reply = content?.type === 'interactive' && content.interactive?.button_reply;
  return stop(reply?.title) || stop(reply?.id);
}

function inboundNumber(payload) {
  // A username can hide both phone fields. Never derive digits from a
  // business-scoped user ID, quoted message, header or button payload.
  const phone = payload.from?.phone_number;
  const bodyPhone = payload.body?.from;
  if (e164(phone) && e164(bodyPhone) && phone !== bodyPhone) return null;
  return e164(phone) ? phone : bodyPhone;
}

function delivery(event, recipient) {
  if (event === 'message.read') return 'read';
  if (event === 'message.sent') return 'sent';
  if (event !== 'message.finalized') return null;
  // A final callback can mean delivery_unconfirmed. Never infer delivery from
  // the event name or a locally successful API request.
  switch (recipient?.status) {
    case 'read': case 'delivered': case 'sent': return recipient.status;
    case 'delivery_failed': case 'sending_failed': case 'expired':
    case 'undeliverable': case 'failed': return 'failed';
    default: return null;
  }
}

router.post('/', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (!enabled(process.env)) return res.status(503).end();
  if (!req.is('application/json')) return res.status(415).end();
  next();
}, express.raw({ type: 'application/json', limit: '100kb', inflate: false }), (req, res) => {
  const senders = directory(process.env);
  if (![...senders.values()].some(entry => validPublicKey(entry?.publicKey))) return res.status(503).end();

  // Read just enough of the untrusted envelope to select an operator key.
  // No database access or processing happens until the original bytes verify.
  let data;
  try { data = JSON.parse(req.body.toString('utf8'))?.data; }
  catch { return res.status(400).end(); }
  const payload = data?.payload;
  if (!payload || !['inbound', 'outbound'].includes(payload.direction)) return res.status(400).end();
  const inbound = payload.direction === 'inbound';
  if (Array.isArray(payload.to) && payload.to.length !== 1) return res.status(400).end();
  const to = Array.isArray(payload.to) ? payload.to[0] : payload.to;
  const from = payload.from?.phone_number;
  const destination = typeof to === 'string' ? to : to?.phone_number;
  const sender = senders.get(inbound ? destination : from);
  if (!sender || sender.profile !== payload.messaging_profile_id || !authentic(req, sender.publicKey)) {
    return res.status(401).end();
  }

  const event = data.event_type;
  const client = inbound ? inboundNumber(payload) : destination;
  if (payload.type !== 'WHATSAPP' || payload.origin === 'whatsapp_business_app' ||
      event === 'message.echo' || !e164(client) || client === (inbound ? destination : from)) return res.status(200).end();
  if (!uuid(payload.id)) return res.status(400).end();
  const group = { blocked: new Set(), updates: [] };
  const digits = client.slice(1);
  if (inbound) {
    if (event === 'message.received' && optedOut(payload)) group.blocked.add(digits);
  } else {
    const state = delivery(event, to);
    // data.id identifies a webhook event. Only payload.id corresponds to the
    // Telnyx API submission, and both message and recipient must match.
    if (state) group.updates.push({ id: payload.id, recipient: digits, state, at: Date.parse(data.occurred_at) || 0 });
  }
  if (!group.blocked.size && !group.updates.length) return res.status(200).end();
  return processGroups(new Map([[sender.studio, group]]), res);
});

router.use((err, _req, res, _next) => res.status([413, 415].includes(err.status) ? err.status : 400).end());
module.exports = Object.assign(router, { configured, mapped });
