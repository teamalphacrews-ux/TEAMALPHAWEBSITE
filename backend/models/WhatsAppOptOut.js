const mongoose = require('mongoose');

// A STOP belongs to the studio and number, independent of any enquiry or
// expiring dispatch. No phone, message, sender name or provider ID is stored.
const schema = new mongoose.Schema({
  _id: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
  revokedAt: { type: Date, required: true, immutable: true },
}, { versionKey: false });

module.exports = mongoose.models.WhatsAppOptOut || mongoose.model('WhatsAppOptOut', schema);
