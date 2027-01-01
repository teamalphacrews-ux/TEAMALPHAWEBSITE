const mongoose = require('mongoose');

// One challenge per tenant and destination. Replacing the code preserves
// throttling across documents, Smart Link rotations, and repeat requests.
const schema = new mongoose.Schema({
  _id: String,
  context: String, nonce: String, proof: { type: String, select: false },
  requestedAt: Date, expiresAt: Date, remaining: Number,
  windowStart: Date, sentCount: Number, purgeAt: Date,
}, { versionKey: false });
schema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.models.ApprovalChallenge || mongoose.model('ApprovalChallenge', schema);
