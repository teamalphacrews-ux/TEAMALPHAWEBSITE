const { createHash } = require('node:crypto');
const { Schema, connection } = require('mongoose');
const { failure, validId } = require('./access');
const { Membership, Workspace } = require('./models');
const { plans, accessFilter } = require('./plans');
const { hasFeature } = require('./entitlements');
const { lockWorkspaceOwnership } = require('./service');
const { redact, SupportAudit } = require('./supportCore');

const statuses = ['open', 'in_progress', 'waiting', 'resolved', 'closed'];
const priorities = ['low', 'normal', 'high', 'urgent'];
const priorityPlans = plans({}).map(plan => plan.id).filter(planId => hasFeature({ planId }, 'prioritySupport'));
const inboxFields = {
  accountId: 1, workspaceId: 1, issueId: 1, status: 1, priority: 1, subject: 1, createdAt: 1,
  updatedAt: 1, publicUpdatedAt: 1, resolvedAt: 1, assignedTo: 1,
};

// Rank before pagination. The current workspace entitlement breaks ties within
// severity, even on existing tickets, without changing the reported priority.
function operatorQueue(Ticket, where, page, pageSize, legacy = false) {
  return Ticket.aggregate([
    { $match: where },
    { $project: legacy ? { ...inboxFields, description: 1, reply: 1 } : inboxFields },
    { $lookup: {
      from: Workspace.collection.name, localField: 'workspaceId', foreignField: '_id',
      pipeline: [
        { $match: { state: 'active', planId: { $in: priorityPlans }, $or: accessFilter() } },
        { $project: { _id: 1 } },
      ],
      as: 'eligibleStudio',
    } },
    { $set: {
      active: { $in: ['$status', ['open', 'in_progress', 'waiting']] },
      severity: { $indexOfArray: [priorities, { $ifNull: ['$priority', 'normal'] }] },
      prioritySupport: { $gt: [{ $size: '$eligibleStudio' }, 0] },
    } },
    { $sort: { active: -1, severity: -1, prioritySupport: -1, [legacy ? 'createdAt' : 'updatedAt']: -1, _id: -1 } },
    { $skip: (page - 1) * pageSize },
    { $limit: pageSize },
    { $unset: ['eligibleStudio', 'severity', 'active'] },
  ]).option({ maxTimeMS: 5000 });
}

const finished = status => status === 'resolved' || status === 'closed';
const detailFields = ['impact', 'expected', 'actual', 'steps', 'errorRef'];
const sub = fields => new Schema(fields, { _id: false });
const file = sub({ name: String, text: String });
const DAY = 86400000;
const RETENTION = 90 * DAY;
const MISSING = () => failure(404, 'Ticket unavailable.');
const CONFLICT = () => failure(409, 'This request already has different details. Refresh your tickets.');

// Additional fields are optional. No migration is needed for the existing
// open/resolved tickets, including tickets with a single legacy reply.
function extendTicket(schema) {
  schema.add({
    issueId: Schema.Types.ObjectId,
    priority: { type: String, enum: priorities, default: 'normal' },
    assignedTo: String,
    ...Object.fromEntries(detailFields.map(field => [field, String])),
    history: [String],
    attachments: [file],
    messages: [sub({ author: String, text: String, attachments: [file], createdAt: Date })],
    events: [sub({ action: String, status: String, createdAt: Date })],
    notes: { type: [sub({ text: String, createdAt: Date })], select: false },
    operations: { type: [sub({ key: String, hash: String })], select: false },
    publicUpdatedAt: Date,
    ticketUpdateAt: Date,
  });
  schema.index({ issueId: 1 }, { unique: true, partialFilterExpression: { issueId: { $type: 'objectId' } } });
  schema.index({ accountId: 1, workspaceId: 1, ticketUpdateAt: -1 });
  schema.index({ accountId: 1, workspaceId: 1, publicUpdatedAt: -1 });
  schema.index({ status: 1, updatedAt: -1 });
}

function scrub(value, max) {
  return typeof value === 'string' && value ? redact(value).slice(0, max) : '';
}
function publicFiles(files) {
  return (files || []).map(value => ({ type: 'text/plain', name: value.name, text: scrub(value.text, 8192) }));
}
function summary(row, operator) {
  const { status, priority = 'normal', createdAt, updatedAt } = row;
  return {
    id: String(row._id), number: 'SX-' + String(row._id).slice(-12).toUpperCase(),
    issueId: row.issueId ? String(row.issueId) : null, status, priority,
    subject: scrub(row.subject, 100), createdAt,
    updatedAt: operator ? updatedAt : row.publicUpdatedAt || updatedAt,
    resolvedAt: row.resolvedAt || null,
    ...(operator && { assigned: Boolean(row.assignedTo) }),
  };
}
function view(row, operator) {
  const messages = (row.messages || []).map(m => ({
    author: m.author, text: scrub(m.text, 4000), createdAt: m.createdAt, attachments: publicFiles(m.attachments),
  }));
  // Do not derive user-visible timestamps from staff note or assignment changes.
  return {
    ...summary(row, operator), description: scrub(row.description, 4000),
    ...Object.fromEntries(detailFields.map(field => [field, scrub(row[field], 1000)])),
    reply: scrub(row.reply, 4000) || null,
    messages, attachments: publicFiles(row.attachments),
    events: (row.events || []).map(e => ({ action: e.action, status: e.status, createdAt: e.createdAt })),
    ...(operator && {
      notes: (row.notes || []).map(note => ({ text: scrub(note.text, 4000), createdAt: note.createdAt })),
      history: (row.history || []).map(value => scrub(value, 350)),
    }),
  };
}

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function acceptOperation(row, actor, requestId, action, content) {
  // No draft, token, original filename, or note is kept in the retry ledger.
  const entry = { key: hash([actor, requestId]), hash: hash([action, content]) };
  row.operations ??= [];
  const prior = row.operations.find(op => op.key === entry.key);
  if (prior && prior.hash !== entry.hash) throw CONFLICT();
  if (prior) return false;
  if (row.operations.length >= 200) throw failure(409, 'This conversation is full. Start another issue.');
  row.operations.push(entry);
  return true;
}

async function verifyMember(req, session) {
  const { accountId, workspaceId } = req.helpScope;
  await lockWorkspaceOwnership(accountId, session);
  const membership = await Membership.exists({ _id: req.saas.membership._id, accountId, workspaceId,
    localUserId: req.user.id, state: 'active', role: req.saas.membership.role }).session(session);
  const active = membership && await require('../models/AdminSession').exists({
    _id: req.sessionId, user: req.user.id, revokedAt: null, expiresAt: { $gt: new Date() },
  }).session(session);
  if (!active) throw failure(401, 'Sign in to your studio again.');
}

async function audit(req, action, target, row, outcome = 'ok', session) {
  await SupportAudit.create([{
    actor: req.operator?.actorId || String(req.helpScope.accountId), action, target: String(target), outcome,
    ...(row && { workspaceId: row.workspaceId, accountId: row.accountId }),
  }], { session });
}

function createTicketService({ Ticket, checkKeys, plain, key, pageOf, identify, pageSize }) {
  function field(value, name, limit, singleLine = false) {
    const cleaned = scrub(plain(value, name, limit, singleLine), limit);
    if (!cleaned) throw failure(400, 'Enter ' + name + '.');
    return cleaned;
  }
  function attachments(values = []) {
    const invalid = () => failure(400, 'Attach one plain .txt file up to 8 KB without markup or binary data.');
    if (!Array.isArray(values) || values.length > 1) throw invalid();
    return values.map(value => {
      checkKeys(value, ['name', 'type', 'text']);
      if (value.type !== 'text/plain' || typeof value.name !== 'string' || !/^(?!\.)(?!.*\.\.)[^\\/:\x00-\x1f\x7f]{1,160}\.txt$/iu.test(value.name) ||
          typeof value.text !== 'string' || Buffer.byteLength(value.text, 'utf8') > 8192 ||
          /<\s*[!/?a-z]|javascript\s*:|data\s*:.*;base64|[\uFFFD\u0080-\u009F]/i.test(value.text)) throw invalid();
      // Private text stored on the scoped ticket. Never upload to a public
      // origin, interpret as markup, retain the filename or pass to the bot.
      const text = field(value.text, 'plain text', 8192);
      if (Buffer.byteLength(text, 'utf8') > 8192 || /<\s*[!/?a-z]|javascript\s*:/i.test(text)) throw invalid();
      return { name: 'details.txt', text };
    });
  }
  function submission(req) {
    const { body } = req;
    if (req.get('X-Support-Action') !== 'submit-ticket' || !req.is('application/json'))
      throw failure(403, 'Review this issue and choose Submit ticket.');
    checkKeys(body, ['issueId', 'previewToken', 'requestId', 'subject', 'description', ...detailFields, 'attachments']);
    if (!validId(body.issueId) || typeof body.previewToken !== 'string' || !/^[a-f0-9]{64}$/.test(body.previewToken))
      throw failure(400, 'Review your issue before submitting.');
    return {
      issueId: body.issueId.toLowerCase(), requestId: key(body.requestId),
      subject: field(body.subject, 'a subject', 100, true), description: field(body.description, 'a description', 4000),
      ...Object.fromEntries(detailFields.map(name => [name, body[name] === undefined || body[name] === '' ? '' : field(body[name], name, 1000)])),
      attachments: attachments(body.attachments),
    };
  }
  async function submit(req) {
    const details = submission(req), scope = req.helpScope;
    return connection.transaction(async session => {
      await verifyMember(req, session);
      const previous = await Ticket.findOne({ ...scope, requestId: details.requestId }).select('+operations').session(session);
      if (previous) {
        if (!previous.issueId || acceptOperation(previous, scope.accountId, details.requestId, 'submit', details)) throw CONFLICT();
        return { ticket: view(previous), existing: true };
      }
      // Another tab may have submitted this exact issue under another key.
      const existing = await Ticket.findOne({ ...scope, issueId: details.issueId }).session(session);
      if (existing) return { ticket: view(existing), existing: true };
      const granted = await require('./supportChat').authorizeSubmission(req, session);
      if (!granted || String(granted.issueId) !== details.issueId || !priorities.includes(granted.priority))
        throw failure(403, 'Review your issue before submitting.');
      const recent = await Ticket.countDocuments({ accountId: scope.accountId, createdAt: { $gte: new Date(Date.now() - DAY) } }).session(session);
      if (recent >= (granted.priority === 'urgent' ? 10 : 5)) throw failure(429, 'Too many reports in 24 hours. Please try again later.');
      const now = new Date();
      const row = new Ticket({
        ...scope, ...details, priority: granted.priority, publicUpdatedAt: now,
        // Only server-generated check names and outcomes. No chat transcript.
        history: (granted.history || []).slice(-20).map(item => scrub(item.action + ' — ' + item.outcome, 350)),
        events: [{ action: 'Submitted', status: 'open', createdAt: now }],
      });
      acceptOperation(row, scope.accountId, details.requestId, 'submit', details);
      await row.save({ session });
      await audit(req, 'ticket.submit', row._id, row, 'created', session);
      return { ticket: view(row) };
    });
  }

  async function latest(scope) {
    const row = await Ticket.findOne({ ...scope, ticketUpdateAt: { $ne: null } }).sort({ ticketUpdateAt: -1 }).select('ticketUpdateAt').lean();
    return row?.ticketUpdateAt || null;
  }
  async function listing(req) {
    const { query, operator, helpScope } = req;
    checkKeys(query, operator ? ['page', 'status', 'priority', 'assignment'] : ['page', 'status']);
    const page = pageOf(query), where = { ...helpScope };
    const { status = 'all', priority = 'all', assignment = 'all' } = query;
    if (![...statuses, 'all'].includes(status) || ![...priorities, 'all'].includes(priority) ||
        !['mine', 'unassigned', 'all'].includes(assignment)) throw failure(400, 'Choose valid ticket filters.');
    if (status !== 'all') where.status = status;
    if (priority === 'normal') where.$or = [{ priority: 'normal' }, { priority: null }];
    else if (priority !== 'all') where.priority = priority;
    if (operator && assignment !== 'all') where.assignedTo = assignment === 'mine' ? operator.actorId : null;
    // The inbox needs only metadata. Messages, files and private notes are
    // available through the individually authorized and audited detail route.
    const statement = operator ? operatorQueue(Ticket, where, page, pageSize)
      : Ticket.find(where).select(inboxFields).sort({ publicUpdatedAt: -1, _id: -1 })
        .skip((page - 1) * pageSize).limit(pageSize).maxTimeMS(5000).lean();
    const [rows, total, ticketUpdateAt] = await Promise.all([
      statement, Ticket.countDocuments(where).maxTimeMS(5000), operator ? null : latest(helpScope),
    ]);
    if (operator && rows.length) {
      await SupportAudit.insertMany(rows.map(row => ({
        actor: operator.actorId, action: 'ticket.list', target: String(row._id),
        workspaceId: row.workspaceId, accountId: row.accountId, outcome: 'viewed summary',
      })));
    }
    const tickets = rows.map(row => summary(row, operator));
    return { tickets: operator ? await identify(rows, tickets) : tickets, page, pageSize, total, ticketUpdateAt };
  }
  async function detail(req) {
    const { operator, helpScope, params } = req;
    if (!validId(params.id)) throw MISSING();
    const statement = Ticket.findOne({ ...helpScope, _id: params.id });
    if (operator) statement.select('+notes');
    const row = await statement.lean();
    if (operator) await audit(req, 'ticket.view', params.id, row, row ? 'viewed' : 'unavailable');
    if (!row) throw MISSING();
    const result = view(row, operator);
    return { ticket: operator ? (await identify([row], [result]))[0] : result };
  }

  function staffUpdate(body) {
    checkKeys(body, ['requestId', 'status', 'priority', 'assigned', 'note', 'reply', 'attachments']);
    const { priority, status, assigned } = body;
    if ((priority !== undefined && !priorities.includes(priority)) || (status !== undefined && !statuses.includes(status)) ||
        (assigned !== undefined && typeof assigned !== 'boolean')) throw failure(400, 'Check the ticket settings.');
    const note = body.note === undefined ? '' : field(body.note, 'a note', 4000);
    const reply = body.reply === undefined ? '' : field(body.reply, 'a reply', 4000);
    const files = attachments(body.attachments);
    if ((note && (reply || status)) || (files.length && !reply)) throw failure(400, 'Keep notes separate from replies and status changes.');
    if (!note && !reply && !status && !priority && assigned === undefined) throw failure(400, 'Choose an update.');
    return { priority, status, assigned, note, reply, files };
  }

  function applyStaff(row, editor, updates, time) {
    const { priority, status, assigned, note, reply, files } = updates;
    if (status !== row.status && finished(status) && !reply) throw failure(400, 'Add a reply explaining the outcome.');
    if (priority) row.priority = priority;
    if (assigned !== undefined) row.assignedTo = assigned ? editor : undefined;
    if (note) (row.notes ??= []).push({ text: note, createdAt: time });
    if (reply) {
      row.messages.push({ author: 'staff', text: reply, createdAt: time, attachments: files });
      row.reply = reply;
    }
    if (status && status !== row.status) {
      row.status = status;
      row.resolvedAt = finished(status) ? time : undefined;
      row.resolvedBy = finished(status) ? editor : undefined;
      row.purgeAt = finished(status) ? new Date(+time + RETENTION) : undefined;
    } else if (!reply) return null;
    row.ticketUpdateAt = time;
    return reply ? 'Support replied' : 'Status changed';
  }

  function applyMember(row, action, updates, time) {
    const reopen = action === 'reopen';
    if (reopen !== finished(row.status)) throw failure(409, reopen ? 'This ticket is already open.' : 'Reopen this ticket to add a reply.');
    row.messages.push({ author: 'member', text: updates.text, attachments: updates.files, createdAt: time });
    if (reopen) {
      row.status = 'open';
      row.resolvedAt = row.resolvedBy = row.purgeAt = undefined;
    } else if (row.status === 'waiting') row.status = 'in_progress';
    return reopen ? 'Reopened' : 'Member replied';
  }

  async function update(req, action) {
    const { body, operator, helpScope, params } = req;
    if (!validId(params.id)) throw MISSING();
    const editor = operator?.actorId || String(helpScope.accountId);
    if (!operator) checkKeys(body, ['requestId', 'text', 'attachments']);
    const updates = operator ? staffUpdate(body) : { text: field(body.text, 'a message', 4000), files: attachments(body.attachments) };
    const requestId = key(body.requestId);
    const row = await connection.transaction(async session => {
      if (!operator) await verifyMember(req, session);
      const statement = Ticket.findOne({ ...helpScope, _id: params.id }).select('+operations');
      if (operator) statement.select('+notes');
      const doc = await statement.session(session);
      if (!doc) throw MISSING();
      if (!acceptOperation(doc, editor, requestId, action, updates)) return doc;

      const time = new Date();
      if (!doc.publicUpdatedAt) doc.publicUpdatedAt = doc.updatedAt;
      if (!doc.events.length) doc.events.push({ action: 'Submitted', status: 'open', createdAt: doc.createdAt });
      // On first interaction with an older thread, preserve its original reply.
      if (doc.reply && !doc.messages.length) {
        const at = doc.resolvedAt || doc.updatedAt;
        doc.messages.push({ author: 'staff', text: scrub(doc.reply, 4000), createdAt: at });
        doc.events.push({ action: 'Support replied', status: doc.status, createdAt: at });
      }
      const label = operator ? applyStaff(doc, editor, updates, time) : applyMember(doc, action, updates, time);
      if (label) {
        doc.events.push({ action: label, status: doc.status, createdAt: time });
        doc.publicUpdatedAt = time;
      }
      await doc.save({ session });
      const changes = operator ? ['note', 'reply', 'priority', 'status', 'assigned']
        .filter(name => updates[name] || (name === 'assigned' && updates.assigned === false)).join(',') : action;
      await audit(req, 'ticket.' + action, doc._id, doc, changes, session);
      return doc;
    });
    const result = view(row, operator);
    return { ticket: operator ? (await identify([row], [result]))[0] : result };
  }
  return { submit, listing, latest, detail, update };
}
module.exports = { createTicketService, extendTicket, statuses, operatorQueue };
