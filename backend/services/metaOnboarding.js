'use strict';

const { randomBytes, createHash } = require('node:crypto');
const { GRAPH_VERSION, SIGNUP_VERSION } = require('./metaConnect');
const { createMetaGrant } = require('./metaGrant');
const { mediaScannerConfigured } = require('./metaMediaScan');
const { requiresTestPins } = require('./metaTestGuard');
const { currentWorkspace } = require('../saas/tenantContext');
const { connectionMode } = require('../saas/metaRegistry');

const digest = s => createHash('sha256').update(s).digest('hex');
// Bind the owner's confirmation to the connection that was visible to them.
// This is a precondition only. It never grants access or exposes a sender key.
const disconnectRevision = (studioId, generation) => typeof generation === 'string' &&
  /^[a-f0-9]{32}$/.test(generation) &&
  digest(JSON.stringify(['studioxos:whatsapp:disconnect:v1', studioId, generation]));
// Public inbox identifier changes on every reconnect, including the same
// number. It cannot be used as an owner's disconnect confirmation.
const connectionRevision = binding => digest(JSON.stringify(['studioxos:whatsapp:inbox:v1',
  binding.studioId, binding.generation, binding.portfolioId, binding.businessAccountId, binding.phoneNumberId]));
const id = s => typeof s === 'string' && /^\d{5,30}$/.test(s);
const secret = s => typeof s === 'string' && /^[\x21-\x7e]{16,512}$/.test(s);
const fail = code => { throw Object.assign(new Error('WhatsApp request rejected.'), { code, ambiguous: false }); };
const exact = (body, keys) => {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(k => !keys.includes(k))) fail('META_INPUT');
};
// The ID comes from tenant middleware or a verified callback binding, never
// from the signup body. Only the separate subscriber policy removes the pilot list.
function allowed(env, studioId) {
  if (typeof studioId !== 'string' || !/^[a-f0-9]{24}$/.test(studioId)) return false;
  const mode = connectionMode(env);
  if (mode === 'subscribers') return true;
  return mode === 'sandbox' && typeof env.STUDIO_META_WORKSPACES === 'string' &&
    /^([a-f0-9]{24})(,[a-f0-9]{24})*$/.test(env.STUDIO_META_WORKSPACES) &&
    env.STUDIO_META_WORKSPACES.split(',').includes(studioId);
}
const subscriberBinding = row => row.mode === 'coexistence' && row.history === false;
const webhookReady = env => secret(env.STUDIO_META_APP_SECRET) && secret(env.STUDIO_META_VERIFY_TOKEN) &&
  env.STUDIO_META_APP_SECRET !== env.STUDIO_META_VERIFY_TOKEN;

// No automatic cutover of personal, manually mapped or partially configured
// senders. Check the mapping again on dispatch, not only on signup.
function channelBlocker(env, studioId, assets = {}) {
  if (env.STUDIO_META_ROLLOUT === 'subscribers' && assets.portfolioId &&
      assets.portfolioId === env.STUDIO_META_PROVIDER_PORTFOLIO_ID) return 'server_configuration';
  const clashes = (phone, account) => (assets.phoneNumberId && phone === assets.phoneNumberId) ||
    (assets.businessAccountId && account === assets.businessAccountId);
  if (clashes(env.WHATSAPP_PHONE_NUMBER_ID, env.WHATSAPP_BUSINESS_ACCOUNT_ID)) return 'server_configuration';
  if (!env.SAAS_STUDIO_CHANNELS) return null;
  let channels;
  try { channels = JSON.parse(env.SAAS_STUDIO_CHANNELS); } catch { return 'server_configuration'; }
  if (!channels || Array.isArray(channels) || typeof channels !== 'object') return 'server_configuration';
  // Only identify a sender mapped to this studio. Never reveal another studio's setup.
  for (const [key, value] of Object.entries(channels)) {
    const sender = value?.whatsapp;
    if (sender == null) continue;
    if (!id(sender.phoneNumberId) || !id(sender.businessAccountId)) return 'server_configuration';
    if (key === studioId) return 'existing_channel';
    if (clashes(sender.phoneNumberId, sender.businessAccountId)) return 'server_configuration';
  }
  return null;
}
const conflict = (env, studioId, assets) => channelBlocker(env, studioId, assets) !== null;

const sender = row => ({
  studioId: row._id, generation: row.generation, mode: row.mode, history: row.history,
  portfolioId: row.portfolioId, businessAccountId: row.businessAccountId,
  phoneNumberId: row.phoneNumberId, connectedAt: row.connectedAt,
});

function createOnboarding({ registry, inbox, env, clock = Date.now, transport, scanMedia }) {
  const mediaEnabled = () => env.STUDIO_META_MEDIA_ENABLED === 'true' &&
    mediaScannerConfigured(env, transport, scanMedia);
  const graph = () => env.STUDIO_META_GRAPH_ENABLED === 'true';
  const subscribers = () => connectionMode(env) === 'subscribers';
  const canHistory = () => connectionMode(env) === 'sandbox' && !requiresTestPins(env, transport) &&
    env.STUDIO_META_HISTORY_ENABLED === 'true';
  const canCoexist = () => env.STUDIO_META_COEXISTENCE_ENABLED === 'true';
  const signupVersion = () => env.STUDIO_META_SIGNUP_VERSION ?? SIGNUP_VERSION;
  // A worker cannot consume a pending lease with a different Login for
  // Business configuration, app, Graph version or expected callback format.
  const setupHash = () => digest(JSON.stringify([env.STUDIO_META_APP_ID, env.STUDIO_META_CONFIG_ID,
    GRAPH_VERSION, signupVersion(), connectionMode(env),
    ...(subscribers() ? [env.STUDIO_META_PROVIDER_PORTFOLIO_ID] : [])]));
  const provider = studioId => createMetaGrant({ env, studioId, clock, scanMedia, transport: graph() ? transport :
    async () => fail('META_CONFIGURATION') });
  function signupBlocker(studioId) {
    if (!allowed(env, studioId)) return 'server_configuration';
    const channel = channelBlocker(env, studioId);
    if (channel) return channel;
    if (env.STUDIO_META_TEST_RUN === 'true') return 'test_run';
    if (env.STUDIO_META_SIGNUP_ENABLED !== 'true' || (subscribers() && !canCoexist())) return 'signup_disabled';
    if ((subscribers() && env.STUDIO_META_CALLBACK_VERIFIED !== 'true') ||
        !graph() || !webhookReady(env) || !['v4', 'v5'].includes(signupVersion()) ||
        !id(env.STUDIO_META_CONFIG_ID)) return 'server_configuration';
    try { provider(studioId); return null; } catch { return 'server_configuration'; }
  }
  const canConnect = studioId => signupBlocker(studioId) === null;
  function checkOwner(actor, { disconnect = false } = {}) {
    if (!actor.owner || !(disconnect ? actor.canDisconnect : actor.write) ||
        !actor.sessionHash || actor.studioId !== currentWorkspace()?._id ||
        !allowed(env, actor.studioId)) fail('META_ACCESS');
  }
  function proof(actor, state) {
    if (typeof state !== 'string' || !/^[\w-]{43}$/.test(state)) fail('META_INPUT');
    return { stateHash: digest(state), sessionHash: actor.sessionHash };
  }
  function permittedMode(mode, history) {
    if (!['new', 'coexistence'].includes(mode) || typeof history !== 'boolean' ||
        (subscribers() && !subscriberBinding({ mode, history })) ||
        (mode === 'coexistence' && !canCoexist()) || (history && (!canHistory() || mode !== 'coexistence')))
      fail('META_INPUT');
  }
  // A five-minute login lease ends at reservation. From that point the
  // provider has a separate three-minute activation budget.
  const staleActivation = row => row.state === 'activating' &&
    (!Number.isSafeInteger(row.connectedAt) || clock() - row.connectedAt >= 180000);
  const removable = row => row && (!row.expiresAt || +row.expiresAt > clock()) &&
    (['active', 'attention'].includes(row.state) || staleActivation(row));
  async function validateIntake(row) {
    if (!['active', 'activating'].includes(row.state) || (subscribers() && !subscriberBinding(row))) return false;
    if (staleActivation(row)) {
      await registry.attention(row._id, row.generation, { activatingOnly: true });
      return false;
    }
    try {
      // Local envelope verification only. Never contact Graph for a webhook.
      const sealed = await registry.credential(row._id, row.generation);
      provider(row._id).check({ ...sender(row), sealed });
      return true;
    } catch (error) {
      // A definitive expiry is permanent for this generation. A key or
      // configuration problem instead requires revalidation on each callback.
      if (error?.code === 'META_REVOKED') await registry.attention(row._id, row.generation);
      else if (!['META_CREDENTIALS', 'META_CONFIGURATION', 'META_CONFLICT'].includes(error?.code)) throw error;
      return false;
    }
  }
  async function status(actor) {
    const { studioId } = actor;
    const row = await registry.get(studioId);
    let state = row?.state || 'disconnected';
    if (row?.expiresAt && +row.expiresAt <= clock()) state = 'disconnected';
    else if (state === 'verifying') state = 'pending';
    else if (row && staleActivation(row)) state = 'attention';
    if (state === 'active') {
      if ((subscribers() && !subscriberBinding(row)) || conflict(env, studioId, row)) state = 'attention';
      else {
        try { provider(studioId).check({ ...sender(row), sealed: await registry.credential(studioId, row.generation) }); }
        catch { state = 'attention'; }
      }
    }
    const canManage = actor.owner && actor.write;
    const blocker = actor.owner && state === 'disconnected'
      ? (actor.write ? signupBlocker(studioId) : 'workspace_read_only') : null;
    const revision = actor.owner && actor.canDisconnect && state !== 'disconnected' &&
      (actor.write || removable(row)) && disconnectRevision(studioId, row.generation);
    const canSend = actor.write && state === 'active' && graph() && env.STUDIO_META_SEND_ENABLED === 'true';
    const expanded = canSend && row?.mode !== 'test' && env.STUDIO_META_TEST_RUN !== 'true';
    return { enabled: true, connected: state === 'active', state,
      ...(subscribers() && { subscriberMode: true, studioId, canReadInbox: state === 'active' && actor.canReadInbox === true }),
      ...(subscribers() && state === 'active' && actor.canReadInbox === true &&
        { connectionRevision: connectionRevision(sender(row)) }),
      canManage, canConnect: canManage && state === 'disconnected' && blocker === null,
      ...(blocker && { signupBlocker: blocker }),
      canDisconnect: Boolean(revision && removable(row)), ...(revision && { disconnectRevision: revision }),
      canMarkRead: actor.write && state === 'active',
      canHistory: canHistory(), canCoexist: canCoexist(),
      canSend, canMedia: expanded && mediaEnabled(),
      canTemplates: expanded && env.STUDIO_META_TEMPLATES_ENABLED === 'true',
      ...(canManage && state === 'pending' && row.expiresAt && { pendingExpiresAt: +row.expiresAt }),
      ...(state !== 'disconnected' && { mode: row.mode, displayPhone: row.displayPhone, history: row.history,
        connectedAt: row.connectedAt }) };
  }

  async function begin(actor, body) {
    checkOwner(actor);
    exact(body, ['mode', 'acknowledged', 'history']);
    const { mode, history } = body;
    permittedMode(mode, history);
    if (body.acknowledged !== true) fail('META_INPUT');
    if (!canConnect(actor.studioId)) fail('META_CONFIGURATION');
    const state = randomBytes(32).toString('base64url'), now = clock(), expiresAt = now + 300000;
    await inbox.ready();
    const setup = { appId: env.STUDIO_META_APP_ID, configId: env.STUDIO_META_CONFIG_ID,
      graphVersion: GRAPH_VERSION, version: signupVersion() };
    await registry.begin(actor.studioId, { ...proof(actor, state), setupHash: setupHash(), mode, history,
      acknowledgedAt: now, state: 'pending', generation: randomBytes(16).toString('hex'), expiresAt: new Date(expiresAt) }, now);
    return { mode, state, expiresAt, ...setup, ...(subscribers() && { subscriberMode: true, studioId: actor.studioId }) };
  }

  async function finish(actor, body) {
    checkOwner(actor);
    exact(body, ['state', 'mode', 'code', 'portfolioId', 'businessAccountId', 'phoneNumberId']);
    const { studioId } = actor;
    const { state, mode, code, portfolioId, businessAccountId, phoneNumberId } = body;
    const optional = n => (mode === 'coexistence' && n === undefined) || id(n);
    if (!['new', 'coexistence'].includes(mode) || (subscribers() && mode !== 'coexistence') ||
        !id(businessAccountId) || !optional(phoneNumberId) ||
        !optional(portfolioId) || typeof code !== 'string' || !/^[\x21-\x7e]{1,2048}$/.test(code)) fail('META_INPUT');
    if (!canConnect(studioId)) fail('META_CONFIGURATION');
    const expectedSetup = setupHash();
    const lease = await registry.claim(studioId, { ...proof(actor, state), setupHash: expectedSetup, mode }, clock());
    const { generation, history } = lease;
    let reserved = false;
    try {
      async function recheckSignup() {
        await actor.recheck();
        await registry.check();
        permittedMode(mode, history);
        if (!canConnect(studioId) || setupHash() !== expectedSetup) fail('META_CONFLICT');
      }
      // v5 always supplies both IDs. Only the v4 Business app flow can
      // legitimately complete with the Messaging account ID alone.
      if (signupVersion() === 'v5' && (!id(portfolioId) || !id(phoneNumberId))) fail('META_INPUT');
      // The provider cannot onboard itself. Consume the one-time claim
      // without exchanging the code or touching the phone's registration.
      if (subscribers() && portfolioId === env.STUDIO_META_PROVIDER_PORTFOLIO_ID) fail('META_PROVIDER_PORTFOLIO');
      await recheckSignup();
      if (+lease.expiresAt <= clock()) fail('META_CONFLICT');
      const grant = provider(studioId);
      const { sealed, ...assets } = await grant.verify({ studioId, generation, mode, code, portfolioId,
        businessAccountId, phoneNumberId });
      await recheckSignup();
      if (conflict(env, studioId, assets)) fail('META_CONFLICT');
      const row = await registry.reserve(studioId, generation, assets, sealed, clock());
      reserved = true;
      // A transaction may retry. External effects must always happen outside it.
      async function recheckReservation() {
        await recheckSignup();
        const fresh = await registry.get(studioId);
        if (fresh?.generation !== generation || fresh.state !== 'activating' || staleActivation(fresh) ||
            conflict(env, studioId, fresh)) fail('META_CONFLICT');
        grant.check({ ...sender(fresh), sealed });
      }
      const { requests } = await grant.activate({ ...sender(row), sealed }, recheckReservation);
      // An owner may leave or the app may be reconfigured during the final
      // network request. Retain the reservation for review if this happens.
      await recheckReservation();
      await registry.activate(studioId, generation, history ? clock() : undefined, requests);
    } catch (error) {
      // Never auto-repeat subscription, PIN registration or history requests
      // after an uncertain response. Keep reserved assets locked for review.
      if (reserved) await registry.attention(studioId, generation);
      else await registry.abandon(studioId, generation);
      throw error;
    }
    return status(actor);
  }

  async function cancel(actor, body) {
    checkOwner(actor);
    exact(body, ['state']);
    await registry.cancel(actor.studioId, proof(actor, body.state));
    return status(actor);
  }
  async function disconnect(actor, body) {
    checkOwner(actor, { disconnect: true });
    exact(body, ['revision']);
    if (!Object.hasOwn(body, 'revision') || typeof body.revision !== 'string' ||
        !/^[a-f0-9]{64}$/.test(body.revision)) fail('META_INPUT');
    const row = await registry.get(actor.studioId);
    if (!row || (row.expiresAt && +row.expiresAt <= clock())) fail('META_CONFLICT');
    if (!actor.write && !removable(row)) fail('META_ACCESS');
    // Compare the view before revalidation. The registry compares this same
    // generation atomically on deletion in case another owner reconnected.
    const { generation } = row;
    if (body.revision !== disconnectRevision(actor.studioId, generation)) fail('META_CONFLICT');
    await actor.recheck();
    await registry.check();
    checkOwner(actor, { disconnect: true });
    await registry.disconnect(actor.studioId, generation);
    return status(actor);
  }
  async function active(studioId) {
    const row = await registry.get(studioId);
    if (!allowed(env, studioId) || row?.state !== 'active' || (subscribers() && !subscriberBinding(row)) ||
        conflict(env, studioId, row)) fail('META_CONFLICT');
    const binding = sender(row);
    provider(studioId).check({ ...binding, sealed: await registry.credential(studioId, binding.generation) });
    return binding;
  }
  async function rotate(actor, body) {
    checkOwner(actor);
    exact(body, []);
    const { studioId } = actor;
    const binding = await active(studioId);
    const sealed = await registry.credential(studioId, binding.generation);
    await registry.rewrap(studioId, binding.generation, sealed, provider(studioId).rotate({ ...binding, sealed }));
    return { ok: true };
  }
  function checkFeature(actor, binding, feature) {
    if (feature === 'STUDIO_META_MEDIA_ENABLED' && !mediaEnabled()) fail('META_ACCESS');
    if (!actor.write || actor.studioId !== currentWorkspace()?._id || !graph() ||
        env.STUDIO_META_SEND_ENABLED !== 'true' || (feature && (env[feature] !== 'true' ||
          env.STUDIO_META_TEST_RUN === 'true' || binding.mode === 'test'))) fail('META_ACCESS');
  }

  // Every network boundary must still belong to the same account and
  // connection generation. A media upload alone never authorizes a send.
  async function withGrant(actor, binding, feature, policy, operation) {
    const { studioId, generation } = binding;
    const grant = provider(studioId);
    const sealed = await registry.credential(studioId, generation);
    const connection = { ...binding, sealed };
    async function recheck() {
      try { await validateAccess(); } catch (error) {
        if (error?.code === 'META_REVOKED') throw error;
        fail('META_ACCESS');
      }
    }
    async function validateAccess() {
      await actor.recheck();
      await registry.check();
      const fresh = await registry.get(studioId);
      checkFeature(actor, binding, feature);
      if (!allowed(env, studioId) || fresh?.state !== 'active' || fresh.generation !== generation ||
          (subscribers() && !subscriberBinding(fresh)) ||
          fresh.businessAccountId !== binding.businessAccountId || fresh.phoneNumberId !== binding.phoneNumberId ||
          fresh.portfolioId !== binding.portfolioId || conflict(env, studioId, fresh) ||
          await registry.credential(studioId, generation) !== sealed) fail('META_CONFLICT');
      grant.check(connection);
      if (policy) await policy();
    }
    try {
      await recheck();
      return await operation(grant, connection, recheck);
    } catch (error) {
      if (error?.code === 'META_REVOKED') await registry.attention(studioId, generation);
      throw error;
    }
  }

  async function templates(actor) {
    const binding = await active(actor.studioId);
    const feature = 'STUDIO_META_TEMPLATES_ENABLED';
    checkFeature(actor, binding, feature);
    return withGrant(actor, binding, feature, null, async (grant, connection, check) => {
      const items = await grant.templates(connection, check);
      await check();
      return { templates: items };
    });
  }
  async function attachment(actor, threadId, messageId) {
    const binding = await active(actor.studioId);
    const feature = 'STUDIO_META_MEDIA_ENABLED';
    checkFeature(actor, binding, feature);
    return inbox.attachment(binding, threadId, messageId, mediaId =>
      withGrant(actor, binding, feature, null, async (grant, connection, check) => {
        const media = await grant.download(connection, mediaId, check);
        await check();
        return media;
      }));
  }
  async function send(actor, threadId, body) {
    exact(body, ['text', 'attachment', 'template', 'requestId', 'version']);
    const feature = Object.hasOwn(body, 'attachment') ? 'STUDIO_META_MEDIA_ENABLED' :
      Object.hasOwn(body, 'template') ? 'STUDIO_META_TEMPLATES_ENABLED' : null;
    if (!actor.write || !graph() || env.STUDIO_META_SEND_ENABLED !== 'true') fail('META_ACCESS');
    const binding = await active(actor.studioId);
    // Only the private runner can consume a fixed pair. Its attachment and
    // catalog read endpoints stay closed. No browser can opt into this mode.
    const pair = require('./metaTestPair').pairFor(env);
    if (pair && binding.mode !== 'test') fail('META_ACCESS');
    const gate = pair ? null : feature;
    checkFeature(actor, binding, gate);
    if (env.STUDIO_META_TEST_STUDIOS !== undefined || env.STUDIO_META_TEST_RECIPIENT) binding.useVerifiedPhone = true;
    return inbox.send(binding, threadId, { ...body, actorId: actor.id }, (input, policy) =>
      withGrant(actor, binding, gate, policy, (grant, connection, check) => grant.send(connection, input, check)));
  }
  return { begin, finish, cancel, disconnect, rotate, status, active, validateIntake, send, templates, attachment, mediaEnabled };
}

module.exports = { createOnboarding, connectionRevision, allowed, conflict, id, sender, subscriberBinding, webhookReady, exact, fail, digest };
