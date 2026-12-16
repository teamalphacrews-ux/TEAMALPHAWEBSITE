const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { failure, validId } = require('./access');

// These records belong to the SaaS registry, outside every studio database.
const MODES = ['open', 'approval', 'paused'];
const REQUEST_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const registry = (name, schema) => mongoose.connection.models[name] || mongoose.connection.model(name, schema);
const RegistrationPolicy = registry('SaaSRegistrationPolicy', new mongoose.Schema({
  _id: String,
  mode: { type: String, required: true, enum: MODES },
  revision: { type: Number, required: true },
  actorId: { type: String, required: true },
}, { timestamps: true, versionKey: false }));

const requestSchema = new mongoose.Schema({
  // The verified identity comes only from a completed Google challenge. Do
  // not store provider tokens or return the subject hash to the browser.
  subjectHash: { type: String, unique: true, sparse: true, select: false },
  name: String, email: String, studioName: String,
  status: { type: String, enum: ['pending', 'approved', 'declined', 'completed'], required: true },
  actorId: String, reviewedAt: Date,
  expiresAt: { type: Date, required: true, expires: 0 },
}, { timestamps: true, versionKey: false });
requestSchema.index({ status: 1, createdAt: -1 });
const RegistrationRequest = registry('SaaSRegistrationRequest', requestSchema);

function policyView(row) {
  if (!row) return { mode: 'open', revision: 0 };
  if (!MODES.includes(row.mode)) throw failure(503, 'Registration settings are unavailable.');
  const { mode, revision, updatedAt, actorId } = row;
  return { mode, revision, updatedAt, actorId };
}
async function getPolicy() {
  return policyView(await RegistrationPolicy.findById('public').lean());
}
function requireActor(actorId) {
  if (typeof actorId !== 'string' || !actorId.trim() || actorId.length > 255) throw failure(403, 'Platform access required.');
}
async function setPolicy(mode, expectedRevision, actorId) {
  requireActor(actorId);
  if (!MODES.includes(mode) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
    throw failure(400, 'Choose a valid registration setting.');
  try {
    // The singleton _id also serializes competing first writes.
    const row = await RegistrationPolicy.findOneAndUpdate({ _id: 'public', revision: expectedRevision },
      { $set: { mode, actorId }, $inc: { revision: 1 } },
      { new: true, upsert: expectedRevision === 0, runValidators: true }).lean();
    if (row) return policyView(row);
  } catch (error) { if (error.code !== 11000) throw error; }
  throw failure(409, 'Registration settings changed. Refresh to see the latest setting.');
}
async function reviewRequest(id, decision, actorId) {
  requireActor(actorId);
  if (!validId(id) || !['approved', 'declined'].includes(decision)) throw failure(400, 'Choose a valid request and decision.');
  const now = new Date();
  const row = await RegistrationRequest.findOneAndUpdate(
    { _id: id, status: 'pending', expiresAt: { $gt: now } },
    { $set: { status: decision, actorId, reviewedAt: now, expiresAt: new Date(+now + REQUEST_LIFETIME_MS) } },
    { new: true, runValidators: true }).lean();
  if (!row) throw failure(409, 'This request was already reviewed or expired. Refresh the list.');
  return row;
}

async function admission(flow, details) {
  const { mode } = await getPolicy();
  if (mode === 'paused') throw failure(403, 'New studio registration is paused. Please try again later.');
  if (flow.provider !== 'google') {
    if (mode === 'approval') throw failure(403, 'Request approval with Google to register a studio.');
    return {};
  }
  const { subject, email } = flow.profile;
  const subjectHash = crypto.createHash('sha256').update(JSON.stringify(['google', subject, email])).digest('hex');
  let request = await RegistrationRequest.findOne({ subjectHash }).lean();
  // Never depend on MongoDB's asynchronous TTL sweep to expire an approval.
  if (request && request.expiresAt <= new Date()) {
    await RegistrationRequest.deleteOne({ _id: request._id, expiresAt: { $lte: new Date() } });
    request = await RegistrationRequest.findOne({ subjectHash }).lean();
  }
  // A change back to open does not override decisions on existing requests.
  if (!request && mode === 'open') return {};
  if (!request && !details) return { approvalRequired: true };
  if (!request) {
    const now = new Date();
    const record = { subjectHash, email, name: details.name, studioName: details.studioName, status: 'pending',
      createdAt: now, updatedAt: now, expiresAt: new Date(+now + REQUEST_LIFETIME_MS) };
    try {
      request = await RegistrationRequest.findOneAndUpdate({ subjectHash }, { $setOnInsert: record },
        { upsert: true, new: true, timestamps: false, runValidators: true }).lean();
    } catch (error) {
      if (error.code !== 11000) throw error;
      request = await RegistrationRequest.findOne({ subjectHash }).lean();
    }
  }
  if (request?.status === 'pending') return { pendingApproval: true };
  if (request?.status === 'approved' && request.expiresAt > new Date()) return { registrationRequestId: request._id };
  if (request?.status === 'declined') throw failure(403, 'Your studio registration request was declined. Contact Studio X OS support for help.');
  throw failure(409, 'The registration request has changed. Please sign in with Google again.');
}

// Activation and consumption commit together. Failed provisioning leaves
// approval available to retry. Successful registration drops applicant PII.
async function completeRequest(id, session) {
  const result = await RegistrationRequest.updateOne({ _id: id, status: 'approved', expiresAt: { $gt: new Date() } },
    { $set: { status: 'completed' }, $unset: { subjectHash: 1, name: 1, email: 1, studioName: 1 } }, { session });
  if (result.modifiedCount !== 1) throw failure(409, 'This approval expired or was already used. Start registration again.');
}
module.exports = { getPolicy, setPolicy, reviewRequest, admission, completeRequest, RegistrationPolicy, RegistrationRequest };
