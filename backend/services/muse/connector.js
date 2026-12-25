'use strict';

const { createHash, randomBytes } = require('node:crypto');
const { currentWorkspace } = require('../../saas/tenantContext');
const { resolveWorkspaceIdentity } = require('../../saas/access');
const { modes, statusTool, connectionTool, publicBase } = require('./catalog');
const { accessStatus } = require('../../saas/plans');
const { createBridge } = require('./bridge');

const minute = 60000, lifetime = 30 * 86400000, approvalTime = 15 * minute;
const digest = value => createHash('sha256').update(value).digest('hex');
const fingerprint = (tool, input) => digest(JSON.stringify([tool.name, input], (_key, value) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]])) : value));
const operationId = (grant, requestId) => digest(grant.grantId + ':' + requestId).slice(0, 32);

class ConnectorError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function check(ok, status, message) {
  if (!ok) throw new ConnectorError(status, message);
}
const invalid = 'Reconnect Muse from your studio’s Integrations page.';
const denied = 'Only the active studio owner can manage Muse.';
const uncertain = 'Outcome unconfirmed. Check the request status and your studio records before trying again.';
const currentOwner = ({ workspace, account, membership }) =>
  workspace && account && membership?.role === 'owner' && membership.state === 'active' &&
  String(workspace.ownerAccountId) === String(account._id) &&
  String(membership.workspaceId) === String(workspace._id) && String(membership.accountId) === String(account._id);

function matches(grant, session) {
  const { workspace, account, membership } = session;
  return grant && currentOwner(session) && String(grant._id) === String(workspace._id) &&
    String(grant.membershipId) === String(membership._id) && String(grant.localUserId) === String(membership.localUserId) &&
    String(grant.accountId) === String(account._id) && grant.credentialVersion === (account.credentialVersion ?? 0) &&
    grant.resetRevision === (workspace.resetRevision ?? 0) && !workspace.resetCleanupPending;
}

function effectiveStatus(row, now) {
  if (row.status === 'pending' && row.expiresAt <= now) return 'expired';
  if (row.status === 'processing' && +row.updatedAt + 5 * minute < now) return 'unknown';
  return row.status;
}
function receipt(row, requestId, now) {
  return {
    tool: row.tool, requestId, status: effectiveStatus(row, now),
    ...(row.recordId && { recordId: row.recordId }),
    ...(row.expiresAt && { expiresAt: row.expiresAt }),
  };
}

function createConnector({
  entries, env = process.env, now = Date.now, models = require('../../saas/models'),
  User = require('../../models/User'), Operation = require('../../models/MuseOperation'),
  emailReady = () => require('../studioMailer').mailerReady({ muse: true }),
  bridge = createBridge(), archiveGate = require('../studioArchiveGate'),
} = {}) {
  const Grant = models.MuseGrant;
  const base = publicBase(env);
  async function ownerVersion(session) {
    check(currentWorkspace()?._id === String(session.workspace._id), 403, denied);
    const user = await User.findById(session.membership.localUserId)
      .select('role accountDisabled studioOwner +sessionVersion').lean();
    check(user?.role === 'admin' && user.studioOwner && !user.accountDisabled, 403, denied);
    return user.sessionVersion ?? 0;
  }

  async function resolve(authorization, tool) {
    const key = /^Bearer (sxm_[A-Za-z0-9_-]{43})$/.exec(authorization || '')?.[1];
    check(key, 401, invalid);
    const stamp = new Date(now()), bucket = Math.floor(+stamp / minute);
    // Atomic per-key rate limit across processes, independent of the owner's browser.
    const grant = await Grant.findOneAndUpdate({ digest: digest(key), expiresAt: { $gt: stamp } }, [
      { $set: { lastUsedAt: stamp, minute: bucket, calls: { $cond: [
        { $eq: ['$minute', bucket] }, { $add: ['$calls', 1] }, 1,
      ] } } },
    ], { returnDocument: 'after', updatePipeline: true }).lean();
    check(grant, 401, invalid);
    check(grant.calls <= 60, 429, 'Wait a minute before making more requests.');
    check(modes.indexOf(grant.mode) >= modes.indexOf(tool.access), 403, 'This key does not allow that action.');
    const session = await resolveWorkspaceIdentity({
      workspaceId: String(grant._id), accountId: String(grant.accountId), credentialVersion: grant.credentialVersion,
      user: { id: String(grant.localUserId), role: 'admin' },
    }, { models, env });
    check(session && matches(grant, session) && !session.account.frozen, 401, invalid);
    return { grant, session };
  }

  async function active(grant, session) {
    check(grant.sessionVersion === await ownerVersion(session) &&
      await Grant.exists({ _id: grant._id, grantId: grant.grantId, expiresAt: { $gt: new Date(now()) } }), 401, invalid);
  }

  async function status(grant) {
    const rows = grant?.mode === 'send' ? await Operation.find({
      grantId: grant.grantId, tool: { $in: ['send_quote', 'send_invoice'] },
    }).sort({ createdAt: -1 }).limit(50).lean() : [];
    return {
      specUrl: base && base + '/openapi.json', emailReady: emailReady(),
      connection: grant ? {
        mode: grant.mode, last4: grant.last4, expiresAt: grant.expiresAt,
        lastUsedAt: grant.lastUsedAt, verifiedAt: grant.verifiedAt || null,
      } : null,
      requests: rows.map(row => ({
        id: row._id, tool: row.tool, status: effectiveStatus(row, now()), summary: row.summary,
        createdAt: row.createdAt, expiresAt: row.expiresAt,
      })),
    };
  }

  async function manage(req, action, id) {
    const session = req.saas;
    check(session && currentOwner(session) && req.workspaceRole === 'owner' && req.user?.studioOwner &&
      req.sessionId && req.sessionId === session.decoded.sid && req.user.id === String(session.membership.localUserId),
    403, denied);
    const version = await ownerVersion(session);
    const workspaceId = session.workspace._id;
    if (action === 'revoke') {
      await Grant.deleteOne({ _id: workspaceId });
      return status(null);
    }
    if (action === 'issue') {
      const mode = req.body.mode;
      check(modes.includes(mode), 400, 'Choose a valid access level.');
      check(base, 503, 'The public API origin is not configured.');
      check(mode !== 'send' || emailReady(), 409, 'Set up studio document email first.');
      const key = 'sxm_' + randomBytes(32).toString('base64url');
      const grant = {
        accountId: session.account._id, membershipId: session.membership._id, localUserId: req.user.id,
        grantId: randomBytes(16).toString('hex'), digest: digest(key), mode, last4: key.slice(-4),
        resetRevision: session.workspace.resetRevision ?? 0, credentialVersion: session.account.credentialVersion ?? 0,
        sessionVersion: version, issuedAt: new Date(now()), expiresAt: new Date(now() + lifetime),
        lastUsedAt: null, verifiedAt: null, calls: 0, minute: -1,
      };
      await archiveGate.withShared(() => Grant.findOneAndUpdate({ _id: workspaceId }, { $set: grant },
        { upsert: true, runValidators: true }), { integrations: true, rejectPaused: true });
      return { ...await status(grant), key };
    }
    const grant = await Grant.findOne({ _id: workspaceId, expiresAt: { $gt: new Date(now()) } }).lean();
    const connected = matches(grant, session) && grant.sessionVersion === version;
    if (action === 'status') return status(connected ? grant : null);
    check(connected && grant.mode === 'send', 403, denied);
    const filter = { _id: id, grantId: grant.grantId, status: 'pending', expiresAt: { $gt: new Date(now()) } };
    if (action === 'reject') {
      const rejected = await Operation.findOneAndUpdate(filter, { $set: { status: 'rejected' } });
      check(rejected, 409, 'This request is no longer pending.');
      return { status: 'rejected' };
    }
    check(action === 'approve', 400, 'Invalid action.');
    const row = await Operation.findOne(filter).lean();
    const tool = entries.get(row?.tool);
    check(row && tool?.access === 'send', 409, 'This request is no longer pending.');
    const input = { id: row.summary.documentId };
    return bridge({ app: req.app, session, grant, tool, target: tool.route(input, id), approval: { revision: row.revision } },
      async dispatch => {
        await active(grant, session);
        let review;
        try { review = await tool.review(input); } catch { /* Fail closed on any change or unavailable sender. */ }
        if (!review?.revision || review.revision !== row.revision) {
          await Operation.updateOne(filter, { $set: { status: 'expired' } });
          throw new ConnectorError(409, 'The document or sender changed. Request a fresh review.');
        }
        // Exactly one owner decision may acquire this approval. Never release a claim for automatic retry.
        const claim = await Operation.findOneAndUpdate({ ...filter, expiresAt: { $gt: new Date(now()) } },
          { $set: { status: 'processing' } });
        check(claim, 409, 'This request has already been handled or expired.');
        return perform(tool, input, dispatch, row);
      });
  }

  async function perform(tool, input, dispatch, row) {
    const send = tool.access === 'send';
    let status = 'unknown', recordId;
    try {
      const response = await dispatch();
      if (response.status < 200 || response.status >= 300) {
        if (response.status < 500 && !send) status = 'failed';
        throw new ConnectorError(response.status >= 400 && response.status < 500 ? response.status : 503,
          status === 'failed' ? 'The studio declined this action. Check the record and permissions.' : uncertain);
      }
      const result = tool.project(response.data, input);
      if (send) {
        status = result?.status === 'sent' ? 'sent' : 'unknown';
        return { status };
      }
      recordId = result?.id || result?.projectId;
      status = 'completed';
      return { tool: tool.name, status, result };
    } finally {
      if (row) await Operation.updateOne({ _id: row._id, grantId: row.grantId, status: 'processing' },
        { $set: { status, ...(recordId && { recordId }) } });
    }
  }

  async function invoke(req, tool) {
    const { grant, session } = await resolve(req.headers.authorization, tool);
    const { requestId, ...input } = req.body;
    const id = requestId && operationId(grant, requestId);
    const lookup = tool.name === statusTool.name;
    const verify = tool.name === connectionTool.name;
    const target = lookup || verify ? { method: 'GET', path: '/api/integrations/muse' } : tool.route(input, id);
    return bridge({ app: req.app, session, grant, tool, target }, async dispatch => {
      await active(grant, session);
      if (verify) {
        // Only mark this exact grant after all workspace and owner checks pass.
        // A connection check never dispatches a studio route or reads client data.
        const verifiedAt = new Date(now());
        const update = await Grant.updateOne({
          _id: grant._id, grantId: grant.grantId, expiresAt: { $gt: verifiedAt },
        }, { $max: { verifiedAt } });
        check(update.matchedCount === 1, 401, invalid);
        return { tool: tool.name, status: 'completed', result: {
          access: grant.mode, expiresAt: grant.expiresAt, verifiedAt,
          emailRequestsEnabled: grant.mode === 'send' && accessStatus(session.workspace) !== 'read_only' && emailReady(),
        } };
      }
      if (tool.access === 'read' && !lookup) return perform(tool, input, dispatch);
      const ref = { _id: id, grantId: grant.grantId };
      const existing = await Operation.findOne(ref).lean();
      if (lookup) {
        check(existing, 404, 'No matching request for this key.');
        return receipt(existing, requestId, now());
      }
      const hash = fingerprint(tool, input);
      function replay(row) {
        check(row?.fingerprint === hash, 409, 'Request ID already used for another change.');
        return receipt(row, requestId, now());
      }
      if (existing) return replay(existing);
      const pending = tool.access === 'send';
      const row = { ...ref, tool: tool.name, fingerprint: hash, status: pending ? 'pending' : 'processing',
        deleteAfter: new Date(now() + lifetime + 86400000) };
      if (pending) {
        const { revision, ...summary } = await tool.review(input);
        check(revision && summary.documentId === input.id.toLowerCase(), 409, 'Review this document in Studio X OS first.');
        Object.assign(row, { summary, revision, expiresAt: new Date(Math.min(+grant.expiresAt, now() + approvalTime)) });
      }
      try { await Operation.create(row); }
      catch (error) {
        if (error.code !== 11000) throw error;
        return replay(await Operation.findOne(ref).lean());
      }
      if (pending) return receipt(row, requestId, now());
      return { ...await perform(tool, input, dispatch, row), requestId };
    });
  }
  return { manage, invoke };
}

module.exports = { createConnector, ConnectorError, effectiveStatus };
