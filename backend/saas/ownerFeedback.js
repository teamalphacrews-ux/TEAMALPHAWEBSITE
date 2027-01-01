const { Workspace, Membership, Account } = require('./models');
const ownerScope = require('./ownerScope');
const { failure, validId } = require('./access');

const fields = '_id ownerFeedbackRevision ownerFeedback';
const options = { returnDocument: 'after', runValidators: true, timestamps: false };
const stale = () => failure(409, 'Your feedback changed. Reload it before making another change.');

function checkBody(body, allowed) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => !allowed.includes(key)) ||
      !Number.isSafeInteger(body.revision) || body.revision < 0 || body.revision >= Number.MAX_SAFE_INTEGER)
    throw failure(400, 'Check the feedback fields and reload if needed.');
}

function caseStudy(input, permission, now) {
  if (input === undefined) return undefined;
  const keys = ['challenge', 'change', 'outcome'];
  if (!permission || !input || typeof input !== 'object' || input.share !== true ||
    Object.keys(input).length !== 4 || !keys.every(key =>
      typeof input[key] === 'string' && input[key].trim() && input[key].length <= 320 &&
      !/[\x00-\x1f\x7f]/.test(input[key])))
    throw failure(400, 'Complete all three case study fields and confirm permission to share them.');
  return { ...Object.fromEntries(keys.map(key => [key, input[key].trim()])), consentAt: now };
}

function storyText(entry) {
  const story = entry.story;
  if (!story?.consentAt) return {};
  return { story: { challenge: story.challenge, change: story.change, outcome: story.outcome } };
}

function view(row, ownerId) {
  if (!row) throw stale();
  const entry = row.ownerFeedback;
  return { revision: row.ownerFeedbackRevision ?? 0,
    feedback: entry && String(entry.accountId) === String(ownerId) ? {
      rating: entry.rating, message: entry.message, submittedAt: entry.submittedAt,
      publicSharing: Boolean(entry.publicSharingAt), caseStudyContact: Boolean(entry.caseStudyContactAt),
      status: entry.status, ...storyText(entry), published: Boolean(entry.publishedAt) && publishingEnabled(),
    } : null };
}

async function read(req) {
  const scope = ownerScope(req);
  return view(await Workspace.findOne(scope).select(fields).lean(), scope.ownerAccountId);
}

// Keep the revision even after deletion. A stale tab must never restore withdrawn consent.
async function change(scope, revision, update) {
  const match = revision === 0 ? { $exists: false } : revision;
  const row = await Workspace.findOneAndUpdate({ ...scope, ownerFeedbackRevision: match },
    { ...update, $inc: { ownerFeedbackRevision: 1 } }, options).select(fields).lean();
  return view(row, scope.ownerAccountId);
}

async function save(req) {
  const scope = ownerScope(req);
  checkBody(req.body, ['rating', 'message', 'publicSharing', 'caseStudyContact', 'revision', 'story']);
  const { rating, message, publicSharing, caseStudyContact, revision } = req.body;
  if (!Number.isInteger(rating) || rating < 1 || rating > 5 ||
      typeof message !== 'string' || message.length > 1000 || !message.trim() ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(message) ||
      typeof publicSharing !== 'boolean' || typeof caseStudyContact !== 'boolean')
    throw failure(400, 'Choose a rating between 1 and 5, write up to 1,000 characters and check both permission choices.');
  const now = new Date();
  const story = caseStudy(req.body.story, publicSharing, now);
  // Replace, never merge. An edit invalidates every prior moderation decision.
  return change(scope, revision, { $set: { ownerFeedback: {
    accountId: scope.ownerAccountId, rating, message: message.trim(), submittedAt: now,
    ...(story && { story }),
    status: publicSharing ? 'pending' : 'private',
    ...(publicSharing && { publicSharingAt: now }),
    ...(caseStudyContact && { caseStudyContactAt: now }),
  } } });
}

async function withdraw(req) {
  const scope = ownerScope(req);
  checkBody(req.body, ['revision']);
  return change({ ...scope, 'ownerFeedback.accountId': scope.ownerAccountId },
    req.body.revision, { $unset: { ownerFeedback: 1 } });
}

// Platform operators only. The queue excludes private comments, account details and
// contact permission. Approval never creates a public record or sends a message.
const shareable = () => ({
  state: 'active', 'ownerFeedback.status': 'pending', 'ownerFeedback.publicSharingAt': { $type: 'date' },
  $expr: { $eq: ['$ownerAccountId', '$ownerFeedback.accountId'] },
});
const publishingEnabled = () => process.env.SAAS_ENABLED === 'true' && process.env.SAAS_PUBLIC_STUDIO_STORIES === 'true';
const approved = () => ({ ...shareable(), 'ownerFeedback.status': 'approved',
  'ownerFeedback.reviewedAt': { $type: 'date' }, 'ownerFeedback.reviewedBy': { $type: 'string' } });

async function queue({ after, status = 'pending' }) {
  if (!['pending','approved'].includes(status)) throw failure(400, 'Choose a feedback queue.');
  if (after !== undefined && !validId(after)) throw failure(400, 'Invalid feedback cursor.');
  const rows = await Workspace.find({ ...(status === 'approved' ? approved() : shareable()), ...(after && { _id: { $gt: after } }) })
    .select(fields).sort({ _id: 1 }).limit(21).lean();
  return { entries: rows.slice(0, 20).map(({ _id, ownerFeedbackRevision, ownerFeedback }) => ({
    id: String(_id), revision: ownerFeedbackRevision, message: ownerFeedback.message,
    rating: ownerFeedback.rating, submittedAt: ownerFeedback.submittedAt, ...storyText(ownerFeedback),
    ...(status === 'approved' && { published: Boolean(ownerFeedback.publishedAt),
      publishingEnabled: publishingEnabled(), version: ownerFeedback.publicationVersion || 0 }),
  })), next: rows.length > 20 ? String(rows[19]._id) : null };
}

async function review(id, body, actorId) {
  checkBody(body, ['decision', 'revision']);
  if (!validId(id) || !actorId || !['approved', 'declined'].includes(body.decision))
    throw failure(400, 'Choose a feedback entry and a moderation decision.');
  const result = await Workspace.updateOne({ ...shareable(), _id: id, ownerFeedbackRevision: body.revision },
    { $set: { 'ownerFeedback.status': body.decision, 'ownerFeedback.reviewedAt': new Date(),
      'ownerFeedback.reviewedBy': actorId } }, { timestamps: false, runValidators: true });
  if (result.modifiedCount !== 1) throw stale();
  return { status: body.decision };
}

// Publication is a separate, deliberate operator action. Only unedited, approved
// revisions are eligible. A stale tab cannot undo a subsequent removal.
async function publish(id, body, actorId) {
  checkBody(body, ['revision', 'version', 'publish']);
  if (!validId(id) || !actorId || typeof body.publish !== 'boolean' ||
    !Number.isSafeInteger(body.version) || body.version < 0 || body.version >= Number.MAX_SAFE_INTEGER)
    throw failure(400, 'Check your review selection and try again.');
  if (body.publish && !publishingEnabled()) throw failure(409, 'Public studio stories are disabled.');
  const changes = { $set: { 'ownerFeedback.publicationActor': actorId },
    $inc: { 'ownerFeedback.publicationVersion': 1 } };
  if (body.publish) changes.$set['ownerFeedback.publishedAt'] = new Date();
  else changes.$unset = { 'ownerFeedback.publishedAt': 1 };
  const result = await Workspace.updateOne({ ...approved(), _id: id, ownerFeedbackRevision: body.revision,
    'ownerFeedback.publishedAt': { $exists: !body.publish },
    'ownerFeedback.publicationVersion': body.version || { $exists: false },
  }, changes, { timestamps: false, runValidators: true });
  if (result.modifiedCount !== 1) throw stale();
  return { published: body.publish };
}

async function publicStories() {
  if (!publishingEnabled()) return { entries: [] };
  // Anonymous and uncached. Check the current account, workspace and membership
  // on every read. Never expose names, dates, identifiers or outreach permission.
  const rows = await Workspace.aggregate([
    { $match: { ...approved(), 'ownerFeedback.publishedAt': { $type: 'date' },
      'ownerFeedback.publicationActor': { $type: 'string' } } },
    { $sort: { 'ownerFeedback.publishedAt': -1, _id: 1 } },
    { $lookup: { from: Account.collection.name, localField: 'ownerAccountId', foreignField: '_id',
      pipeline: [{ $match: { state: 'active', frozen: { $ne: true } } }, { $project: { _id: 1 } }], as: 'account' } },
    { $match: { 'account.0': { $exists: true } } },
    { $lookup: { from: Membership.collection.name, localField: '_id', foreignField: 'workspaceId',
      let: { owner: '$ownerAccountId' }, pipeline: [
        { $match: { state: 'active', role: 'owner', $expr: { $eq: ['$accountId', '$$owner'] } } },
        { $project: { _id: 1 } }], as: 'membership' } },
    { $match: { 'membership.0': { $exists: true } } },
    { $limit: 6 },
    { $project: { _id: 0, rating: '$ownerFeedback.rating', message: '$ownerFeedback.message', story: '$ownerFeedback.story' } },
  ]);
  return { entries: rows.map(row => ({ rating: row.rating, message: row.message, ...storyText(row) })) };
}

module.exports = { read, save, withdraw, queue, review, publish, publishingEnabled, publicStories };
