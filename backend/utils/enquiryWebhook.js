const { createHash, timingSafeEqual } = require('node:crypto');
const { ATTRIBUTION_FIELDS, normalizeEmail, normalizePhone, phoneMatchKeys } = require('./leadAttribution');

const ALLOWED_FIELDS = new Set(['name', 'email', 'phone', 'eventType', 'eventDate', 'eventLocation', 'notes', 'event_id',
    ...ATTRIBUTION_FIELDS, 'consent', 'firstContactedAt', 'qualifiedAt']);
const CONSENT_FIELDS = new Set(['optedIn', 'source', 'at', 'details']);

function isWebhookConfigured(secret) {
    return typeof secret === 'string' && secret.length >= 32 && !/\s/.test(secret);
}

function validWebhookToken(header, secret) {
    if (!isWebhookConfigured(secret) || typeof header !== 'string') return false;
    const match = /^Bearer ([^\s]+)$/i.exec(header);
    if (!match) return false;
    const hash = value => createHash('sha256').update(value).digest();
    return timingSafeEqual(hash(match[1]), hash(secret));
}

function validationError(message) {
    const error = new Error(message);
    error.status = 400;
    return error;
}

function validateEnquiry(body, headerKey) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw validationError('A JSON enquiry object is required');
    if (Object.keys(body).some(field => !ALLOWED_FIELDS.has(field))) throw validationError('Payload contains unsupported fields');
    const text = (field, maximum, required = false) => {
        const value = body[field];
        if (value === undefined || value === null || value === '') {
            if (required) throw validationError(`${field} is required`);
            return undefined;
        }
        if (typeof value !== 'string' || !value.trim() || value.trim().length > maximum || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) {
            throw validationError(`${field} must be valid text of at most ${maximum} characters`);
        }
        return value.trim();
    };
    const name = text('name', 120, true);
    // Email is optional when a phone number is present (WhatsApp leads);
    // at least one contact method is required.
    const rawEmail = text('email', 254);
    const email = rawEmail ? rawEmail.toLowerCase() : undefined;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw validationError('email must be a valid email address');
    const phone = text('phone', 30);
    if (phone && (!/^[+\d\s().-]+$/.test(phone) || phone.replace(/\D/g, '').length < 7 || phone.replace(/\D/g, '').length > 15)) {
        throw validationError('phone must contain between 7 and 15 digits');
    }
    if (!email && !phone) throw validationError('An email or phone number is required');
    const eventDate = text('eventDate', 10);
    if (eventDate && (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate) || Number.isNaN(Date.parse(eventDate)) || new Date(eventDate).toISOString().slice(0, 10) !== eventDate)) {
        throw validationError('eventDate must be a real date in YYYY-MM-DD format');
    }
    const key = headerKey === undefined ? text('event_id', 200) : headerKey;
    if (typeof key !== 'string' || !key.trim() || key.length > 200 || /[\s\u0000-\u001f]/.test(key)) {
        throw validationError('A non-empty Idempotency-Key header or event_id is required (maximum 200 characters, no whitespace)');
    }
    const lead = { name, status: 'New' };
    if (email) lead.email = email;
    for (const [field, value] of Object.entries({ phone, eventDate,
        eventType: text('eventType', 80), eventLocation: text('eventLocation', 240), notes: text('notes', 4000) })) {
        if (value !== undefined) lead[field] = value;
    }
    // Meta/source attribution (Phase 1). IDs are opaque strings; names are
    // display text. whatsappConversationId must be a Studio X record ID.
    for (const field of ATTRIBUTION_FIELDS) {
        const value = text(field, field === 'source' ? 80 : field === 'metaLeadId' ? 100 : 300);
        if (value !== undefined) lead[field] = value;
    }
    if (lead.whatsappConversationId && !/^[a-f\d]{24}$/i.test(lead.whatsappConversationId)) {
        throw validationError('whatsappConversationId must be a valid record ID');
    }
    if (lead.metaLeadId && !lead.source) lead.source = 'meta-lead-form';
    for (const field of ['firstContactedAt', 'qualifiedAt']) {
        const value = text(field, 40);
        if (value !== undefined) {
            const at = new Date(value);
            if (Number.isNaN(at.getTime())) throw validationError(`${field} must be a valid date/time`);
            lead[field] = at;
        }
    }
    if (body.consent !== undefined) {
        const consent = body.consent;
        if (!consent || typeof consent !== 'object' || Array.isArray(consent)
            || Object.keys(consent).some(field => !CONSENT_FIELDS.has(field))) {
            throw validationError('consent must be an object with optedIn, source, at and/or details');
        }
        const parsed = {};
        if (consent.optedIn !== undefined) {
            if (typeof consent.optedIn !== 'boolean') throw validationError('consent.optedIn must be a boolean');
            parsed.optedIn = consent.optedIn;
        }
        for (const [field, maximum] of [['source', 120], ['details', 1000]]) {
            const value = consent[field];
            if (value === undefined || value === null || value === '') continue;
            if (typeof value !== 'string' || !value.trim() || value.trim().length > maximum
                || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) {
                throw validationError(`consent.${field} must be valid text of at most ${maximum} characters`);
            }
            parsed[field] = value.trim();
        }
        if (consent.at !== undefined && consent.at !== null && consent.at !== '') {
            const at = new Date(consent.at);
            if (typeof consent.at !== 'string' || Number.isNaN(at.getTime())) {
                throw validationError('consent.at must be a valid date/time');
            }
            parsed.at = at;
        }
        if (Object.keys(parsed).length) lead.consent = parsed;
    }
    lead.normalizedEmail = normalizeEmail(lead.email);
    lead.normalizedPhone = normalizePhone(lead.phone);
    return { key, lead };
}


const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Find an existing lead for the same person: normalised phone first, then
// normalised email, then Meta lead ID. Leads are stored per studio
// workspace database, so this lookup is already workspace-scoped.
// Legacy leads may not have normalised keys yet, so raw phone/email
// variants are matched as a fallback.
async function findDuplicateLead(Lead, lead) {
    const select = query => (query && typeof query.select === 'function'
        ? query.select('+normalizedPhone +normalizedEmail') : query);
    if (lead.phone) {
        const keys = phoneMatchKeys(lead.phone);
        const digits = normalizePhone(lead.phone);
        const conditions = [{ normalizedPhone: { $in: keys } }];
        if (digits && digits.length === 10) conditions.push({ normalizedPhone: new RegExp(`${digits}$`) });
        // Legacy formatted numbers, e.g. "+91 98765 43210".
        conditions.push({ phone: new RegExp(`^\\+?[\\s().-]*${digits.split('').join('[\\s().-]*')}$`) });
        const byPhone = await select(Lead.findOne({ $or: conditions }));
        if (byPhone) return byPhone;
    }
    if (lead.email) {
        const byEmail = await select(Lead.findOne({ $or: [
            { normalizedEmail: normalizeEmail(lead.email) },
            { email: new RegExp(`^${escapeRegex(lead.email)}$`, 'i') },
        ] }));
        if (byEmail) return byEmail;
    }
    if (lead.metaLeadId) {
        const byMetaLead = await select(Lead.findOne({ metaLeadId: lead.metaLeadId }));
        if (byMetaLead) return byMetaLead;
    }
    return null;
}

// Merge a repeat enquiry into the existing lead: refresh attribution and
// consent, fill blank contact/event fields, and keep the original record's
// identity, status and history untouched.
function mergeLeadFields(existing, incoming) {
    const set = {};
    for (const field of ATTRIBUTION_FIELDS) {
        if (incoming[field] !== undefined) set[field] = incoming[field];
    }
    if (incoming.consent !== undefined) set.consent = incoming.consent;
    for (const field of ['email', 'phone', 'eventType', 'eventDate', 'eventLocation']) {
        if (!existing[field] && incoming[field] !== undefined) set[field] = incoming[field];
    }
    if (incoming.notes && !(existing.notes || '').includes(incoming.notes)) {
        set.notes = existing.notes ? `${existing.notes}\n${incoming.notes}` : incoming.notes;
    }
    const earliest = [existing.firstContactedAt, incoming.firstContactedAt]
        .filter(Boolean).map(value => new Date(value)).filter(value => !Number.isNaN(value.getTime()))
        .sort((a, b) => a - b)[0];
    if (earliest) set.firstContactedAt = earliest;
    if (incoming.qualifiedAt) set.qualifiedAt = incoming.qualifiedAt;
    set.normalizedEmail = normalizeEmail(set.email || existing.email);
    set.normalizedPhone = normalizePhone(set.phone || existing.phone);
    return set;
}

function createEnquiryWebhookHandler({ Lead, getSecret = () => process.env.ENQUIRY_WEBHOOK_SECRET }) {
    let indexReady;
    const ensureReceiptIndex = async () => {
        if (!indexReady) {
            indexReady = (async () => {
                await Lead.init();
                // Explicitly ensure uniqueness even when autoIndex is disabled.
                await Lead.collection.createIndex({ webhookEventId: 1 }, { unique: true, sparse: true });
                await Lead.collection.createIndex({ metaLeadId: 1 }, { unique: true, sparse: true });
            })().catch(error => { indexReady = undefined; throw error; });
        }
        return indexReady;
    };
    return async (req, res) => {
        const secret = getSecret();
        if (!isWebhookConfigured(secret)) return res.status(503).json({ error: 'Enquiry webhook is not configured' });
        if (!validWebhookToken(req.header('authorization'), secret)) return res.status(401).json({ error: 'Webhook authentication failed' });
        let validated;
        try {
            validated = validateEnquiry(req.body, req.header('idempotency-key'));
        } catch (error) {
            return res.status(400).json({ error: error.message });
        }
        try {
            // Wait for the unique index before accepting deliveries. A retry
            // cannot insert a second lead even when two requests arrive together.
            await ensureReceiptIndex();
            // Exact redelivery of an earlier webhook: return its receipt.
            const receipt = await Lead.findOne({ webhookEventId: validated.key }).select('_id');
            if (receipt) return res.status(200).json({ success: true, leadId: String(receipt._id), duplicate: true });
            // Same person through another delivery/channel: merge the new
            // attribution into their existing lead instead of duplicating.
            const existing = await findDuplicateLead(Lead, validated.lead);
            if (existing) {
                const merged = await Lead.findOneAndUpdate(
                    { _id: existing._id },
                    { $set: mergeLeadFields(existing, validated.lead) },
                    { new: true, runValidators: true }
                );
                return res.status(200).json({ success: true, leadId: String((merged || existing)._id), duplicate: true });
            }
            const receivedAt = new Date();
            const result = await Lead.findOneAndUpdate(
                { webhookEventId: validated.key },
                { $setOnInsert: { ...validated.lead, webhookEventId: validated.key, createdAt: receivedAt, updatedAt: receivedAt } },
                { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true, includeResultMetadata: true, timestamps: false }
            );
            const duplicate = !!result.lastErrorObject?.updatedExisting;
            return res.status(duplicate ? 200 : 201).json({ success: true, leadId: String(result.value._id), duplicate });
        } catch (error) {
            // A concurrent insert can win between matching and upserting.
            // The winner remains the durable receipt; do not create another lead.
            if (error.code === 11000) {
                try {
                    const existing = await Lead.findOne({ webhookEventId: validated.key }).select('_id');
                    if (existing) return res.status(200).json({ success: true, leadId: String(existing._id), duplicate: true });
                } catch { /* Fall through to a retryable response. */ }
            }
            console.error('Enquiry webhook storage failed:', error.name || 'DatabaseError');
            return res.status(503).json({ error: 'Unable to save enquiry; retry with the same idempotency key' });
        }
    };
}

module.exports = { isWebhookConfigured, validWebhookToken, validateEnquiry, createEnquiryWebhookHandler, findDuplicateLead, mergeLeadFields };
