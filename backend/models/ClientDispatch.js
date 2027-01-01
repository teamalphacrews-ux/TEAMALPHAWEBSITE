const mongoose = require('mongoose');
// No client contact details or provider credentials are copied into this log.
// A stable event id allows at most one provider submission per recipient/event.
const schema = new mongoose.Schema({
  _id: String,
  kind: { type: String, enum: ['emailReply', 'ownerAlert', ...Object.keys(require('../utils/whatsappRules').rules)] },
  lead: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead' },
  invoice: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice' },
  quotation: { type: mongoose.Schema.Types.ObjectId, ref: 'Quotation' },
  task: { type: mongoose.Schema.Types.ObjectId, ref: 'Task' },
  project: { type: mongoose.Schema.Types.ObjectId, ref: 'StudioProject' },
  event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event' },
  photographer: { type: mongoose.Schema.Types.ObjectId, ref: 'Photographer' },
  deliveryRoute: { type: String, select: false },
  providerMessageKey: { type: String, select: false },
  recipientKey: { type: String, select: false },
  state: { type: String, enum: ['queued', 'sending', 'submitted', 'sent', 'delivered', 'read', 'failed', 'unknown', 'skipped'] },
  expiresAt: { type: Date, index: { expires: 0 } },
}, { timestamps: true });
schema.index({ providerMessageKey: 1 }, { sparse: true });
schema.index({ state: 1, createdAt: 1 });
schema.index({ createdAt: -1 });
schema.index({ deliveryRoute: 1, updatedAt: -1 }, { sparse: true });
module.exports = mongoose.models.ClientDispatch || mongoose.model('ClientDispatch', schema);
