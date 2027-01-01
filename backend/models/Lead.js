const mongoose = require('mongoose');

const leadSchema = new mongoose.Schema({
    name: { type: String, required: true },
    email: { type: String, required: true },
    phone: String,
    contactId: { type: mongoose.Schema.Types.ObjectId, ref: 'StudioContact' },
    studioProjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'StudioProject' },
    projectName: String,
    salesOwner: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    quotationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Quotation' },
    quotationStatus: String,
    quotationNumber: String,
    webhookEventId: { type: String, unique: true, sparse: true, immutable: true, select: false },
    source: { type: String, immutable: true },
    enquiryBudget: { type: String, immutable: true },
    formSubmissionKey: { type: String, select: false, immutable: true },
    formEmailKey: { type: String, select: false },
    formPhoneKey: { type: String, select: false },
    whatsappConsentAt: Date,
    // Legacy consent covered confirmations and payment reminders only.
    whatsappUpdatesAt: Date,
    // Booking v3 adds welcome links and pre-event confirmations.
    whatsappBookingAt: Date,
    whatsappConsentSource: { type: String, enum: ['form', 'written', 'inPerson'] },
    whatsappRecordedBy: { type: mongoose.Schema.Types.ObjectId, select: false },
    whatsappRevokedAt: Date,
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

leadSchema.index({ formPhoneKey: 1 }, { sparse: true });
leadSchema.index({ studioProjectId: 1 }, { unique: true, partialFilterExpression: { studioProjectId: { $type: 'objectId' } } });
leadSchema.index({ createdAt: -1 });
module.exports = mongoose.models.Lead || mongoose.model('Lead', leadSchema);
