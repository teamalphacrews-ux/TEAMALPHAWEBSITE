const { createHash } = require('node:crypto');
const { Schema, connection } = require('mongoose');
const { accessStatus } = require('./plans');
const { failure } = require('./access');

const RELEASE = '1.0.0';
const DAY = 86_400_000;
const enabled = () => process.env.STUDIO_AI_SUPPORT_ENABLED === 'true';
const digest = (value) => createHash('sha256').update(value).digest('hex');

// Apply before persistence and before building provider inputs. Never read file bytes, logs,
// clipboard, query strings or access tokens from the page. Treat even article edits as data.
function redact(value) {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFKC')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(
      /(?:https?:\/\/|www\.|(?:[\w-]+\.)+[\w-]{2,}\/|\/(?:q|quotes?|invoice[s]?|client|share|public|join|invite|project[s]?|smart-link)\/)[^\s<>"']+/gi,
      '[private link]',
    )
    .replace(/(?:\b(?:bearer|basic)\s+|(?:sk-|ghp_|AKIA|eyJ|rzp_(?:live|test)_))[\w./+=:-]+/gi, '[secret]')
    .replace(
      /\b(?:otp|pin|cvv|cvc|password|passcode|api[_ -]?key|secret|access[_ -]?token|refresh[_ -]?token|token|authorization|account (?:no\.?|number)|card number|upi id|ifsc|bank account|routing number|verification code|security code|email code)["']?\s*(?:[:=]|\bis\b|\bwas\b|\s+(?=\d))\s*["']?[^\n,;]*/gi,
      '[private detail]',
    )
    .replace(
      /\b(?:password|passcode|otp|pin|cvv|cvc|secret|token)\s+(?!reset\b|again\b|form\b|field\b|expired\b|doesn|isn|not\b|recovery\b|failed\b|issue\b)[\w!@#$%^&*+=.~/-]*[\d!@#$%^&*+=.~/-][^\s,;]*/gi,
      '[secret]',
    )
    .replace(
      /\b(?:password|passcode|secret|pin|otp|api key|token|cvv|cvc)\s+(?!reset\b|verification\b|again\b|form\b|field\b|expired\b|doesn|isn|not\b|recovery\b|failed\b|issue\b|settings\b|is\b|and\b|or\b|to\b|here\b|on\b|for\b|change\b|required\b|has\b|was\b)[^\s,;]{3,}/gi,
      '[secret]',
    )
    .replace(/\b(?:[A-Z]{4}0[A-Z0-9]{6}|[A-Z]{2}\d{2}[A-Z0-9]{11,30})\b/g, '[bank reference]')
    .replace(/\b(?:INV|INTA|QATA|Q)-[A-Za-z0-9./_-]*\d[A-Za-z0-9./_-]*\b/gi, '[document]')
    .replace(/\b[\w.+-]+@[\w.-]+/g, '[address]')
    .replace(/\b(?:pay|order|rfnd|txn|sub|inv|acct)_[\w-]{5,}/gi, '[payment reference]')
    .replace(/(?:₹|\$|€|£|\b(?:INR|USD|EUR|GBP)\b)\s*\d[\d.,]*/gi, '[amount]')
    .replace(/\b[0-9a-f]{24,}\b/gi, '[record]')
    .replace(/\b(?:\d[ .-]?){6,}\b/g, '[number]')
    .replace(/\b\d{4}\b(?=\s*(?:is my |as )?(?:otp|pin|cvv|code))/gi, '[code]')
    .trim();
}

function accessStamp(req) {
  const { membership, workspace } = req.saas;
  return digest(
    JSON.stringify([
      membership._id,
      membership.role,
      req.user.id,
      req.user.studioOwner,
      req.user.moduleAccess,
      workspace.resetRevision || 0,
      workspace.setupStep || null,
      workspace.planId,
      accessStatus(workspace),
      RELEASE,
    ]),
  );
}
function keys(value, names) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !names.includes(key))
  )
    throw failure(400, 'Check the support fields.');
}
function requestKey(v) {
  if (typeof v !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v))
    throw failure(400, 'Open the conversation again.');
  return v.toLowerCase();
}
const objectId = { type: Schema.Types.ObjectId, required: true };
const turn = new Schema(
  {
    requestId: String,
    at: Date,
    message: String,
    answer: String,
    articleId: String,
    state: String,
    translation: String,
    tool: String,
    action: String,
    reason: String,
    source: String,
  },
  { _id: false },
);
const schema = new Schema(
  {
    accountId: objectId,
    workspaceId: objectId,
    stamp: String,
    firstKey: String,
    fingerprint: String,
    clientVersion: String,
    module: String,
    language: String,
    release: String,
    code: String,
    correlation: String,
    errorAt: Date,
    recordId: String,
    kind: String,
    articleId: String,
    waitingForReference: Boolean,
    turns: { type: [turn], default: [] },
    attempts: { type: Number, default: 0 },
    repairStarted: Boolean,
    priority: { type: String, default: 'normal' },
    repeat: Boolean,
    firstEligibleAt: Date,
    eligibleAt: Date,
    reason: String,
    submittedAt: Date,
    previewDigest: String,
    previewExpires: Date,
    busy: String,
    busyAt: Date,
    resolution: { type: String, default: '' },
    satisfaction: Boolean,
    failedRepair: Boolean,
    lastActivity: Date,
    purgeAt: Date,
  },
  { timestamps: true },
);
schema.index({ accountId: 1, workspaceId: 1, firstKey: 1 }, { unique: true });
schema.index({ accountId: 1, workspaceId: 1, stamp: 1, lastActivity: -1 });
schema.index({ createdAt: -1 });
schema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

const audit = new Schema({
  actor: { type: String, required: true },
  action: { type: String, required: true },
  target: String,
  outcome: String,
  accountId: Schema.Types.ObjectId,
  workspaceId: Schema.Types.ObjectId,
  at: { type: Date, default: Date.now, expires: 90 * 86400 },
});
const SupportIssue = connection.models.SaaSSupportIssue || connection.model('SaaSSupportIssue', schema);
const SupportAudit = connection.models.SaaSSupportAudit || connection.model('SaaSSupportAudit', audit);
async function purge(accountId, session, owned) {
  if (!session?.inTransaction()) throw failure(409, 'Review account deletion again.');
  const where = { $or: [{ accountId }, { workspaceId: { $in: owned } }] };
  await SupportIssue.deleteMany(where, { session });
  await SupportAudit.deleteMany(where, { session });
}
function respond(fn) {
  return async (req, res) => {
    try {
      res.json(await fn(req));
    } catch (error) {
      if (Number.isInteger(error.status) && error.status >= 400 && error.status < 500)
        return res.status(error.status).json({ msg: error.message });
      res.status(503).json({ msg: 'Support could not finish that step. Retry with the same details.' });
    }
  };
}
module.exports = {
  RELEASE,
  DAY,
  enabled,
  digest,
  redact,
  accessStamp,
  keys,
  requestKey,
  SupportIssue,
  SupportAudit,
  purge,
  respond,
};
