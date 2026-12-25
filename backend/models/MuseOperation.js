const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  // Deterministic per grant and request ID. Mongo's unique _id prevents simultaneous replays.
  _id: String,
  grantId: { type: String, required: true },
  tool: { type: String, required: true },
  fingerprint: { type: String, required: true },
  status: { type: String, required: true, enum: [
    'pending', 'rejected', 'expired', 'processing', 'completed', 'sent', 'failed', 'unknown',
  ] },
  recordId: String,
  revision: String,
  summary: new mongoose.Schema({
    documentId: String, number: String, recipient: String, amount: Number, currency: String,
    sender: String, subject: String, message: String, terms: String,
  }, { _id: false }),
  expiresAt: Date,
  deleteAfter: { type: Date, required: true },
}, { timestamps: true, versionKey: false });

schema.index({ grantId: 1, createdAt: -1 });
schema.index({ deleteAfter: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model('MuseOperation', schema);
