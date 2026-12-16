const mongoose = require('mongoose');
const express = require('express');
const { Account, Workspace, Membership } = require('./models');
const { currentWorkspace } = require('./tenantContext');
const { failure, validId } = require('./access');
const { lockWorkspaceOwnership } = require('./service');

const { Schema, connection } = mongoose;
const DAY = 86_400_000, RETENTION = 90 * DAY, PAGE_SIZE = 10;
const ticket = new Schema({
  accountId: { type: Schema.Types.ObjectId, required: true },
  workspaceId: { type: Schema.Types.ObjectId, required: true },
  requestId: { type: String, required: true },
  subject: { type: String, required: true, maxlength: 100 },
  description: { type: String, required: true, maxlength: 4000 },
  status: { type: String, enum: ['open', 'resolved'], default: 'open' },
  reply: { type: String, maxlength: 4000 },
  resolvedAt: Date, resolvedBy: String, purgeAt: Date,
}, { timestamps: true });
ticket.index({ accountId: 1, workspaceId: 1, requestId: 1 }, { unique: true });
ticket.index({ accountId: 1, createdAt: -1 });
ticket.index({ workspaceId: 1 });
ticket.index({ status: 1, createdAt: -1, _id: -1 });
ticket.index({ createdAt: -1, _id: -1 });
ticket.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
const bulletin = new Schema({
  requestId: { type: String, required: true, unique: true },
  kind: { type: String, required: true, enum: ['announcement', 'offer'] },
  title: { type: String, required: true, maxlength: 100 },
  message: { type: String, required: true, maxlength: 2000 },
  author: { type: String, required: true },
  expiresAt: Date, withdrawnAt: Date, withdrawnBy: String, purgeAt: Date,
}, { timestamps: true });
bulletin.index({ createdAt: -1, _id: -1 });
bulletin.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

// Registry collections. Tickets carry references, never copies of profiles or studio data.
const PlatformTicket = connection.models.SaaSPlatformTicket || connection.model('SaaSPlatformTicket', ticket);
const PlatformBulletin = connection.models.SaaSPlatformBulletin || connection.model('SaaSPlatformBulletin', bulletin);

async function purgeAccount(accountId, session, owned = []) {
  if (!session?.inTransaction() || !validId(String(accountId))) throw failure(409, 'Review the account again.');
  await PlatformTicket.deleteMany({ $or: [{ accountId }, { workspaceId: { $in: owned } }] }, { session });
}

function checkKeys(body, keys) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !keys.includes(key)))
    throw failure(400, 'Check the fields and try again.');
}
function plain(value, field, max, singleLine = false) {
  if (typeof value !== 'string' || !value.trim() || value.length > max ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value) ||
      (singleLine && /[\t\r\n]/.test(value))) {
    throw failure(400, 'Enter ' + field + ' using up to ' + max + ' characters.');
  }
  return value.trim();
}
function key(value) {
  if (typeof value !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value))
    throw failure(400, 'Reopen the form and try again.');
  return value.toLowerCase();
}
function pageOf(query) {
  if (query.page === undefined) return 1;
  if (typeof query.page !== 'string' || !/^[1-9]\d{0,6}$/.test(query.page))
    throw failure(400, 'Choose a valid page.');
  return Number(query.page);
}
function ticketView(row) {
  const { subject, description, status, reply, createdAt, updatedAt, resolvedAt } = row;
  return { id: String(row._id), subject, description, status, reply: reply || null, createdAt, updatedAt, resolvedAt: resolvedAt || null };
}
function bulletinView(row, operator) {
  const { kind, title, message, expiresAt, createdAt, withdrawnAt } = row;
  return { id: String(row._id), kind, title, message, expiresAt: expiresAt || null, createdAt,
    ...(operator && { withdrawnAt: withdrawnAt || null }) };
}
async function list(Model, query, where) {
  const page = pageOf(query);
  const [total, rows] = await Promise.all([
    Model.countDocuments(where).maxTimeMS(5000),
    Model.find(where).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).lean().maxTimeMS(5000),
  ]);
  return { page, pageSize: PAGE_SIZE, total, rows };
}
async function listBulletins(query, operator) {
  checkKeys(query, ['page']);
  const visible = { withdrawnAt: null, $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] };
  const { rows, ...paging } = await list(PlatformBulletin, query, operator ? {} : visible);
  return { ...paging, bulletins: rows.map(row => bulletinView(row, operator)) };
}

async function operatorTickets(rows) {
  if (!rows.length) return [];
  const [users, studios] = await Promise.all([
    Account.find({ _id: { $in: rows.map(row => row.accountId) } }).select('firstName lastName email').lean(),
    Workspace.find({ _id: { $in: rows.map(row => row.workspaceId) } }).select('name').lean(),
  ]);
  return rows.map(row => {
    const user = users.find(item => item._id.equals(row.accountId));
    const studio = studios.find(item => item._id.equals(row.workspaceId));
    return { ...ticketView(row), name: [user?.firstName, user?.lastName].filter(Boolean).join(' '),
      email: user?.email || '', studio: studio?.name || '' };
  });
}
async function listTickets(query, scope) {
  checkKeys(query, ['page', 'status']);
  const status = query.status ?? 'all';
  if (!['open', 'resolved', 'all'].includes(status)) throw failure(400, 'Choose a ticket status.');
  const { rows, ...paging } = await list(PlatformTicket, query, { ...scope, ...(status !== 'all' && { status }) });
  return { ...paging, tickets: scope ? rows.map(ticketView) : await operatorTickets(rows) };
}

const conflict = () => failure(409, 'This request was already submitted with different details.');
async function reportIssue({ body, saas, user }, scope) {
  checkKeys(body, ['requestId', 'subject', 'description']);
  const requestId = key(body.requestId), subject = plain(body.subject, 'a subject', 100, true);
  const description = plain(body.description, 'a description', 4000);
  const { accountId, workspaceId } = scope;
  return connection.transaction(async session => {
    // Serialize retries, the rate limit and account closure across all API replicas.
    await lockWorkspaceOwnership(accountId, session);
    if (!await Membership.exists({ _id: saas.membership._id, accountId, workspaceId,
      localUserId: user.id, state: 'active' }).session(session)) throw failure(401, 'Sign in to your studio again.');
    const previous = await PlatformTicket.findOne({ ...scope, requestId }).session(session);
    if (previous) {
      if (previous.subject !== subject || previous.description !== description) throw conflict();
      return { ticket: ticketView(previous) };
    }
    const recent = await PlatformTicket.countDocuments({ accountId, createdAt: { $gt: new Date(Date.now() - DAY) } }).session(session);
    if (recent >= 5) throw failure(429, 'You can submit five reports in 24 hours. Please try again later.');
    const [row] = await PlatformTicket.create([{ ...scope, requestId, subject, description }], { session });
    return { ticket: ticketView(row) };
  });
}

async function resolve({ params, body, operator }) {
  checkKeys(body, ['reply']);
  if (!validId(params.id)) throw failure(400, 'Choose a ticket.');
  const reply = plain(body.reply, 'a reply', 4000);
  const row = await PlatformTicket.findOneAndUpdate({ _id: params.id, status: 'open' }, {
    $set: { status: 'resolved', reply, resolvedAt: new Date(), resolvedBy: operator.actorId, purgeAt: new Date(Date.now() + RETENTION) },
  }, { new: true }) || await PlatformTicket.findById(params.id);
  if (!row) throw failure(404, 'Ticket unavailable.');
  if (row.reply !== reply) throw failure(409, 'This ticket already has a reply. Refresh your list.');
  return { ticket: (await operatorTickets([row]))[0] };
}

async function publish({ body, operator }) {
  checkKeys(body, ['requestId', 'kind', 'title', 'message', 'expiresAt']);
  const requestId = key(body.requestId), title = plain(body.title, 'a title', 100, true);
  const message = plain(body.message, 'a message', 2000), kind = body.kind;
  if (!['offer', 'announcement'].includes(kind)) throw failure(400, 'Choose an offer or announcement.');
  const expiresAt = body.expiresAt == null ? null : new Date(typeof body.expiresAt === 'string' ? body.expiresAt : NaN);
  if (expiresAt && (!Number.isFinite(+expiresAt) || expiresAt.toISOString() !== body.expiresAt))
    throw failure(400, 'Choose a valid expiry date.');
  const existing = async () => PlatformBulletin.findOne({ requestId });
  let row = await existing();
  if (!row) {
    if (expiresAt && +expiresAt <= Date.now()) throw failure(400, 'Choose a future expiry date.');
    try {
      row = await PlatformBulletin.create({ requestId, kind, title, message, author: operator.actorId, expiresAt,
        ...(expiresAt && { purgeAt: new Date(+expiresAt + RETENTION) }) });
    } catch (error) {
      if (error.code !== 11000) throw error;
      row = await existing();
    }
  }
  if (!row || row.title !== title || row.message !== message || row.kind !== kind || +row.expiresAt !== +expiresAt)
    throw conflict();
  return { bulletin: bulletinView(row, true) };
}

async function withdraw({ params, operator, body }) {
  checkKeys(body ?? {}, []);
  if (!validId(params.id)) throw failure(400, 'Choose an announcement or offer.');
  const row = await PlatformBulletin.findOneAndUpdate({ _id: params.id, withdrawnAt: null }, {
    $set: { withdrawnAt: new Date(), withdrawnBy: operator.actorId, purgeAt: new Date(Date.now() + RETENTION) },
  }, { new: true }) || await PlatformBulletin.findById(params.id);
  if (!row) throw failure(404, 'Announcement or offer unavailable.');
  return { bulletin: bulletinView(row, true) };
}

const respond = fn => async (req, res) => {
  try { res.json(await fn(req)); }
  catch (error) {
    res.status(error.status || 503).json({ msg: error.status ? error.message : 'Support is temporarily unavailable. Try again.' });
  }
};
function privateRouter() {
  const router = express.Router();
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  return router;
}
function createMemberRouter({ auth = require('../middleware/auth') } = {}) {
  const router = privateRouter();
  router.use((req, res, next) => req.saas ? next() : res.status(401).json({ msg: 'Sign in to your studio.' }));
  router.use(auth);
  router.use((req, res, next) => {
    const { account, workspace, membership, decoded } = req.saas;
    if (!req.sessionId || req.sessionId !== decoded.sid || req.user?.role !== 'admin' ||
        req.user.id !== String(membership.localUserId) || membership.state !== 'active' ||
        String(account._id) !== String(membership.accountId) || String(workspace._id) !== String(membership.workspaceId) ||
        currentWorkspace()?._id !== String(workspace._id))
      return res.status(401).json({ msg: 'Sign in to your studio again.' });
    req.helpScope = { accountId: account._id, workspaceId: workspace._id };
    next();
  });
  router.get('/tickets', respond(req => listTickets(req.query, req.helpScope)));
  router.get('/bulletins', respond(req => listBulletins(req.query, false)));
  router.post('/tickets', respond(req => reportIssue(req, req.helpScope)));
  return router;
}
function createOperatorRouter() {
  const router = privateRouter();
  // Only mount after platform authentication. A studio admin has no operator privileges.
  router.use((req, res, next) => req.operator?.actorId ? next() : res.status(403).json({ msg: 'Platform access required.' }));
  router.get('/tickets', respond(req => listTickets(req.query)));
  router.get('/bulletins', respond(req => listBulletins(req.query, true)));
  router.post('/tickets/:id/resolve', respond(resolve));
  router.post('/bulletins', respond(publish));
  router.post('/bulletins/:id/withdraw', respond(withdraw));
  return router;
}

module.exports = { PlatformTicket, PlatformBulletin, createMemberRouter, createOperatorRouter, purgeAccount };
