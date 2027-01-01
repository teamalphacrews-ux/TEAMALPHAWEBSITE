const mongoose = require('mongoose');
const assignments = require('../services/whatsappAssignments');

const eventSchema = new mongoose.Schema({
    title: { type: String, required: true },
    start: { type: Date, required: true },
    end: { type: Date, required: true },
    allDay: { type: Boolean, default: false },
    startDate: { type: String, default: '' },
    endDateExclusive: { type: String, default: '' },
    dateTimezone: { type: String, default: '' },
    contactId: {type:mongoose.Schema.Types.ObjectId,ref:'StudioContact',default:null},
    studioProjectId: {type:mongoose.Schema.Types.ObjectId,ref:'StudioProject',default:null},
    lead: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead' },
    location: String,
    teamMembers: [String],
    type: { type: String, enum: ['Wedding', 'Pre-Wedding', 'Engagement', 'Meeting', 'Birthday', 'Other'], default: 'Wedding' },
    photos: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Gallery' }],
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    googleEventId: { type: String, unique: true, sparse: true },
    googleEventType: { type: String, default: 'default' },
    isReadOnly: { type: Boolean, default: false },
    lastUpdatedFrom: { type: String, enum: ['local', 'google'], default: 'local' },
    origin: { type: String, enum: ['local', 'google'], default: 'local' },
    description: String
}, { timestamps: true });
assignments.trackAssignments(eventSchema, assignments.markEvent);
eventSchema.index({ start: 1 });
eventSchema.index({ end: 1 });
// Keep both sides of the production schedule's linked-session lookup indexed.
eventSchema.index({ lead: 1 }, { sparse: true });
eventSchema.index({ studioProjectId: 1 }, { sparse: true });

module.exports = mongoose.models.Event || mongoose.model('Event', eventSchema);
