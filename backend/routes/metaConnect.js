'use strict';

const express = require('express');
const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');
const { createSimulatedProvider, simulatedAssets, GRAPH_VERSION, SIGNUP_VERSION } = require('../services/metaConnect');

const TTL = 5 * 60 * 1000;
const SCENARIOS = ['success', 'ineligible', 'restricted', 'cancel', 'revoked', 'billing'];
const digest = state => createHash('sha256').update(state).digest('hex');
const fail = (code, message, status = 400) => Object.assign(new Error(message), { code: 'META_' + code, status });
const stale = () => fail('SESSION', 'This connection session expired or was already used. Start again.', 409);
const conflict = () => fail('CONFLICT', 'This number belongs to another studio.', 409);
function fields(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !allowed.includes(key))) {
    throw fail('INPUT', 'Use only the simulated business selection.');
  }
}
function stopped(connection, state) {
  return { connected: false, state, lastEpoch: connection?.connectedAt ?? connection?.lastEpoch ?? 0 };
}
function status(value) {
  if (!value?.connected) return { connected: false, state: value?.state || 'disconnected' };
  const { phoneNumberId, businessAccountId, displayPhone, mode, history, connectedAt } = value;
  return { connected: true, state: 'connected', phoneNumberId, businessAccountId, displayPhone, mode, history, connectedAt };
}

// Mount only behind authenticated workspace membership and a disposable store.
// No external postMessage listener, SDK, OAuth codes or real account inputs.
module.exports = function metaConnect({ store, env, clock = Date.now }) {
  const router = express.Router();
  const provider = createSimulatedProvider();
  const enabled = () => env?.NODE_ENV === 'test' && env.STUDIO_CONNECT_SIMULATION === 'true' &&
    Boolean(globalThis[Symbol.for('sx.connect.fixture')]);
  const handle = fn => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    try {
      if (!enabled()) throw fail('DISABLED', 'Simulation unavailable.', 404);
      if (typeof req.studioId !== 'string' || !req.studioId || !req.actor?.id ||
          (req.method !== 'GET' && req.actor.owner !== true)) {
        throw fail('OWNER', 'Only the studio owner can change WhatsApp connections.', 403);
      }
      fields(req.query || {}, []);
      const result = await fn(req);
      res.json({ ...result, simulation: true });
    } catch (err) {
      const known = /^META_[A-Z_]+$/.test(err?.code || '') && [400, 403, 404, 409, 429, 502, 503].includes(err.status);
      res.status(known ? err.status : 503).json({
        code: known ? err.code : 'META_UNAVAILABLE', simulation: true,
        error: known ? err.message : 'WhatsApp setup is temporarily unavailable.',
      });
    }
  };

  router.get('/', handle(({ studioId }) => {
    const current = status(store.read(studioId).connection);
    if (current.connected && store.owner(current.phoneNumberId) !== studioId) throw conflict();
    return current;
  }));

  router.post('/begin', handle(({ studioId, actor, body }) => {
    fields(body, ['mode', 'acknowledged', 'history']);
    const { mode, acknowledged, history } = body;
    if (!['new', 'coexistence'].includes(mode) || typeof history !== 'boolean' ||
      typeof acknowledged !== 'boolean' || (mode === 'new' && history)) throw fail('INPUT', 'Choose a supported setup.');
    if (mode === 'coexistence' && !acknowledged) throw fail('ACK', 'Please acknowledge the app changes first.');
    if (history && env.STUDIO_CONNECT_HISTORY !== 'true') throw fail('HISTORY', 'History import is disabled.', 403);
    const state = randomBytes(32).toString('base64url');
    const expiresAt = clock() + TTL;
    store.change(studioId, data => {
      data.signup = { studioId, actorId: String(actor.id), hash: digest(state), expiresAt, mode, history };
    });
    return { state, expiresAt, mode, history, displayPhone: simulatedAssets(studioId).displayPhone,
      version: SIGNUP_VERSION, graphVersion: GRAPH_VERSION };
  }));

  router.post('/finish', handle(async ({ studioId, actor, body }) => {
    fields(body, ['state', 'scenario']);
    const { state, scenario = 'success' } = body;
    if (typeof state !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(state) || !SCENARIOS.includes(scenario)) throw stale();
    const lease = randomBytes(18).toString('hex');
    // Consume the state atomically *before* the provider operation, including
    // failed attempts. A new begin or disconnect supersedes this in-flight lease.
    const session = store.change(studioId, data => {
      const flow = data.signup;
      if (!flow?.hash || flow.studioId !== studioId || flow.actorId !== String(actor.id) ||
          !timingSafeEqual(Buffer.from(flow.hash), Buffer.from(digest(state))) ||
          !Number.isFinite(flow.expiresAt) || flow.expiresAt <= clock()) throw stale();
      data.signup = { lease };
      return flow;
    });
    function assertAvailable(phoneId) {
      if (!enabled() || clock() >= session.expiresAt || store.read(studioId).signup?.lease !== lease) throw stale();
      if (session.history && env.STUDIO_CONNECT_HISTORY !== 'true') throw fail('HISTORY', 'History import is disabled.', 403);
      const owner = store.owner(phoneId);
      const accountOwner = store.ownerOfAccount?.(simulatedAssets(studioId).businessAccountId);
      if ((owner != null && owner !== studioId) || (accountOwner != null && accountOwner !== studioId)) throw conflict();
    }
    try {
      if (scenario === 'cancel') return { ...status(store.read(studioId).connection), state: 'cancelled' };
      const { mode, history } = session;
      const assets = await provider.onboard({ studioId, scenario, mode, history, assertAvailable, clock });
      assertAvailable(assets.phoneNumberId);
      return store.change(studioId, data => {
        if (data.signup?.lease !== lease) throw stale();
        data.signup = null;
        // Never reuse an intake epoch, even on same-millisecond reconnects.
        const last = data.connection?.connectedAt ?? data.connection?.lastEpoch ?? 0;
        const connectedAt = Math.max(clock(), last + 1);
        delete data.history;
        delete data.contactBook;
        data.connection = { ...assets, mode, history, connectedAt, connected: true, state: 'connected' };
        return status(data.connection);
      });
    } catch (err) {
      if (['META_REVOKED', 'META_RESTRICTED', 'META_BILLING', 'META_INELIGIBLE'].includes(err.code)) {
        store.change(studioId, data => {
          if (data.signup?.lease === lease) {
            data.connection = stopped(data.connection, scenario);
            data.signup = null;
          }
        });
      }
      throw err;
    } finally {
      if (store.read(studioId).signup?.lease === lease) store.change(studioId, data => {
        if (data.signup?.lease === lease) data.signup = null;
      });
    }
  }));

  router.post('/disconnect', handle(({ studioId, body }) => {
    fields(body, []);
    return store.change(studioId, data => {
      data.signup = null;
      data.connection = stopped(data.connection, 'disconnected');
      return status(data.connection);
    });
  }));
  return router;
};
