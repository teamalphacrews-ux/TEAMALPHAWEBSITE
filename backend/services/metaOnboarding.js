'use strict';

const { randomBytes, createHash } = require('node:crypto');
const { GRAPH_VERSION, SIGNUP_VERSION } = require('./metaConnect');
const { createMetaGrant } = require('./metaGrant');
const { currentWorkspace } = require('../saas/tenantContext');

const digest = s => createHash('sha256').update(s).digest('hex');
const id = s => typeof s === 'string' && /^\d{5,30}$/.test(s);
const secret = s => typeof s === 'string' && /^[\x21-\x7e]{16,512}$/.test(s);
const fail = code => { throw Object.assign(new Error('WhatsApp request rejected.'), { code, ambiguous: false }); };
const exact = (body, keys) => {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(k => !keys.includes(k))) fail('META_INPUT');
};
const allowed = (env, studioId) => env.STUDIO_META_ENABLED === 'true' && env.SAAS_ENABLED === 'true' &&
  /^([a-f0-9]{24})(,[a-f0-9]{24})*$/.test(env.STUDIO_META_WORKSPACES || '') &&
  env.STUDIO_META_WORKSPACES.split(',').includes(studioId);
const webhookReady = env => secret(env.STUDIO_META_APP_SECRET) && secret(env.STUDIO_META_VERIFY_TOKEN) &&
  env.STUDIO_META_APP_SECRET !== env.STUDIO_META_VERIFY_TOKEN;

// No automatic cutover of personal, manually mapped or partially configured
// senders. Check the mapping again on dispatch, not only on signup.
function conflict(env, studioId, assets = {}) {
  const clashes = (phone, account) => (assets.phoneNumberId && phone === assets.phoneNumberId) ||
    (assets.businessAccountId && account === assets.businessAccountId);
  if (clashes(env.WHATSAPP_PHONE_NUMBER_ID, env.WHATSAPP_BUSINESS_ACCOUNT_ID)) return true;
  if (!env.SAAS_STUDIO_CHANNELS) return false;
  let channels;
  try { channels = JSON.parse(env.SAAS_STUDIO_CHANNELS); } catch { return true; }
  if (!channels || Array.isArray(channels) || typeof channels !== 'object') return true;
  return Object.entries(channels).some(([key, value]) => {
    const sender = value?.whatsapp;
    return sender != null && (key === studioId || !id(sender.phoneNumberId) ||
      !id(sender.businessAccountId) || clashes(sender.phoneNumberId, sender.businessAccountId));
  });
}

const sender = row => ({
  studioId: row._id, generation: row.generation, mode: row.mode, history: row.history,
  portfolioId: row.portfolioId, businessAccountId: row.businessAccountId,
  phoneNumberId: row.phoneNumberId, connectedAt: row.connectedAt,
});

function createOnboarding({ registry, inbox, env, clock = Date.now, transport }) {
  const graph = () => env.STUDIO_META_GRAPH_ENABLED === 'true';
  const canHistory = () => env.STUDIO_META_HISTORY_ENABLED === 'true';
  const canCoexist = () => env.STUDIO_META_COEXISTENCE_ENABLED === 'true';
  const provider = () => createMetaGrant({ env, clock, transport: graph() ? transport :
    async () => fail('META_CONFIGURATION') });
  function canConnect(studioId) {
    if (!allowed(env, studioId) || !graph() || !webhookReady(env) || conflict(env, studioId) ||
        env.STUDIO_META_SIGNUP_ENABLED !== 'true' || !id(env.STUDIO_META_CONFIG_ID)) return false;
    try { provider(); return true; } catch { return false; }
  }
  function checkOwner(actor) {
    if (!actor.owner || !actor.write || !actor.sessionHash || actor.studioId !== currentWorkspace()?._id ||
        !allowed(env, actor.studioId)) fail('META_ACCESS');
  }
  function proof(actor, state) {
    if (typeof state !== 'string' || !/^[\w-]{43}$/.test(state)) fail('META_INPUT');
    return { stateHash: digest(state), sessionHash: actor.sessionHash };
  }
  function permittedMode(mode, history) {
    if (!['new', 'coexistence'].includes(mode) || typeof history !== 'boolean' ||
        (mode === 'coexistence' && !canCoexist()) || (history && (!canHistory() || mode !== 'coexistence')))
      fail('META_INPUT');
  }
  async function status(actor) {
    const { studioId } = actor;
    const row = await registry.get(studioId);
    let state = row?.state || 'disconnected';
    if (row?.expiresAt && +row.expiresAt <= clock()) state = 'disconnected';
    else if (state === 'verifying') state = 'pending';
    else if (state === 'activating' && clock() - row.connectedAt >= 180000) state = 'attention';
    if (state === 'active') {
      if (conflict(env, studioId, row)) state = 'attention';
      else {
        try { provider().check({ ...sender(row), sealed: await registry.credential(studioId, row.generation) }); }
        catch { state = 'attention'; }
      }
    }
    const canManage = actor.owner && actor.write;
    return { enabled: true, connected: state === 'active', state,
      canManage, canConnect: canManage && state === 'disconnected' && canConnect(studioId),
      canHistory: canHistory(), canCoexist: canCoexist(),
      canSend: actor.write && state === 'active' && graph() && env.STUDIO_META_SEND_ENABLED === 'true',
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
    await registry.begin(actor.studioId, { ...proof(actor, state), mode, history, acknowledgedAt: now,
      state: 'pending', generation: randomBytes(16).toString('hex'), expiresAt: new Date(expiresAt) }, now);
    return { mode, state, expiresAt, appId: env.STUDIO_META_APP_ID, configId: env.STUDIO_META_CONFIG_ID,
      graphVersion: GRAPH_VERSION, version: SIGNUP_VERSION };
  }

  async function finish(actor, body) {
    checkOwner(actor);
    exact(body, ['state', 'mode', 'code', 'portfolioId', 'businessAccountId', 'phoneNumberId']);
    const { studioId } = actor;
    const { state, mode, code, portfolioId, businessAccountId, phoneNumberId } = body;
    const optional = n => (mode === 'coexistence' && n === undefined) || id(n);
    if (!['new', 'coexistence'].includes(mode) || !id(businessAccountId) || !optional(phoneNumberId) ||
        !optional(portfolioId) || typeof code !== 'string' || !/^[\x21-\x7e]{1,2048}$/.test(code)) fail('META_INPUT');
    if (!canConnect(studioId)) fail('META_CONFIGURATION');
    const lease = await registry.claim(studioId, { ...proof(actor, state), mode }, clock());
    const { generation, history } = lease;
    let reserved = false;
    try {
      permittedMode(mode, history);
      const grant = provider();
      const { sealed, ...assets } = await grant.verify({ studioId, generation, mode, code, portfolioId,
        businessAccountId, phoneNumberId });
      if (conflict(env, studioId, assets)) fail('META_CONFLICT');
      const row = await registry.reserve(studioId, generation, assets, sealed, clock());
      reserved = true;
      // A transaction may retry. External effects must always happen outside it.
      const { requests } = await grant.activate({ ...sender(row), sealed }, async () => {
        await actor.recheck();
        await registry.check();
        const fresh = await registry.get(studioId);
        permittedMode(mode, history);
        if (!canConnect(studioId) || fresh?.generation !== generation || fresh.state !== 'activating' ||
            conflict(env, studioId, fresh)) fail('META_CONFLICT');
      });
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
    checkOwner(actor);
    exact(body, []);
    const row = await registry.get(actor.studioId);
    if (row) await registry.disconnect(actor.studioId, row.generation);
    return status(actor);
  }
  async function active(studioId) {
    const row = await registry.get(studioId);
    if (!allowed(env, studioId) || row?.state !== 'active' || conflict(env, studioId, row)) fail('META_CONFLICT');
    const binding = sender(row);
    provider().check({ ...binding, sealed: await registry.credential(studioId, binding.generation) });
    return binding;
  }
  async function rotate(actor, body) {
    checkOwner(actor);
    exact(body, []);
    const { studioId } = actor;
    const binding = await active(studioId);
    const sealed = await registry.credential(studioId, binding.generation);
    await registry.rewrap(studioId, binding.generation, sealed, provider().rotate({ ...binding, sealed }));
    return { ok: true };
  }
  async function send(actor, threadId, body) {
    exact(body, ['text', 'requestId', 'version']);
    const { studioId } = actor;
    const canSend = () => actor.write && graph() && env.STUDIO_META_SEND_ENABLED === 'true';
    if (!canSend()) fail('META_ACCESS');
    const binding = await active(studioId);
    return inbox.send(binding, threadId, { ...body, actorId: actor.id }, async (input, recheck) => {
      let grant, sealed;
      try {
        await actor.recheck();
        await registry.check();
        sealed = await registry.credential(studioId, binding.generation);
        grant = provider();
        grant.check({ ...binding, sealed });
        const current = await registry.get(studioId);
        if (!canSend() || !allowed(env, studioId) || current?.state !== 'active' ||
            current.generation !== binding.generation || conflict(env, studioId, current)) fail('META_CONFLICT');
        await recheck();
      } catch (error) {
        if (error?.code === 'META_REVOKED') await registry.attention(studioId, binding.generation);
        fail('META_CONFLICT');
      }
      try { return await grant.send({ ...binding, sealed }, input, recheck); }
      catch (error) {
        if (error?.code === 'META_REVOKED') await registry.attention(studioId, binding.generation);
        throw error;
      }
    });
  }
  return { begin, finish, cancel, disconnect, rotate, status, active, send };
}

module.exports = { createOnboarding, allowed, conflict, id, sender, webhookReady, exact, fail, digest };
