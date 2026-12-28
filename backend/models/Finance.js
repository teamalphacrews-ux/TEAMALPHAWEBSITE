const mongoose = require('mongoose');

const financeSchema = new mongoose.Schema({
    type: { type: String, enum: ['income', 'expense'], required: true },
    amount: {
        type: Number,
        required: true,
        validate: {
            validator: amount => amount > 0 && amount <= 1e9 && Math.round(amount * 100) / 100 === amount,
            message: 'Enter a positive amount up to one billion with at most two decimal places.',
        },
    },
    category: String,
    studioProjectId: { type: mongoose.Schema.Types.ObjectId, ref:'StudioProject', default:null },
    paymentInvoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', select: false, index: { sparse: true } },
    paymentBookingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', select: false, index: { sparse: true } },
    managedExpense: Boolean,
    crewAssignment: { type: String, select: false, unique: true, sparse: true },
    crewFeeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Finance', select: false },
    crewActor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', select: false },
    crewFee: { type: new mongoose.Schema({
        memberId: { type: mongoose.Schema.Types.ObjectId, ref: 'Photographer', required: true },
        eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event' },
        name: String, project: String, event: String, dueDate: String,
        unit: { type: String, enum: ['flat', 'hour', 'day'] },
        ratePaise: Number, units: Number, paidPaise: Number, revision: Number,
    }, { _id: false }), select: false },
    receipt: { mimeType:String, bytes:Number, updatedAt:Date },
    description: String,
    date: { type: Date, default: Date.now },
    status: { type: String, enum: ['Pending', 'Received', 'Paid'], default: 'Pending' }
}, { timestamps: true });

module.exports = mongoose.models.Finance || mongoose.model('Finance', financeSchema);
