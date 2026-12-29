'use strict';

const consentSources = Object.freeze(['whatsapp', 'booking_form', 'enquiry_form', 'client_portal', 'signed_agreement']);
const consentPurposes = Object.freeze(['booking', 'appointment', 'billing', 'project', 'gallery', 'delivery']);

// Build these schemas only for the opt-in integration. The application's
// installTenantModels dispatcher chooses the current studio at invocation.
// Explicit per-studio ready() creates indexes, never the personal DB.
function metaInboxModels(mongoose = require('mongoose')) {
  const options = { versionKey: false, strict: 'throw', autoCreate: false, autoIndex: false };
  const model = (name, schema) => mongoose.models[name] || mongoose.model(name, schema);
  const key = { type: String, required: true, match: /^[a-f0-9]{64}$/ };
  const thread = new mongoose.Schema({
    _id: key, scope: key, participant: { type: String, required: true },
    phone: String, name: String, contactName: String, contactAt: Number, contactRemoved: Boolean,
    lastAt: Number, unread: Number, version: Number, windowUntil: Number,
    blocked: Boolean, identityReview: Boolean, handoff: Boolean,
  }, options);
  thread.index({ scope: 1, lastAt: -1, _id: -1 });
  thread.index({ scope: 1, phone: 1 });

  // Preserve early receipts for the same provider ID in one transactional
  // document. Only scoped hashes are retained until the send or echo arrives.
  const pendingReceipt = new mongoose.Schema({
    participant: { type: String, match: /^[a-f0-9]{64}$/ },
    phone: { type: String, match: /^[a-f0-9]{64}$/ },
    at: { type: Number, required: true },
    status: { type: String, enum: ['sent', 'failed', 'delivered', 'read'], required: true },
  }, { _id: false, strict: 'throw' });
  const message = new mongoose.Schema({
    _id: key, scope: key, threadId: String, at: Number,
    origin: { type: String, enum: ['live', 'history', 'echo', 'api'] },
    direction: { type: String, enum: ['in', 'out'] },
    status: { type: String, enum: ['received', 'sending', 'unknown', 'accepted', 'sent', 'failed', 'delivered', 'read'] },
    kind: String, text: { type: String, maxlength: 4096 },
    participant: String, phone: String, expiresAt: Date,
    pendingReceipts: { type: [pendingReceipt], default: undefined },
    fingerprint: String, actorId: String, canonicalId: String,
    // Reference only. Raw file bytes, download URLs and tokens never enter the inbox.
    mediaId: { type: String, match: /^\d{5,30}$/ }, mediaMime: String, mediaHash: String,
    templateName: String, templateLanguage: String, consentAttestedAt: Number,
    // Staff attestations are private to this tenant. A WhatsApp reference
    // points at the original message and never copies its contents.
    consentSource: { type: String, enum: consentSources },
    consentPurpose: { type: String, enum: consentPurposes },
    consentObtainedAt: Number, consentMessageId: { type: String, match: /^[a-f0-9]{64}$/ },
  }, options);
  message.index({ scope: 1, threadId: 1, at: -1, _id: -1 });
  message.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

  // A suppression survives reconnect. Never write a raw phone number, name or
  // message to the opt-out collection.
  const suppression = new mongoose.Schema({ _id: key, blockedAt: Number }, options);
  return {
    Thread: model('MetaInboxThread', thread),
    Message: model('MetaInboxMessage', message),
    Suppression: model('MetaInboxSuppression', suppression),
  };
}

module.exports = { metaInboxModels, consentSources, consentPurposes };
