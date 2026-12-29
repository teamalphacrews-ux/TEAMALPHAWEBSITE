'use strict';

const { createHash } = require('node:crypto');
const { currentWorkspace } = require('../saas/tenantContext');
const { metaInboxModels, consentSources, consentPurposes } = require('../models/MetaInbox');
const { DAY, delivery, events, providerId } = require('./metaInboxEvents');
const { validateFile, MAX_BYTES, selection } = require('./metaAssets');

const hash = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const key = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const graphId = value => typeof value === 'string' && /^\d{5,30}$/.test(value);
const fail = (status, code, message) => {
  throw Object.assign(new Error(message), { status, code: 'META_INBOX_' + code, ambiguous: false });
};
const denied = () => fail(403, 'SCOPE', 'A verified studio sender is required.');
const invalid = () => fail(400, 'INPUT', 'Check your message and conversation.');
const missing = () => fail(404, 'MISSING', 'Conversation unavailable.');
const conflict = () => fail(409, 'CONFLICT', 'The conversation changed. Refresh before sending.');
const one = (Model, filter, session) => Model.findOne(filter, null, { session }).lean();
const save = (Model, row, session) =>
  Model.replaceOne({ _id: row._id }, row, { upsert: true, runValidators: true, session });
const nextStatus = (old, incoming) => delivery.indexOf(incoming) > delivery.indexOf(old) ? incoming : old;
const matches = (event, target) => !!(event.participant || event.phone) &&
  (!event.participant || event.participant === target.participant) &&
  (!event.phone || event.phone === target.phone || (!target.phone && event.participant === target.participant));
const receiptKeys = (scope, target) => ({
  participant: target.participant ? hash(scope, 'receipt-user', target.participant) : undefined,
  phone: target.phone ? hash(scope, 'receipt-phone', target.phone) : undefined,
});
const maxPendingReceipts = 16;
const receiptLifetime = 7 * DAY;
function initialStatus(scope, prior, target, fallback, now) {
  if (!prior) return fallback;
  if (prior.threadId) return nextStatus(fallback, prior.status); // matched echo, checked when confirming the claim
  // TTL deletion is asynchronous. Do not consume expired rows or legacy
  // orphans without independently checkable identity and time evidence.
  if (!(prior.expiresAt > now) || !prior.pendingReceipts) return fallback;
  const keys = receiptKeys(scope, target);
  return prior.pendingReceipts.reduce((best, receipt) =>
    receipt.at + receiptLifetime > now && receipt.at + 999 >= target.at && matches(receipt, keys)
      ? nextStatus(best, receipt.status) : best, fallback);
}
const visibleStatus = (row, now) =>
  row.status === 'sending' && row.at + 120000 <= now ? 'unknown' : row.status;

// A transaction may race another first insert of the same deterministic key.
// Run the DB work again against the winning row. No Graph call is ever inside.
async function transaction(db, fn) {
  const options = { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } };
  try { return await db.transaction(fn, options); }
  catch (error) {
    if (error?.code !== 11000) throw error;
    return db.transaction(fn, options);
  }
}

// Accept one typed draft. Derive the wire recipient from the stored thread,
// and derive media IDs only from a signed webhook or an authenticated upload.
const formats = new Map([
  ['image/jpeg', ['image', 'jpg']], ['image/png', ['image', 'png']],
  ['application/pdf', ['document', 'pdf']], ['audio/mpeg', ['audio', 'mp3']], ['video/mp4', ['video', 'mp4']],
]);
// Capture source, purpose and original opt-in time without free-form notes.
// Canonical field order keeps an equivalent replay tied to the same claim.
function consentEvidence(value, now) {
  if (!value || Object.getPrototypeOf(value) !== Object.prototype) invalid();
  const { source, purpose, obtainedAt, messageId } = value;
  const linked = source === 'whatsapp';
  const fields = ['source', 'purpose', 'obtainedAt', ...(linked ? ['messageId'] : [])];
  if (Object.keys(value).length !== fields.length || !fields.every(k => Object.hasOwn(value, k)) ||
      !consentSources.includes(source) || !consentPurposes.includes(purpose) ||
      !Number.isSafeInteger(obtainedAt) || obtainedAt < 1e12 || obtainedAt > now ||
      (linked && !key(messageId))) invalid();
  return { consentSource: source, consentPurpose: purpose, consentObtainedAt: obtainedAt,
    ...(linked && { consentMessageId: messageId }) };
}

function draft(input, now, testPair) {
  const present = ['text', 'attachment', 'template'].filter(k => Object.hasOwn(input, k));
  if (present.length !== 1) invalid();
  if (present[0] === 'text') {
    const text = input.text;
    if (typeof text !== 'string' || !text.trim() || text.length > 4096 ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) invalid();
    return { text: text.trim(), wire: { type: 'text', text: text.trim() }, fingerprint: text };
  }
  if (present[0] === 'template') {
    if (input.template?.consent !== true) invalid();
    const { consent, evidence, ...fields } = input.template;
    // The private test pair is pre-authorized against an exact frozen sample.
    // UI flags, body fields and workspace settings cannot grant this exception.
    if (testPair && evidence !== undefined) invalid();
    const attestation = testPair ? undefined : consentEvidence(evidence, now);
    const template = selection(fields);
    const text = template.body.replace(/\{\{(\d+)\}\}/g, (_, i) => template.parameters[Number(i) - 1]);
    if (text.length > 4096) invalid();
    return { wire: { type: 'template', template }, text, attestation,
      fingerprint: ['template', template, consent, attestation] };
  }
  const file = input.attachment;
  if (!file || Object.getPrototypeOf(file) !== Object.prototype ||
      Object.keys(file).some(k => !['data', 'mime', 'filename', 'caption'].includes(k))) invalid();
  const { mime, filename, data, caption } = file;
  const kind = formats.get(mime)?.[0];
  if (!kind || typeof data !== 'string' || !data.length || data.length > Math.ceil(MAX_BYTES / 3) * 4 ||
      (caption !== undefined && (kind === 'audio' || typeof caption !== 'string' ||
        !caption.trim() || caption.length > 1024 || /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/u.test(caption)))) invalid();
  const bytes = Buffer.from(data, 'base64');
  if (bytes.toString('base64') !== data) invalid();
  const upload = { mime, filename, bytes };
  validateFile(upload, kind);
  const wire = { type: kind, file: upload, ...(caption && { caption }) };
  const text = '[' + filename + ']' + (caption ? '\n' + caption : '');
  return { wire, text, fingerprint: [mime, filename, caption, createHash('sha256').update(bytes).digest('hex')] };
}

function createMetaInbox({ models = metaInboxModels(), clock = Date.now } = {}) {
  const { Thread, Message, Suppression, OptOut = require('../models/WhatsAppOptOut') } = models;

  function workspace() {
    const studio = currentWorkspace();
    if (!studio || Thread.db.name !== studio.databaseName ||
        Message.db !== Thread.db || Suppression.db !== Thread.db || OptOut.db !== Thread.db) denied();
    return studio;
  }

  function scopeOf(binding) {
    if (binding?.studioId !== workspace()._id ||
        ![binding.phoneNumberId, binding.businessAccountId, binding.portfolioId].every(graphId) ||
        !Number.isSafeInteger(binding.connectedAt) || binding.connectedAt <= 0 ||
        typeof binding.generation !== 'string' || !/^[a-f0-9]{32}$/.test(binding.generation)) denied();
    return hash(binding.studioId, binding.portfolioId, binding.businessAccountId, binding.phoneNumberId, binding.generation);
  }

  async function ready() {
    workspace();
    for (const Model of [Thread, Message, Suppression]) {
      await Model.createCollection();
      await Model.createIndexes();
    }
  }

  // Phone opt-outs apply to the studio. A BSUID is scoped to its portfolio.
  const suppressionKeys = (binding, thread) => [...new Set([thread.participant, thread.phone].filter(Boolean))]
    .map(id => hash(binding.studioId, id === thread.phone ? 'phone' : binding.portfolioId, id));

  async function suppressed(binding, thread, session) {
    // Match clientDispatch.keyFor without touching legacy dispatches or
    // initializing the legacy sending service. Read only, never write here.
    if (thread.phone) {
      const _id = createHash('sha256').update(binding.studioId + ':' + thread.phone).digest('hex');
      if (await one(OptOut, { _id }, session)) return true;
    }
    return !!await one(Suppression, { _id: { $in: suppressionKeys(binding, thread) } }, session);
  }

  async function status(scope, id, event, now, session) {
    const row = await one(Message, { _id: id, scope }, session);
    const target = { participant: event.recipient, phone: event.phone };
    if (row?.threadId) {
      if (row.direction !== 'out' || event.at + 999 < row.at || !matches(target, row) ||
          nextStatus(row.status, event.status) === row.status) return;
      return save(Message, { ...row, status: event.status }, session);
    }
    // A wrong recipient's early 'read' must not displace a matching
    // 'delivered'. Keep one timestamp per identity and status. Replays
    // cannot renew the expiry or grow the pending provider record forever.
    const expiry = Math.min(now, event.at) + receiptLifetime;
    if (expiry <= now) return; // A replay cannot recreate already-expired evidence.
    const pending = row?.expiresAt > now && row.pendingReceipts ? row :
      { _id: id, scope, pendingReceipts: [], expiresAt: new Date(expiry) };
    const keys = receiptKeys(scope, target);
    const existing = pending.pendingReceipts.find(receipt => receipt.status === event.status &&
      receipt.participant === keys.participant && receipt.phone === keys.phone);
    if (existing) {
      if (existing.at >= event.at) return;
      existing.at = event.at;
    } else {
      if (pending.pendingReceipts.length >= maxPendingReceipts) return;
      pending.pendingReceipts.push({ ...keys, status: event.status, at: event.at });
    }
    await save(Message, pending, session);
  }

  async function suppress(binding, subject, now, session) {
    for (const _id of suppressionKeys(binding, subject)) {
      await Suppression.updateOne({ _id }, { $setOnInsert: { blockedAt: now } }, { upsert: true, session });
    }
  }

  async function project(binding, scope, event, now, session) {
    const id = hash(scope, 'provider', event.providerId);
    if (event.type === 'status') return status(scope, id, event, now, session);
    const threadId = hash(scope, 'thread', event.participant);
    const thread = await one(Thread, { _id: threadId, scope }, session) ||
      { _id: threadId, scope, participant: event.participant, version: 0, unread: 0, windowUntil: 0 };
    if (event.type === 'contact') {
      if (thread.contactAt > event.at || (thread.contactAt === event.at && thread.contactRemoved)) return;
      return save(Thread, { ...thread, contactAt: event.at, contactRemoved: event.removed, contactName: event.name }, session);
    }
    const prior = await one(Message, { _id: id, scope }, session);
    if (prior?.threadId) return; // atomic with all thread effects below
    if (event.phone) {
      if (thread.phone && thread.phone !== event.phone) thread.identityReview = true;
      thread.phone = event.phone;
      const aliases = { scope, phone: event.phone, _id: { $ne: threadId } };
      if (await one(Thread, aliases, session)) {
        thread.identityReview = true;
        await Thread.updateMany(aliases, {
          $set: { identityReview: true }, $inc: { version: 1 },
        }, { session });
      }
    }
    if (event.name && !thread.name) thread.name = event.name;
    thread.lastAt = Math.max(thread.lastAt || 0, event.at);
    thread.version++;
    if (event.origin === 'live') {
      thread.unread++;
      if (event.opensWindow) thread.windowUntil = Math.max(thread.windowUntil, Math.min(event.at, now) + DAY);
    }
    if (event.origin === 'echo') thread.handoff = true;
    if (event.stop) {
      await suppress(binding, thread, now, session);
      if (thread.phone) await Thread.updateMany({ scope, phone: thread.phone }, { $set: { blocked: true } }, { session });
    }
    thread.blocked = !!(thread.blocked || event.stop || await suppressed(binding, thread, session));
    const { direction, at, origin, kind, text } = event;
    const outgoing = initialStatus(scope, prior, { ...thread, at }, 'sent', now);
    await save(Message, { _id: id, scope, threadId, direction, at, origin, kind, text,
      ...(event.mediaId && { mediaId: event.mediaId, mediaMime: event.mediaMime, mediaHash: event.mediaHash }),
      participant: thread.participant, phone: thread.phone, status: direction === 'in' ? 'received' : outgoing }, session);
    await save(Thread, thread, session);
  }

  // During suspension or loss of access, retain only local suppression
  // hashes from signed live opt-outs. No profiles, content or threads.
  async function recordStops(binding, change) {
    scopeOf(binding);
    if (binding.mode === 'test' || change.field !== 'messages') return;
    const now = clock();
    for (const event of events(binding, change, now)) {
      if (!event.stop) continue;
      await transaction(Thread.db, session => suppress(binding, event, now, session));
    }
  }

  async function receive(binding, change, fence) {
    const scope = scopeOf(binding), now = clock();
    // Commit in small batches so a large history import cannot hold one long
    // transaction. A failed batch may be retried by replaying the whole change.
    async function commit(batch) {
      await transaction(Thread.db, async session => {
        // The binding write and content writes share the transaction. When
        // teardown wins the race, retain only eligible live opt-out hashes.
        if (fence && await fence(session) !== true) {
          if (binding.mode !== 'test' && change.field === 'messages') {
            for (const event of batch) if (event.stop) await suppress(binding, event, now, session);
          }
          return;
        }
        for (const event of batch) await project(binding, scope, event, now, session);
      });
    }
    let batch = [];
    for (const event of events(binding, change, now)) {
      batch.push(event);
      if (batch.length === 25) { await commit(batch); batch = []; }
    }
    if (batch.length) await commit(batch);
  }

  async function list(binding, { cursor } = {}) {
    const scope = scopeOf(binding), now = clock();
    const filter = { scope, lastAt: { $gt: 0 } };
    if (cursor != null) {
      if (typeof cursor !== 'string' || !/^\d{1,16}_[a-f0-9]{64}$/.test(cursor)) invalid();
      const [time, id] = cursor.split('_'), lastAt = Number(time);
      if (!Number.isSafeInteger(lastAt)) invalid();
      filter.$or = [{ lastAt: { $lt: lastAt } }, { lastAt, _id: { $lt: id } }];
    }
    const rows = await Thread.find(filter).sort({ lastAt: -1, _id: -1 }).limit(21).lean();
    const page = rows.slice(0, 20);
    const threads = await Promise.all(page.map(async thread => {
      const { _id: id, participant, phone, version, windowUntil, unread } = thread;
      const messages = await Message.find({ scope, threadId: id }).sort({ at: -1, _id: -1 }).limit(50).lean();
      return {
        id, name: thread.name || thread.contactName || 'WhatsApp client', participant,
        phone: phone || '', version, windowUntil, unread, blocked: !!thread.blocked,
        identityReview: !!thread.identityReview, handoff: !!thread.handoff,
        messages: messages.reverse().map(row => ({
          id: row._id, text: row.text, at: row.at, direction: row.direction, status: visibleStatus(row, now),
          origin: row.origin, kind: row.kind, ...(row.mediaId && { attachment: true }),
        })),
      };
    }));
    const last = page.at(-1);
    return { threads, nextCursor: rows.length > page.length ? last.lastAt + '_' + last._id : null };
  }

  async function markRead(binding, threadId) {
    const scope = scopeOf(binding);
    if (!key(threadId)) invalid();
    const match = await Thread.updateOne({ _id: threadId, scope, lastAt: { $gt: 0 } }, { $set: { unread: 0 } });
    if (!match.matchedCount) missing();
    return { ok: true };
  }

  async function attachment(binding, threadId, messageId, fetchMedia) {
    const scope = scopeOf(binding);
    if (!key(threadId) || !key(messageId)) invalid();
    const row = await one(Message, { scope, threadId, _id: messageId, direction: 'in', origin: 'live' });
    const format = formats.get(row?.mediaMime);
    if (!graphId(row?.mediaId) || !format || format[0] !== row.kind) missing();
    const { bytes, mime } = await fetchMedia(row.mediaId);
    if (mime !== row.mediaMime) invalid();
    // Never return a provider-controlled file name, URL or ID.
    const filename = 'whatsapp-' + messageId.slice(0, 12) + '.' + format[1];
    validateFile({ bytes, mime, filename }, row.kind);
    if (row.mediaHash) {
      const checksum = createHash('sha256').update(bytes).digest();
      if (row.mediaHash !== checksum.toString('base64') && row.mediaHash.toLowerCase() !== checksum.toString('hex')) invalid();
    }
    return { data: bytes.toString('base64'), mime, filename };
  }

  async function canReply(binding, thread, session, template = false) {
    // Recheck aliases even when two previously unseen identities were
    // concurrently inserted before either transaction could see the other.
    if (thread.blocked || thread.identityReview || (!template && !(thread.windowUntil > clock())) ||
        await suppressed(binding, thread, session) ||
        (thread.phone && await one(Thread, { scope: thread.scope, phone: thread.phone, _id: { $ne: thread._id } }, session))) {
      fail(409, 'POLICY', 'Check the client’s opt-out, identity and 24-hour reply window.');
    }
  }

  async function send(binding, threadId, input, authorizeAndSend) {
    const scope = scopeOf(binding);
    const { actorId, requestId, version } = input || {};
    if (!key(threadId) || !Number.isSafeInteger(version) || version < 0 ||
        typeof actorId !== 'string' || !actorId.trim() || actorId.length > 100 ||
        typeof requestId !== 'string' || !/^[\w-]{10,90}$/.test(requestId) ||
        typeof authorizeAndSend !== 'function') invalid();
    const testPair = binding.mode === 'test' && require('./metaTestPair').authorizedBinding(binding);
    if (binding.mode === 'test' && !testPair && (Object.hasOwn(input, 'template') || Object.hasOwn(input, 'attachment'))) denied();
    const outgoing = draft(input, clock(), testPair);
    const { wire, text, attestation } = outgoing;
    const template = wire.type === 'template';
    const id = hash(scope, 'request', requestId), fingerprint = hash(actorId, threadId, outgoing.fingerprint);
    const claim = await transaction(Thread.db, async session => {
      const prior = await one(Message, { _id: id, scope }, session);
      if (prior) {
        if (prior.fingerprint !== fingerprint) conflict();
        const row = prior.canonicalId ? await one(Message, { _id: prior.canonicalId, scope }, session) : prior;
        return { id: row?._id || id, status: row ? visibleStatus(row, clock()) : 'unknown', duplicate: true };
      }
      const thread = await one(Thread, { _id: threadId, scope }, session);
      if (!thread?.lastAt) missing();
      if (thread.version !== version) conflict();
      await canReply(binding, thread, session, template);
      if (attestation?.consentMessageId) {
        // Only a signed, live inbound text in this exact connection and
        // thread can support the operator's attestation. Never infer consent.
        const source = await one(Message, { scope, threadId, _id: attestation.consentMessageId,
          origin: 'live', direction: 'in', kind: 'text', status: 'received',
          participant: thread.participant, at: attestation.consentObtainedAt }, session);
        if (!source || !source.text || source.text === '[text]') invalid();
      }
      const at = clock();
      const claimed = await Thread.updateOne({ _id: threadId, scope, version, ...(!template && { windowUntil: { $gt: at } }),
        blocked: { $ne: true }, identityReview: { $ne: true } },
      { $inc: { version: 1 }, $max: { lastAt: at } }, { session });
      if (!claimed.matchedCount) conflict();
      const row = { _id: id, scope, threadId, fingerprint, actorId, at, direction: 'out',
        origin: 'api', kind: wire.type, text, status: 'sending',
        ...(template && { templateName: wire.template.name, templateLanguage: wire.template.language,
          consentAttestedAt: at, ...attestation }),
        participant: thread.participant, phone: thread.phone };
      await save(Message, row, session);
      return row;
    });
    if (claim.duplicate) return claim;

    async function recheck() {
      const thread = await one(Thread, { scope: scopeOf(binding), _id: threadId });
      if (!thread || thread.version !== version + 1) conflict();
      await canReply(binding, thread, undefined, template);
    }

    // Never retry a provider call. The committed claim remains visible as
    // unknown after a lost response or process crash, including on replay.
    let result, failure = 'unknown';
    try {
      // The test grant pins a verified phone. Preserve the BSUID on the stored
      // thread and receipt, but never address a test reply to a BSUID or alias.
      const to = binding.mode === 'test' || binding.useVerifiedPhone ? claim.phone : claim.participant;
      result = await authorizeAndSend({ to, ...wire }, recheck);
    } catch (error) {
      if (error?.ambiguous === false) failure = 'failed';
    }
    if (!providerId(result?.id)) {
      await Message.updateOne({ _id: id, scope, status: 'sending' }, { $set: { status: failure } });
      return { id, status: failure, duplicate: false };
    }
    const canonicalId = hash(scope, 'provider', result.id);
    return transaction(Thread.db, async session => {
      const prior = await one(Message, { _id: canonicalId, scope }, session);
      if (prior?.threadId && (prior.threadId !== threadId || prior.direction !== 'out' || prior.origin !== 'echo' ||
          prior.at + 999 < claim.at || !matches(prior, claim))) {
        await Message.updateOne({ _id: id, scope }, { $set: { status: 'unknown' } }, { session });
        return { id, status: 'unknown', duplicate: false };
      }
      const status = initialStatus(scope, prior, claim, 'accepted', clock());
      await save(Message, { ...claim, _id: canonicalId, status }, session);
      await save(Message, { _id: id, scope, canonicalId, fingerprint }, session);
      return { id: canonicalId, status, duplicate: false };
    });
  }

  return { ready, receive, recordStops, list, markRead, attachment, send };
}

module.exports = { createMetaInbox };
