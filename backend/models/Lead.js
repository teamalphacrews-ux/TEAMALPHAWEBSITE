const mongoose = require('mongoose');
const { normalizeEmail, normalizePhone } = require('../utils/leadAttribution');

const consentSchema = new mongoose.Schema({
    // Whether the lead agreed to be contacted (e.g. WhatsApp opt-in or a
    // Meta lead-form consent), where that agreement was captured, and when.
    optedIn: { type: Boolean, default: false },
    source: { type: String, trim: true, maxlength: 120 },
    at: Date,
    // Free-text record of what was agreed, e.g. the form disclaimer text.
    details: { type: String, trim: true, maxlength: 1000 },
}, { _id: false });

const attributionText = { type: String, trim: true, maxlength: 300 };

const leadSchema = new mongoose.Schema({
    name: { type: String, required: true, trim: true },
    // Email is optional when a phone number is present: Click-to-WhatsApp
    // leads often arrive with only a phone number. At least one contact
    // method is always required (see the required functions below).
    email: {
        type: String,
        trim: true,
        lowercase: true,
        maxlength: 254,
        set: value => normalizeEmail(value),
        required: [function () { return !this.phone; }, 'An email or phone number is required'],
    },
    phone: {
        type: String,
        trim: true,
        maxlength: 30,
        set: value => (typeof value === 'string' && value.trim() ? value.trim() : undefined),
        required: [function () { return !this.email; }, 'An email or phone number is required'],
    },
    // Normalised contact keys for dedupe/merge across channels. Kept in
    // sync by the pre-validate hook below; not set directly by clients.
    normalizedEmail: { type: String, select: false },
    normalizedPhone: { type: String, select: false },
    // --- Lead source and Meta attribution (Phase 1) ---
    // e.g. 'meta-lead-form', 'whatsapp', 'website', 'manual', 'referral'.
    source: { type: String, trim: true, maxlength: 80 },
    metaLeadId: { type: String, trim: true, maxlength: 100 },
    campaignId: attributionText,
    campaignName: attributionText,
    adsetId: attributionText,
    adsetName: attributionText,
    adId: attributionText,
    adName: attributionText,
    formId: attributionText,
    formName: attributionText,
    pageId: attributionText,
    whatsappConversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'WhatsAppConversation' },
    consent: { type: consentSchema, default: undefined },
    firstContactedAt: Date,
    qualifiedAt: Date,
    contactId: { type: mongoose.Schema.Types.ObjectId, ref: 'StudioContact' },
    studioProjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'StudioProject' },
    projectName: String,
    quotationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Quotation' },
    quotationStatus: String,
    quotationNumber: String,
    webhookEventId: { type: String, unique: true, sparse: true, immutable: true, select: false },
    status: {
        type: String,
        enum: ['New', 'Follow-up', 'Meeting', 'Negotiation', 'Converted', 'Archived'],
        default: 'New'
    },
    remarks: String,
    eventType: String,
    eventDate: Date,
    eventTime: String, // e.g. "10:00 AM"
    eventLocation: String, // e.g. "Taj Hotel, Mumbai"
    followUpDate: Date,
    notes: String,
    tasks: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Task' }],
    people: [String], // Access for group
    paymentStatus: {
        type: String,
        enum: ['Unpaid', 'Deposit Paid', 'Paid'],
        default: 'Unpaid'
    },
    totalAmount: { type: Number, default: 0 },
    depositAmount: { type: Number, default: 0 },
    galleryTag: { type: String },
    cloudLink: { type: String },
    cloudPassword: { type: String }
}, { timestamps: true });

leadSchema.pre('validate', function () {
    this.normalizedEmail = normalizeEmail(this.email);
    this.normalizedPhone = normalizePhone(this.phone);
});

leadSchema.index({ studioProjectId: 1 }, { unique: true, partialFilterExpression: { studioProjectId: { $type: 'objectId' } } });
leadSchema.index({ createdAt: -1 });
// One Studio X lead per Meta lead-form submission. Sparse so leads without
// a Meta lead ID (the vast majority today) are unaffected.
leadSchema.index({ metaLeadId: 1 }, { unique: true, sparse: true });
leadSchema.index({ normalizedPhone: 1 });
leadSchema.index({ normalizedEmail: 1 });
// Reporting: leads and bookings by source/campaign over time.
leadSchema.index({ source: 1, campaignId: 1, createdAt: -1 });
leadSchema.index({ whatsappConversationId: 1 }, { sparse: true });
module.exports = mongoose.models.Lead || mongoose.model('Lead', leadSchema);
