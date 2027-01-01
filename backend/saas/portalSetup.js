'use strict';

const { randomBytes } = require('node:crypto');
const { Resolver } = require('node:dns/promises');
const { Workspace } = require('./models');
const ownerScope = require('./ownerScope');
const { failure, validId } = require('./access');
const { createPortalPolicy, verifiedOrigin } = require('./portalHosts');

const nameFor = host => '_studio-x-os.' + host;
const fields = '_id portalChallenge';
const validity = 48 * 60 * 60 * 1000;
const retry = 30 * 1000;
const options = { returnDocument: 'after', runValidators: true, timestamps: false };
const stale = () => failure(409, 'The domain check changed or expired. Refresh the domain settings.');

function hostname(input, id) {
  const host = typeof input === 'string' ? input.trim().toLowerCase() : '';
  try {
    if (!host || host.length > 240 || !/^[a-z0-9.-]+$/.test(host)) throw new Error();
    // Validate a candidate against the same host rules as the operator configuration.
    // This temporary policy is never installed or used for CORS or link generation.
    createPortalPolicy({ ...process.env, SAAS_ENABLED: 'true',
      SAAS_VERIFIED_CLIENT_PORTALS: JSON.stringify([[String(id), 'https://' + host]]) });
  } catch { throw failure(400, 'Enter a dedicated hostname such as clients.yourstudio.com, without a path or protocol.'); }
  return host;
}

function view(row, scope) {
  if (!row) throw stale();
  const c = row.portalChallenge;
  const active = verifiedOrigin() || null;
  if (!c || String(c.accountId) !== String(scope.ownerAccountId) || c.expiresAt <= new Date())
    return { active, challenge: null };
  return { active, challenge: { host: c.host, name: nameFor(c.host), value: c.value, expiresAt: c.expiresAt,
    verifiedAt: c.verifiedAt || null } };
}

function match(scope, body) {
  if (typeof body?.value !== 'string' || !/^studio-x-os=[a-f0-9]{48}$/.test(body.value)) throw stale();
  return { ...scope, 'portalChallenge.accountId': scope.ownerAccountId, 'portalChallenge.value': body.value,
    'portalChallenge.expiresAt': { $gt: new Date() } };
}

async function start(scope, body) {
  const host = hostname(body?.host, scope._id);
  if (verifiedOrigin() === 'https://' + host) throw failure(409, 'This domain is already active.');
  const now = Date.now();
  // Preserve the last lookup time so replacing a challenge cannot bypass the lookup limit.
  const row = await Workspace.findOneAndUpdate({ ...scope, $or: [
    { portalChallenge: { $exists: false } }, { 'portalChallenge.expiresAt': { $lte: new Date() } },
    { 'portalChallenge.accountId': { $ne: scope.ownerAccountId } },
  ] }, { $set: { portalChallenge: {
    accountId: scope.ownerAccountId, host, value: 'studio-x-os=' + randomBytes(24).toString('hex'),
    expiresAt: new Date(now + validity),
  } } }, options).select(fields).lean();
  if (!row) throw failure(409, 'A domain check already exists. Refresh to review or cancel it.');
  return view(row, scope);
}

async function verify(scope, body) {
  const clause = match(scope, body);
  const now = new Date();
  const row = await Workspace.findOneAndUpdate({ ...clause,
    $or: [{ portalLastLookup: { $exists: false } }, { portalLastLookup: { $lte: new Date(now - retry) } }] },
  { $set: { portalLastLookup: now }, $unset: { 'portalChallenge.verifiedAt': 1 } }, options).select(fields).lean();
  if (!row) {
    if (!await Workspace.exists(clause)) throw stale();
    throw failure(429, 'Wait 30 seconds between DNS checks.');
  }
  const { host, value } = row.portalChallenge;
  let answers;
  try {
    // Only the fixed TXT name is queried. No requests to owner-selected web servers.
    answers = await new Resolver({ timeout: 2000, tries: 2 }).resolveTxt(nameFor(host) + '.');
  } catch (error) {
    if (!['ENOTFOUND', 'ENODATA'].includes(error.code))
      throw failure(503, 'DNS is temporarily unavailable. Retry in a minute.');
    answers = [];
  }
  if (!answers.some(parts => parts.join('') === value))
    throw failure(422, 'Matching TXT record not found. Check the name and value, then allow time for DNS updates.');
  const confirmed = await Workspace.findOneAndUpdate({ ...match(scope, body), portalLastLookup: now },
    { $set: { 'portalChallenge.verifiedAt': new Date() } }, options).select(fields).lean();
  return view(confirmed, scope);
}

function router(guarded) {
  const api = require('express').Router({ mergeParams: true });
  api.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
  api.get('/', guarded(async (req, res) => {
    const scope = ownerScope(req);
    res.json(view(await Workspace.findOne(scope).select(fields).lean(), scope));
  }));
  api.post('/', guarded(async (req, res) => res.json(await start(ownerScope(req), req.body))));
  api.post('/verify', guarded(async (req, res) => res.json(await verify(ownerScope(req), req.body))));
  api.delete('/', guarded(async (req, res) => {
    const scope = ownerScope(req);
    const row = await Workspace.findOneAndUpdate(match(scope, req.body), { $unset: { portalChallenge: 1 } },
      options).select(fields).lean();
    res.json(view(row, scope));
  }));
  return api;
}
// A platform operator still checks hosting and DNS independently before activation.
async function pending({ after }) {
  if (after !== undefined && !validId(after)) throw failure(400, 'Invalid domain cursor.');
  const rows = await Workspace.find({
    state: 'active', 'portalChallenge.verifiedAt': { $type: 'date' },
    'portalChallenge.expiresAt': { $gt: new Date() },
    $expr: { $eq: ['$ownerAccountId', '$portalChallenge.accountId'] },
    ...(after ? { _id: { $gt: after } } : {}),
  }).select(fields).sort({ _id: 1 }).limit(21).lean();
  return { entries: rows.slice(0, 20).map(({ _id, portalChallenge: c }) => ({
    id: String(_id), host: c.host, name: nameFor(c.host), value: c.value,
    verifiedAt: c.verifiedAt, expiresAt: c.expiresAt,
  })), next: rows.length > 20 ? String(rows[19]._id) : null };
}
module.exports = { router, pending };
