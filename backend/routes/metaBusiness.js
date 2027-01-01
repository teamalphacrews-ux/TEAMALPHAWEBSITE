'use strict';

const express = require('express');
const { timingSafeEqual, createHmac } = require('node:crypto');
const { currentWorkspace, runInWorkspace } = require('../saas/tenantContext');
const { connectionMode } = require('../saas/metaRegistry');
const { readToken, resolveSession, canDisconnectExpiredWhatsApp } = require('../saas/access');
const { accessStatus } = require('../saas/plans');
const { hasModule } = require('../utils/moduleAccess');
const { requiresTestPins, createMetaTestGuard } = require('../services/metaTestGuard');
const { createOnboarding, connectionRevision, allowed, conflict, sender, subscriberBinding, webhookReady, id, exact, digest, fail } =
  require('../services/metaOnboarding');

const errors = {
  META_ACCESS: [403, 'This action requires studio access.'],
  META_INPUT: [400, 'Check the WhatsApp setup details and try again.'],
  META_CONFLICT: [409, 'The connection changed or the assets are already assigned. Refresh the connection.'],
  META_PROVIDER_PORTFOLIO: [409, 'Choose your own studio’s business portfolio. The app owner cannot connect through subscriber signup.'],
  META_OWNERSHIP: [409, 'Meta could not confirm these assets belong to the selected business.'],
  META_INELIGIBLE: [409, 'This number is ineligible. Keep its current registration.'],
  META_RESTRICTED: [409, 'Review the business account in WhatsApp Manager.'],
  META_REVOKED: [403, 'Meta access expired or was revoked. The owner must reconnect.'],
  META_CONFIGURATION: [503, 'WhatsApp signup is unavailable for this studio.'],
  META_THROTTLED: [429, 'Meta temporarily limited this request. Check connection status before retrying.'],
  META_UNAVAILABLE: [502, 'Meta could not confirm the request. Refresh the connection before trying again.'],
  META_MEDIA_BLOCKED: [422, 'This file did not pass the attachment safety check.'],
  META_MEDIA_UNAVAILABLE: [503, 'File scanning is unavailable. The attachment was withheld.'],
  META_INBOX_INPUT: [400, 'Check the conversation and message.'],
  META_INBOX_SCOPE: [403, 'A verified studio sender is required.'],
  META_INBOX_MISSING: [404, 'Conversation unavailable.'],
  META_INBOX_CONFLICT: [409, 'Refresh the conversation before replying.'],
  META_INBOX_POLICY: [409, 'Check the client’s opt-out, identity and reply window.'],
};
function reject(res, error) {
  // Database errors can contain indexed values. Provider errors can include
  // credentials, exchange codes or query strings. Return fixed messages only.
  const key = error?.code === 11000 ? 'META_CONFLICT' : error?.code;
  const [status, message] = Object.hasOwn(errors, key) ? errors[key] :
    [503, 'Studio WhatsApp is unavailable. Refresh its status before trying again.'];
  return res.status(status).json({ message });
}
function identify(session, user, token, sessionId) {
  const workspace = currentWorkspace(), membership = session?.membership;
  const studioId = workspace?._id;
  if (!studioId || !sessionId || !token || !membership || !user ||
      String(session.workspace?._id) !== studioId || String(membership.workspaceId) !== studioId ||
      session.workspace.state !== 'active' || session.workspace.setupStep != null ||
      (session.workspace.resetRevision ?? 0) !== (workspace.resetRevision ?? 0) ||
      session.account?.state !== 'active' || String(session.account._id) !== String(membership.accountId) ||
      membership.state !== 'active' || !['owner', 'admin'].includes(membership.role) ||
      String(membership.localUserId) !== user.id || !hasModule(user, 'whatsapp')) fail('META_ACCESS');
  const owner = membership.role === 'owner' && user.studioOwner === true &&
    String(session.workspace.ownerAccountId) === String(session.account._id);
  if (membership.role === 'owner' && !owner) fail('META_ACCESS');
  const plan = accessStatus(session.workspace);
  const canReadInbox = ['trialing', 'active'].includes(plan);
  const write = !session.account.frozen && canReadInbox;
  return {
    id: user.id, studioId, owner, name: session.account.firstName, studioName: workspace.name,
    write, canReadInbox, canDisconnect: owner && (write || (plan === 'read_only' && canDisconnectExpiredWhatsApp(session))),
    sessionHash: digest(JSON.stringify([studioId, String(session.account._id), user.id, sessionId, token])),
  };
}

async function revalidate(req, actor, disconnect, {
  models, env = process.env, User = require('../models/User'),
  verifySession = require('../services/studioSecurity').createSessionVerifier(),
} = {}) {
  const token = readToken(req);
  let session, user, verified;
  try {
    session = await resolveSession(token, { models, env });
    user = await User.findById(actor.id).select('role studioOwner moduleAccess accountDisabled +sessionVersion');
    if (!session || !user || user.role !== 'admin' || user.accountDisabled) fail('META_ACCESS');
    verified = await verifySession({
      token, decoded: session.decoded, user, userAgent: req.headers['user-agent'], touch: false,
    });
  } catch (error) {
    if (error?.status === 401 || error?.status === 403) fail('META_ACCESS');
    throw error;
  }
  if (!verified?._id) fail('META_ACCESS');
  const current = identify(session, user, token, String(verified._id));
  const authorized = disconnect && !actor.write ? current.canDisconnect : current.write;
  if (!authorized || current.sessionHash !== actor.sessionHash || actor.owner !== current.owner) fail('META_ACCESS');
}

function managementRouter({ env, auth, registry, inbox, onboarding, gate, recheck }) {
  const router = express.Router();
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!req.saas || !allowed(env, currentWorkspace()?._id)) return res.status(404).end();
    next();
  }, auth, require('../middleware/requireAdmin'));
  const route = (handler, { disconnect = false, status = false } = {}) => async (req, res) => {
    try {
      const actor = identify(req.saas, req.user, readToken(req), req.sessionId);
      actor.recheck = () => recheck(req, actor, disconnect);
      // A lapsed owner can see connection status and remove the local grant.
      // A read-only subscription cannot read WhatsApp conversations or media.
      if (!status && !disconnect && !actor.canReadInbox && connectionMode(env) === 'subscribers') fail('META_ACCESS');
      if (req.method === 'POST' && (!(disconnect ? actor.canDisconnect : actor.write) || !req.is('application/json'))) fail('META_ACCESS');
      if (disconnect && req.originalUrl.includes('?')) fail('META_INPUT');
      if (req.path !== '/inbox' && Object.keys(req.query).length) fail('META_INPUT');
      const result = await gate.withShared(async () => {
        await registry.ready();
        return handler(actor, req);
      }, { integrations: true, rejectPaused: true });
      return res.json(result);
    } catch (error) { return reject(res, error); }
  };
  router.get('/connection', route(actor => onboarding.status(actor), { status: true }));
  router.post('/connection/disconnect', route((actor, req) => onboarding.disconnect(actor, req.body), { disconnect: true }));
  for (const action of ['begin', 'finish', 'cancel', 'rotate']) {
    router.post('/connection/' + action, route((actor, req) => onboarding[action](actor, req.body)));
  }
  router.get('/inbox', route(async (actor, req) => {
    exact(req.query, ['cursor']);
    const subscriber = connectionMode(env) === 'subscribers';
    const binding = await onboarding.active(actor.studioId);
    const revision = subscriber && connectionRevision(binding);
    const page = await inbox.list(binding, { cursor: req.query.cursor });
    // A disconnect or reassignment during the read invalidates the entire page.
    if (subscriber) {
      const fresh = await registry.get(actor.studioId);
      if (connectionMode(env) !== 'subscribers' || fresh?.state !== 'active' ||
          !subscriberBinding(fresh) || conflict(env, actor.studioId, fresh) ||
          connectionRevision(sender(fresh)) !== revision) fail('META_CONFLICT');
    }
    return { simulation: false, ...(subscriber && { connectionRevision: revision }), studio: { id: actor.studioId, name: actor.studioName },
      actor: { id: actor.id, owner: actor.owner, name: actor.name }, threads: page.threads, nextCursor: page.nextCursor };
  }));
  router.post('/threads/:id/read', route(async (actor, req) => {
    exact(req.body, []);
    return inbox.markRead(await onboarding.active(actor.studioId), req.params.id);
  }));
  router.get('/templates', route(actor => onboarding.templates(actor)));
  router.get('/threads/:id/media/:messageId', route((actor, req) =>
    onboarding.attachment(actor, req.params.id, req.params.messageId)));
  // Only authenticated admins of an allowed studio can reach the larger
  // parser. Keep signup, callbacks and the global JSON limit unchanged.
  router.post('/threads/:id/send', (req, res, next) => {
    if (!/^[a-f0-9]{64}$/.test(req.params.id)) return res.status(400).end();
    try {
      const actor = identify(req.saas, req.user, readToken(req), req.sessionId);
      if (!actor.write || !req.is('application/json')) fail('META_ACCESS');
    } catch (error) { return reject(res, error); }
    const media = onboarding.mediaEnabled();
    express.json({ limit: media ? '7mb' : '16kb', inflate: false })(req, res, error => {
      if (error) return res.status(error.status === 413 ? 413 : 400).json({ message: 'Check the file and request size.' });
      next();
    });
  }, route((actor, req) => onboarding.send(actor, req.params.id, req.body)));
  return router;
}

const revokeEvents = new Set(['ACCOUNT_OFFBOARDED', 'ACCOUNT_DELETED', 'ACCOUNT_RESTRICTION', 'DISABLED_UPDATE',
  'PARTNER_REMOVED', 'PARTNER_APP_UNINSTALLED']);
const fields = new Set(['messages', 'smb_message_echoes', 'smb_app_state_sync', 'history']);
function changes(payload, appId) {
  if (payload?.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry) ||
      payload.entry.length > 1000) fail('META_INPUT');
  const rows = [];
  let count = 0;
  for (const entry of payload.entry) {
    if (!id(entry?.id) || !Array.isArray(entry.changes)) fail('META_INPUT');
    for (const change of entry.changes) {
      if (++count > 1000 || typeof change?.field !== 'string' || !change.value ||
          typeof change.value !== 'object' || Array.isArray(change.value)) fail('META_INPUT');
      const { field, value } = change;
      if (field === 'account_update' && revokeEvents.has(value.event)) {
        const info = value.waba_info;
        if ((info?.partner_app_id && info.partner_app_id !== appId) ||
            (info?.waba_id && !id(info.waba_id))) continue;
        // Partner events can be addressed to the partner's own WABA. In
        // that case waba_info identifies the affected customer's account.
        const business = value.event.startsWith('PARTNER_') && info?.waba_id || entry.id;
        rows.push({ business, revoke: true, portfolio: info?.owner_business_id, at: entry.time });
      } else if (fields.has(field) && value.messaging_product === 'whatsapp' && id(value.metadata?.phone_number_id)) {
        rows.push({ business: entry.id, phone: value.metadata.phone_number_id, change, at: entry.time });
      }
    }
  }
  return rows.sort((a, b) => Number(!!b.revoke) - Number(!!a.revoke));
}

function webhookRouter({ env, registry, inbox, gate, workspaceFor, onboarding, transport }) {
  const router = express.Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!connectionMode(env) || !webhookReady(env)) return res.status(503).end();
    next();
  });
  router.get('/', (req, res) => {
    const { 'hub.mode': mode, 'hub.verify_token': token, 'hub.challenge': challenge } = req.query;
    if (mode !== 'subscribe' || typeof token !== 'string' || typeof challenge !== 'string' ||
        !/^\d{1,200}$/.test(challenge) ||
        !timingSafeEqual(Buffer.from(digest(token)), Buffer.from(digest(env.STUDIO_META_VERIFY_TOKEN))))
      return res.status(403).end();
    res.type('text/plain').send(challenge);
  });
  async function deliver(row) {
    const subscribers = connectionMode(env) === 'subscribers';
    if (subscribers && ['history', 'smb_app_state_sync'].includes(row.change?.field)) return;
    const match = await registry.lookup(row.business, row.phone, { includeOptOuts: !row.revoke });
    if (!match || typeof match._id !== 'string' || !/^[a-f0-9]{24}$/.test(match._id) ||
        match.businessAccountId !== row.business || (row.phone && match.phoneNumberId !== row.phone) ||
        (row.portfolio && row.portfolio !== match.portfolioId)) return;
    if (Number.isSafeInteger(row.at) && row.at * 1000 + 999 < match.connectedAt) return;
    if (subscribers && match.portfolioId === env.STUDIO_META_PROVIDER_PORTFOLIO_ID) return;
    if (!row.revoke && (!allowed(env, match._id) || conflict(env, match._id, match))) return;
    const workspace = await workspaceFor(match._id);
    if (!workspace || String(workspace._id) !== match._id || !['active', 'suspended'].includes(workspace.state) ||
        String(workspace.ownerAccountId) !== match.ownerId || (workspace.resetRevision ?? 0) !== match.resetRevision) return;
    // A signed revocation can only close this exact platform reservation.
    // Pausing tenant writes or removing an allowlist entry must not suppress
    // it. No tenant data is read or written outside the archive gate.
    if (row.revoke) return runInWorkspace(workspace, () => registry.attention(match._id, match.generation));
    await runInWorkspace(workspace, () => gate.withShared(async () => {
      const current = await registry.get(match._id);
      if (!current || current.generation !== match.generation || current.businessAccountId !== row.business ||
          current.phoneNumberId !== row.phone || current.portfolioId !== match.portfolioId ||
          (subscribers && !subscriberBinding(current))) return;
      const binding = sender(current);
      let change = row.change;
      if (!subscribers && requiresTestPins(env, transport)) {
        change = createMetaTestGuard(env, match._id).intake(binding, change);
        if (!change) return;
      }
      const writable = workspace.setupStep == null && ['active', 'trialing'].includes(accessStatus(workspace));
      if (!writable || !await onboarding.validateIntake(current)) {
        // Isolated test sessions own distinct single-recipient filtering and
        // are never reused. A blocked test session cannot persist any event.
        if (current.mode !== 'test') await inbox.recordStops(binding, change);
        return;
      }
      // History can arrive while activation is still awaiting Graph. Accept
      // only the exact reserved assets and the server-recorded consent.
      binding.history = !subscribers && binding.history && env.STUDIO_META_HISTORY_ENABLED === 'true' &&
        !requiresTestPins(env, transport);
      await inbox.receive(binding, change, session => registry.fenceIntake(binding, session));
    }, { integrations: true, rejectPaused: true }));
  }
  router.post('/', express.raw({ type: 'application/json', limit: '3mb', inflate: false }), async (req, res) => {
    if (!req.is('application/json') || !Buffer.isBuffer(req.body)) return res.status(415).end();
    const signature = req.get('x-hub-signature-256');
    const mac = createHmac('sha256', env.STUDIO_META_APP_SECRET).update(req.body).digest();
    if (!/^sha256=[a-fA-F0-9]{64}$/.test(signature || '') ||
        !timingSafeEqual(mac, Buffer.from(signature.slice(7), 'hex'))) return res.status(401).end();
    let batch;
    try { batch = changes(JSON.parse(req.body.toString('utf8')), env.STUDIO_META_APP_ID); }
    catch { return res.status(400).end(); }
    try { await registry.ready(); } catch { return res.status(503).end(); }
    let retry = false;
    // changes() orders revocations first. If one fails, withhold that
    // account's content until Meta retries. Other accounts remain independent.
    const pendingRevocations = new Set();
    for (const row of batch) {
      if (!row.revoke && pendingRevocations.has(row.business)) continue;
      try { await deliver(row); } catch {
        retry = true;
        if (row.revoke) pendingRevocations.add(row.business);
      }
    }
    return res.status(retry ? 503 : 200).end();
  });
  router.use((error, _req, res, _next) => res.status([413, 415].includes(error.status) ? error.status : 400).end());
  return router;
}

function createMetaBusiness({ env = process.env, registry = require('../saas/metaRegistry').createMetaRegistry({ env }),
  inbox = require('../services/metaInbox').createMetaInbox(), gate = require('../services/studioArchiveGate'),
  auth = require('../middleware/auth'), recheck = revalidate, clock = Date.now, transport, scanMedia,
  workspaceFor = id => require('../saas/models').Workspace.findById(id)
    .select('name databaseName state resetRevision ownerAccountId setupStep subscriptionStatus trialEndsAt bonusUntil').lean() } = {}) {
  const onboarding = createOnboarding({ registry, inbox, env, clock, transport, scanMedia });
  return {
    management: managementRouter({ env, auth, registry, inbox, onboarding, gate, recheck }),
    webhook: webhookRouter({ env, registry, inbox, gate, workspaceFor, onboarding, transport }),
  };
}

function isMessageSend(req) {
  return req.method === 'POST' && /^\/api\/studio-connect\/threads\/[a-f0-9]{64}\/send\/?$/i.test(req.path);
}
module.exports = { createMetaBusiness, isMessageSend, revalidate };
