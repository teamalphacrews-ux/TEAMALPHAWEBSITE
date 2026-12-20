const mongoose = require('mongoose');

const leadSchema = new mongoose.Schema({
    name: { type: String, required: true },
    email: { type: String, required: true },
    phone: String,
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

leadSchema.index({ studioProjectId: 1 }, { unique: true, partialFilterExpression: { studioProjectId: { $type: 'objectId' } } });
leadSchema.index({ createdAt: -1 });
module.exports = mongoose.models.Lead || mongoose.model('Lead', leadSchema);
