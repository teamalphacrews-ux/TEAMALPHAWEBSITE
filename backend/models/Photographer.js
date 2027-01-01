const mongoose = require('mongoose');

const photographerSchema = new mongoose.Schema({
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    phone: String,
    // Consent is scoped to the studio and number. Never accept a timestamp or
    // phone key from the roster form, or carry it over in a restored backup.
    whatsappAssignmentPermission: {
        type: new mongoose.Schema({
            grantedAt: Date,
            revokedAt: Date,
            recordedBy: mongoose.Schema.Types.ObjectId,
            phoneKey: String,
        }, { _id: false }),
        select: false,
        default: undefined,
    },
    specialty: {
        type: String,
        enum: [
            'LEAD PHOTOGRAPHER',
            'LEAD CANDID PHOTOGRAPHER',
            'LEAD CINEMATOGRAPHER',
            'CONVENTIONAL PHOTOGRAPHER',
            'CONVENTIONAL VIDEOGRAPHER',
            'SPOT EDITOR',
            'EDITOR',
            'DRONE OPERATOR',
            'ASSISTANT',
            'LIVE STREAMER',
            'LED WALL OPERATOR'
        ],
        default: 'LEAD PHOTOGRAPHER'
    },
    status: {
        type: String,
        enum: ['Active', 'Inactive'],
        default: 'Active'
    },
    profileImage: String,
}, { timestamps: true });
photographerSchema.index({ 'whatsappAssignmentPermission.phoneKey': 1 }, { sparse: true });

module.exports = mongoose.models.Photographer || mongoose.model('Photographer', photographerSchema);
