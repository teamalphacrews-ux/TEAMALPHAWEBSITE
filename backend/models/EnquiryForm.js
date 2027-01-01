const mongoose = require('mongoose');
const { rules } = require('../utils/whatsappRules');
const schema = new mongoose.Schema({
  _id: String,
  token: { type: String, select: false },
  version: { type: Number, default: 0 },
  enabled: Boolean,
  emailReply: Boolean,
  ownerAlert: Boolean,
  autoAssign: Boolean,
  // Owner-only destination. Bind permission to this owner and this exact number.
  ownerWhatsApp: { type: new mongoose.Schema({
    owner: { type: mongoose.Schema.Types.ObjectId, required: true },
    digits: { type: String, required: true },
    consentAt: { type: Date, required: true },
  }, { _id: false }), select: false },
  lastAssignedTo: { type: mongoose.Schema.Types.ObjectId, select: false },
  ...Object.fromEntries(Object.keys(rules).map(key => [key, Boolean])),
  // Clients cannot supply these timestamps. Reactivating a switch starts a new window.
  whatsappSince: { type: new mongoose.Schema(
    Object.fromEntries(Object.keys(rules).map(key => [key, Date])), { _id: false }),
  },
  followUpDays: { type: Number, min: 0, max: 14 },
  submissionRevision: { type: Number, default: 0 },
}, { timestamps: true });
module.exports = mongoose.models.EnquiryForm || mongoose.model('EnquiryForm', schema);
