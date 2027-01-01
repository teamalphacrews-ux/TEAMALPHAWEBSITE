const mongoose = require('mongoose');
const assignments = require('../services/whatsappAssignments');

const taskSchema = new mongoose.Schema({
    title: { type: String, required: true },
    templateKey: { type: String, immutable: true },
    status: { type: String, enum: ['pending', 'completed'], default: 'pending' },
    dueDate: Date,
    lead: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead' },
    clientVisible: { type: Boolean, default: false },
    deliveryPublishedAt: Date,
    clientTitle: { type: String, default: '' },
    deliveryType: { type: String, enum: ['Photos', 'Album', 'Traditional video', 'Cinematic video', 'Other'], default: 'Other' },
    productionStage: { type: String, enum: ['Not started', 'In progress', 'Editing', 'In review', 'Awaiting your selection', 'Ready', 'Uploaded to Drive', 'Delivered'], default: 'Not started' },
    clientUpdate: { type: String, default: '' },
    photoProofs: { type: [String], default: undefined },
    deliveryUrl: { type: String, default: '' },
    assignee: { type: mongoose.Schema.Types.ObjectId, ref: 'Photographer', default: null },
    // Workspace memberships and production crew belong to different directories.
    chatAssignment: {
        type: new mongoose.Schema({
            assigneeId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
            assignedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
            name: { type: String, required: true },
        }, { _id: false }),
        immutable: true,
    }
}, { timestamps: true });

taskSchema.pre('save', require('../services/whatsappDeliverables').markPublication);
assignments.trackAssignments(taskSchema, assignments.markEditor);
taskSchema.index({ deliveryPublishedAt: 1, _id: 1 }, {
    partialFilterExpression: { clientVisible: true, deliveryPublishedAt: { $type: 'date' } },
});
taskSchema.index({ lead: 1, templateKey: 1 }, { unique: true, partialFilterExpression: { lead: { $type: 'objectId' }, templateKey: { $type: 'string' } } });
taskSchema.index({ status: 1, dueDate: 1, createdAt: -1 });
taskSchema.index({ createdAt: -1 });
taskSchema.index({ dueDate: 1 });
module.exports = mongoose.models.Task || mongoose.model('Task', taskSchema);
