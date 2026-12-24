const express = require('express');
const { randomBytes } = require('node:crypto');
const { connection } = require('mongoose');
const { validId, failure } = require('./access');
const { lockWorkspaceOwnership } = require('./service');
const { Membership } = require('./models');
const {
  SupportIssue,
  RELEASE,
  DAY,
  enabled,
  accessStamp,
  redact,
  keys,
  requestKey,
  digest,
  respond,
} = require('./supportCore');
const { modules, shortcuts, decide, outage, reference } = require('./supportDecision');

const unavailable = () => failure(404, 'This issue isn’t available in your current workspace.');
const busy = () => failure(409, 'A check is in progress. Resume this conversation in a moment.');
const scope = (req) => ({ ...req.helpScope, stamp: accessStamp(req), purgeAt: { $gt: new Date() } });
const issueWhere = (req, id = req.params.id) => {
  if (!validId(id)) throw unavailable();
  return { ...scope(req), _id: id };
};
const errorCatalog = require('./supportErrors.json');
const opaqueReference = value => 'ref-' + digest(value).slice(0, 12);
function contextOf(context = {}) {
  keys(context, ['module', 'code', 'recordId', 'requestId', 'version', 'fromError', 'language']);
  const field = (v) =>
    typeof v === 'string' && /^[a-z0-9_-]{1,64}$/i.test(v) && !/^(?:eyJ|sk-|rzp_|pay_|order_|ghp_)/i.test(v)
      ? v
      : undefined;
  const code = field(context.code)?.toUpperCase();
  const requestId = field(context.requestId);
  return {
    module: modules.has(context.module) ? context.module : 'overview',
    language: typeof context.language === 'string' && /^[a-z]{2}$/.test(context.language) ? context.language : 'en',
    code: code && (Object.hasOwn(errorCatalog, code) ? code : opaqueReference(code)),
    correlation:
      requestId &&
      (/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(requestId)
        ? requestId
        : opaqueReference(requestId)),
    errorAt: context.fromError ? new Date() : undefined,
    recordId: validId(context.recordId) ? context.recordId : undefined,
    clientVersion:
      typeof context.version === 'string' &&
      /^(?:v?\d{1,3}\.\d{1,3}\.\d{1,3}(?:-[a-z0-9.-]{1,20})?|[a-f0-9]{7,40})$/i.test(context.version)
        ? context.version
        : undefined,
    release: RELEASE,
  };
}
const ticketFor = (req, id) =>
  require('./platformSupport')
    .PlatformTicket.findOne({ ...req.helpScope, issueId: id })
    .select('_id status')
    .lean();
function articleFields(row) {
  if (!row) return null;
  const { id, module, title, path, answer, checks, verification, escalation, source } = row;
  return {
    id,
    module,
    title,
    path: typeof path === 'string' && /^\/(?:admin|studio-os)(?:\/|$)/.test(path) ? path : null,
    answer,
    checks,
    verification,
    escalation,
    source,
  };
}
async function view(req, row) {
  if (!row) throw unavailable();
  const last = row.turns.at(-1);
  const ticket = row.submittedAt && (await ticketFor(req, row._id));
  const lookup = require('./supportKnowledge').lookup;
  const ids = [...new Set(row.turns.map((t) => t.articleId).filter((id) => id?.startsWith('staff-')))];
  const current = new Map(await Promise.all(ids.map(async (id) => [id, await lookup(req, id).catch(() => null)])));
  const article =
    last?.articleId &&
    (current.has(last.articleId)
      ? current.get(last.articleId)
      : await lookup(req, last.articleId).catch(() => null));
  return {
    id: String(row._id),
    module: row.module,
    priority: row.priority,
    turns: row.turns.map(
      ({ message, answer, at, state, tool, action, source, reason, articleId, translation }) => ({
        message,
        at,
        state,
        tool,
        action,
        source,
        reason,
        translation,
        answer:
          current.has(articleId) && !current.get(articleId)
            ? 'This guide has changed. Check Help articles for the latest guidance.'
            : answer,
      }),
    ),
    eligible: !!row.eligibleAt && !row.submittedAt && !row.resolution,
    reason: row.reason,
    resolution: row.resolution,
    satisfaction: row.satisfaction,
    needsRecord: row.waitingForReference,
    ticketId: ticket ? String(ticket._id) : null,
    submitted: Boolean(row.submittedAt),
    article: articleFields(article),
    recovery: row.kind === 'recovery',
    showTickets: row.kind === 'tickets',
    busy: !!row.busy && Date.now() - row.busyAt < 30000,
  };
}

async function openIssue(req, key, message) {
  const data = contextOf(req.body.context),
    now = Date.now();
  const ref = reference(req.body.message.trim(), data, data.module);
  const fingerprint = digest(
    [
      req.helpScope.accountId,
      req.helpScope.workspaceId,
      data.module,
      ref,
      data.code,
      message.toLowerCase().replace(/\s+/g, ' '),
    ].join('|'),
  );
  return connection.transaction(async (session) => {
    const { accountId, workspaceId } = req.helpScope;
    // Serialize per-account opens, including retries from another tab and account removal.
    await lockWorkspaceOwnership(accountId, session);
    if (
      !(await Membership.exists({
        ...req.helpScope,
        _id: req.saas.membership._id,
        state: 'active',
        role: req.saas.membership.role,
      }).session(session))
    )
      throw unavailable();
    const existing = await SupportIssue.findOne({ ...req.helpScope, firstKey: key }).session(session);
    if (existing) {
      if (existing.stamp !== accessStamp(req) || existing.fingerprint !== fingerprint || +existing.purgeAt <= now)
        throw unavailable();
      return existing;
    }
    const matching = await SupportIssue.findOne({ ...scope(req), fingerprint })
      .sort({ createdAt: -1 })
      .session(session);
    if (matching?.submittedAt && (ref || now - matching.submittedAt < 30000)) {
      const ticket = await ticketFor(req, matching._id).session(session);
      if (ticket && !['closed', 'resolved'].includes(ticket.status)) return matching;
    }
    if (matching && !matching.resolution && !matching.submittedAt && now - matching.createdAt < 30000)
      return matching;
    if (
      (await SupportIssue.countDocuments({ accountId, createdAt: { $gt: new Date(now - 600000) } }).session(
        session,
      )) >= 30
    )
      throw failure(429, 'Too many new issues. Resume one of your conversations or try again later.');
    const [row] = await SupportIssue.create(
      [
        {
          accountId,
          workspaceId,
          stamp: accessStamp(req),
          firstKey: key,
          fingerprint,
          ...data,
          lastActivity: new Date(now),
          repeat: !!matching,
          purgeAt: new Date(now + 90 * DAY),
        },
      ],
      { session },
    );
    return row;
  });
}

async function message(req) {
  keys(req.body, req.params.id ? ['requestId', 'message'] : ['requestId', 'message', 'context']);
  const key = requestKey(req.body.requestId),
    raw = req.body.message;
  if (typeof raw !== 'string' || raw.length > 1200 || !redact(raw))
    throw failure(400, 'Describe what happened in up to 1,200 characters.');
  const text = redact(raw);
  const row = req.params.id ? await SupportIssue.findOne(issueWhere(req)) : await openIssue(req, key, text);
  if (!row) throw unavailable();
  if (row.submittedAt || row.turns.some((t) => t.requestId === key) || (!req.params.id && row.firstKey !== key))
    return view(req, row);
  if (row.turns.length >= 24)
    throw failure(409, 'This conversation is full. Start a new issue or review a ticket.');
  const interrupted = Boolean(row.busy);
  // Claim once before any tool executes. An expired claim always escalates for review.
  const claim = randomBytes(16).toString('hex');
  const locked = await SupportIssue.findOneAndUpdate(
    {
      ...issueWhere(req, String(row._id)),
      __v: row.__v,
      submittedAt: null,
      $or: [{ busy: null }, { busyAt: { $lt: new Date(Date.now() - 30000) } }],
    },
    { $set: { busy: claim, busyAt: new Date() }, $inc: { __v: 1 } },
    { new: true },
  );
  if (!locked) throw busy();
  let response;
  try {
    response = await decide(req, locked, raw, { interrupted });
  } catch {
    response = outage();
  }
  const now = new Date(),
    attempt = Boolean(
      response.source === 'uncertain' ||
        response.action ||
        response.tool ||
        response.articleId ||
        response.state === 'question',
    );
  if (attempt && !response.needsRecord && response.kind !== 'assessment' && response.kind !== 'tickets')
    locked.attempts++;
  if (response.kind) locked.kind = response.kind;
  if (response.module && response.module !== locked.module) {
    locked.module = response.module;
    locked.recordId = undefined;
  }
  if (response.recordId) locked.recordId = response.recordId;
  if (response.articleId) locked.articleId = response.articleId;
  if (response.priority) locked.priority = response.priority;
  locked.waitingForReference = Boolean(response.needsRecord);
  locked.lastActivity = now;
  locked.previewDigest = undefined;
  locked.previewExpires = undefined;
  locked.resolution = '';
  if (response.action) {
    locked.repairStarted = true;
    if (response.state !== 'verified') locked.failedRepair = true;
  }
  if (response.state === 'verified' && response.action) {
    locked.resolution = 'verified';
    locked.eligibleAt = undefined;
    locked.reason = undefined;
  } else if (response.reason || locked.attempts >= 2 || locked.turns.length >= 23) {
    locked.eligibleAt ||= now;
    locked.firstEligibleAt ||= now;
    locked.reason = response.reason || 'Two checks without a confirmed result';
    if (response.state === 'question') {
      response.state = 'unresolved';
      response.answer = 'I couldn’t verify the result. You can review a ticket now.';
      locked.waitingForReference = false;
    }
  }
  locked.turns.push({
    requestId: key,
    message: text,
    at: now,
    answer: redact(response.answer),
    translation: response.translation,
    state: response.state,
    action: response.action,
    tool: response.tool,
    articleId: response.articleId,
    source: response.source,
    reason: response.reason,
  });
  locked.busy = undefined;
  locked.busyAt = undefined;
  locked.$where = { busy: claim, submittedAt: null };
  await locked.save();
  return view(req, locked);
}

async function feedback(req) {
  keys(req.body, ['value', 'turn']);
  const { value, turn } = req.body;
  const where = issueWhere(req);
  const row = await SupportIssue.findOne(where);
  if (!row || !row.turns.length) throw unavailable();
  if (turn !== row.turns.length || row.busy) throw busy();
  const set = { lastActivity: new Date() };
  if (['helpful', 'unhelpful'].includes(value)) set.satisfaction = value === 'helpful';
  else if (!row.submittedAt && ['fixed', 'unresolved'].includes(value)) {
    const last = row.turns.at(-1);
    if (row.kind === 'tickets' || (last.state === 'question' && !row.waitingForReference))
      throw failure(409, 'Tell us what failed first.');
    if (value === 'fixed') {
      if (
        row.priority === 'urgent' ||
        (!row.resolution && (last.state !== 'checked' || (!last.tool && !last.articleId)))
      )
        throw failure(409, 'No support step to confirm.');
      Object.assign(set, {
        resolution: row.resolution || 'confirmed',
        eligibleAt: null,
        reason: null,
        previewDigest: null,
      });
    } else {
      Object.assign(set, {
        resolution: '',
        eligibleAt: row.eligibleAt || new Date(),
        firstEligibleAt: row.firstEligibleAt || new Date(),
        reason: 'Member reports the issue persists',
      });
      if (row.repairStarted) set.failedRepair = true;
    }
  } else throw failure(400, 'Choose a valid response.');
  const changed = await SupportIssue.findOneAndUpdate(
    { ...where, __v: row.__v, busy: null },
    { $set: set, $inc: { __v: 1 } },
    { new: true },
  );
  if (!changed) throw busy();
  return view(req, changed);
}

function history(row) {
  return row.turns.map((t) => ({
    action: t.action || t.tool || (t.articleId ? 'Help article' : 'Assessment'),
    outcome: t.reason || t.state,
    at: t.at,
  }));
}
function proof(req, token) {
  return digest([req.sessionId, token].join('|'));
}
async function preview(req) {
  keys(req.body || {}, []);
  const token = randomBytes(32).toString('hex');
  const row = await SupportIssue.findOneAndUpdate(
    { ...issueWhere(req), busy: null, eligibleAt: { $ne: null }, submittedAt: null, resolution: '' },
    { $set: { previewDigest: proof(req, token), previewExpires: new Date(Date.now() + 3600000) } },
    { new: true },
  );
  if (!row) {
    const ticket = await ticketFor(req, req.params.id);
    if (ticket) return { ticketId: String(ticket._id) };
    throw failure(409, 'This issue isn’t eligible for a ticket. Resume the conversation first.');
  }
  const problem = row.turns.find((t) => !/^what went wrong/i.test(t.answer))?.message || row.turns[0].message;
  return {
    issueId: String(row._id),
    previewToken: token,
    priority: row.priority,
    subject: problem.replace(/\s+/g, ' ').slice(0, 100),
    description: problem,
    impact: '',
    expected: '',
    actual: row.reason,
    steps: history(row)
      .map((item) => item.action + ' — ' + item.outcome)
      .join('\n')
      .slice(0, 1000),
    errorRef: redact([row.code, row.correlation].filter(Boolean).join(' · ')),
  };
}
// Called only from the authenticated ticket service inside its existing Mongo transaction.
// The model and chat routes have no submission primitive. A preview consumes no quota.
async function authorizeSubmission(req, session) {
  const { issueId, previewToken } = req.body;
  if (
    !enabled() ||
    !session?.inTransaction() ||
    !req.sessionId ||
    typeof previewToken !== 'string' ||
    !/^[a-f0-9]{64}$/.test(previewToken)
  )
    throw failure(403, 'Review your issue before submitting.');
  const row = await SupportIssue.findOneAndUpdate(
    {
      ...issueWhere(req, issueId),
      busy: null,
      submittedAt: null,
      resolution: '',
      eligibleAt: { $ne: null },
      previewDigest: proof(req, previewToken),
      previewExpires: { $gt: new Date() },
    },
    { $set: { submittedAt: new Date() }, $unset: { previewDigest: 1, previewExpires: 1 }, $inc: { __v: 1 } },
    { new: true, session },
  );
  if (!row) throw failure(409, 'This preview is no longer active. Review the issue again.');
  return { issueId: row._id, priority: row.priority, history: history(row) };
}
function memberRouter() {
  const router = express.Router();
  router.get(
    '/issues',
    respond(async (req) => {
      keys(req.query, ['module']);
      const rows = await SupportIssue.find(scope(req))
        .sort({ lastActivity: -1 })
        .limit(20)
        .select('turns.message lastActivity module priority submittedAt resolution busy busyAt')
        .lean();
      return {
        issues: rows
          .filter((r) => r.turns.length)
          .map((r) => ({
            id: String(r._id),
            title: r.turns[0].message.slice(0, 100),
            module: r.module,
            at: r.lastActivity,
            submitted: !!r.submittedAt,
            resolution: r.resolution,
          })),
        aiEnabled: require('./supportAssistant').configured(process.env),
        topics: require('./supportKnowledge').topics(req),
        shortcuts: shortcuts(req, modules.has(req.query.module) ? req.query.module : 'overview'),
      };
    }),
  );
  router.get(
    '/issues/:id',
    respond(async (req) => view(req, await SupportIssue.findOne(issueWhere(req)))),
  );
  router.post('/issues', respond(message));
  router.post('/issues/:id/message', respond(message));
  router.post('/issues/:id/feedback', respond(feedback));
  router.post('/issues/:id/preview', respond(preview));
  router.post(
    '/articles',
    respond(async (req) => {
      keys(req.body, ['query', 'module', 'code']);
      const { query = '', module, code } = req.body;
      if (typeof query !== 'string' || query.length > 200)
        throw failure(400, 'Shorten your search to 200 characters.');
      const entries = await require('./supportKnowledge').search(req, {
        query: redact(query),
        code: contextOf({ code }).code,
        module: modules.has(module) ? module : undefined,
        limit: 20,
      });
      return { articles: entries.map(articleFields) };
    }),
  );
  return router;
}
function operatorRouter() {
  const router = express.Router();
  router.get('/metrics', respond(require('./supportMetrics').metrics));
  router.use(require('./supportArticles').operatorRouter());
  return router;
}
module.exports = { authorizeSubmission, memberRouter, operatorRouter };
