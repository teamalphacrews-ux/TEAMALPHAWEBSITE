const mongoose = require('mongoose');
const reader = new mongoose.Schema({
  id: { type: String, required: true },
  // No default. An older backend could already have begun a write.
  phase: { type: String, enum: ['passive', 'active'] },
  dataVersion: { type: Number, required: true, min: 0 },
  expiresAt: { type: Date, required: true },
}, { _id: false });
const schema = new mongoose.Schema({
  _id: { type: String, default: 'legacy' },
  dataVersion: { type: Number, default: 0, min: 0, validate: Number.isSafeInteger },
  integrationsPaused: { type: Boolean, default: false },
  resetCleanupPending: { type: Boolean, default: false },
  uncertainReaders: { type: Boolean, default: false },
  maintenanceToken: String,
  maintenanceUntil: Date,
  readers: { type: [reader], default: () => [] },
}, { versionKey: false });
// The control database keeps one lease row per studio and one for the personal installation.
// No timestamps: no-op admission checks must not change a transaction snapshot.
module.exports = mongoose.connection.models.StudioArchiveState ||
  mongoose.connection.model('StudioArchiveState', schema);
