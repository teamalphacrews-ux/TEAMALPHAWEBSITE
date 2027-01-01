'use strict';

const { createCipheriv, createDecipheriv, createSecretKey, randomBytes, randomInt } = require('node:crypto');
const { pairFor } = require('./metaTestPair');
const { createGraphAdapter } = require('./metaConnect');
const { createMediaInspector } = require('./metaMediaScan');
const { createMetaTestGuard } = require('./metaTestGuard');
const { sandbox } = require('../saas/metaRegistry');
const { subscriberMode } = require('../saas/metaRelease');
const { currentWorkspace } = require('../saas/tenantContext');

const VERSION = 'v1';
const KEY_ID = /^[a-zA-Z0-9_-]{1,40}$/;
const META_ID = /^\d{5,30}$/;
const matches = (re, value) => typeof value === 'string' && re.test(value);
const failure = (code, message, status = 503) => Object.assign(new Error(message), { code, status, ambiguous: false });
const configError = () => failure('META_CONFIGURATION', 'WhatsApp setup is unavailable. Check server configuration.');
const credentialError = () => failure('META_CREDENTIALS', 'WhatsApp credentials could not be verified.');
const inputError = () => failure('META_INPUT', 'Check the selected WhatsApp connection.');

function readKeys(env) {
  const active = env.STUDIO_META_KEY_ID;
  try {
    const parsed = JSON.parse(env.STUDIO_META_KEYS);
    if (!matches(KEY_ID, active) || !parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw configError();
    const keys = new Map();
    for (const [id, value] of Object.entries(parsed)) {
      if (!matches(KEY_ID, id) || !matches(/^[A-Za-z0-9+/]{43}=$/, value)) throw configError();
      const raw = Buffer.from(value, 'base64');
      if (raw.length !== 32 || raw.toString('base64') !== value) throw configError();
      keys.set(id, createSecretKey(raw));
      raw.fill(0);
    }
    if (!keys.has(active)) throw configError();
    return { active, keys };
  } catch {
    // JSON parser errors can quote the supplied key material.
    throw configError();
  }
}

function validateIdentity({ studioId, generation, mode }, test = false) {
  if (!matches(/^[a-f0-9]{24}$/, studioId) || !matches(/^[a-f0-9]{32}$/, generation) ||
      (test ? mode !== 'test' : !['new', 'coexistence'].includes(mode))) throw inputError();
}

// No shared key with the calendar, other integrations or the signing secret.
// A valid envelope cannot be reassigned to a different studio, sender, app
// or connection generation, even when reconnecting the same phone number.
function createVault(env, appId, test, dashboard, subscriber) {
  const { active, keys } = readKeys(env);
  function binding(keyId, identity) {
    validateIdentity(identity, test);
    const { studioId, generation, mode, portfolioId, businessAccountId, phoneNumberId } = identity;
    if (![portfolioId, businessAccountId, phoneNumberId].every(value => matches(META_ID, value))) throw credentialError();
    return Buffer.from(JSON.stringify(['StudioXOS/WhatsApp', VERSION, keyId, appId, studioId,
      generation, mode, portfolioId, businessAccountId, phoneNumberId,
      ...(test ? [env.STUDIO_META_SANDBOX_ID, env.STUDIO_META_TEST_RECIPIENT] : []),
      ...(subscriber ? ['subscriber-coexistence-v5', env.STUDIO_META_PLATFORM_DB, env.API_PUBLIC_URL] : []),
      ...(pairFor(env) ? ['fixed-qa-pair'] : []),
      ...(dashboard ? ['confirmed-dashboard-v27'] : [])]));
  }

  function seal(identity, grant) {
    try {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', keys.get(active), iv, { authTagLength: 16 });
      cipher.setAAD(binding(active, identity));
      const data = Buffer.concat([cipher.update(JSON.stringify(grant), 'utf8'), cipher.final()]);
      return [VERSION, active, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'),
        data.toString('base64url')].join('.');
    } catch {
      throw credentialError();
    }
  }

  function unseal(identity) {
    try {
      const { sealed } = identity;
      if (typeof sealed !== 'string' || sealed.length > 32768) throw credentialError();
      const [version, id, ...parts] = sealed.split('.');
      if (version !== VERSION || !keys.has(id) || parts.length !== 3) throw credentialError();
      const [iv, tag, data] = parts.map(part => {
        const bytes = Buffer.from(part, 'base64url');
        if (!bytes.length || bytes.toString('base64url') !== part) throw credentialError();
        return bytes;
      });
      if (iv.length !== 12 || tag.length !== 16) throw credentialError();
      const decipher = createDecipheriv('aes-256-gcm', keys.get(id), iv, { authTagLength: 16 });
      decipher.setAAD(binding(id, identity));
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(data), decipher.final()]);
      try {
        return JSON.parse(plaintext.toString('utf8'));
      } finally {
        plaintext.fill(0);
      }
    } catch {
      // Treat an unknown key, wrong binding and invalid authentication tag alike.
      throw credentialError();
    }
  }
  return { seal, unseal };
}

function developmentTransport(env, guard) {
  function permitted() {
    if (env.NODE_ENV !== 'development' || env.STUDIO_META_GRAPH_ENABLED !== 'true' ||
        env.STUDIO_CONNECT_SIMULATION === 'true' || globalThis[Symbol.for('sx.connect.fixture')] ||
        typeof globalThis.fetch !== 'function') throw configError();
  }
  permitted();
  return (url, init, mediaId) => {
    permitted();
    guard.request(url, init, mediaId);
    return globalThis.fetch(url, init);
  };
}

// The authenticated request or the signed webhook resolves the studio before
// a subscriber grant is constructed. Keep its configuration stable across
// awaits, including between the individual GETs in the OAuth exchange.
function subscriberGuard(env, studioId, direct) {
  const fields = ['MONGO_URI', 'API_PUBLIC_URL', 'FRONTEND_URL', 'SAAS_STUDIO_CHANNELS',
    'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_BUSINESS_ACCOUNT_ID', 'STUDIO_META_CONFIG_ID',
    'STUDIO_META_PROVIDER_PORTFOLIO_ID',
    'STUDIO_META_APP_SECRET', 'STUDIO_META_VERIFY_TOKEN', 'STUDIO_META_KEY_ID', 'STUDIO_META_KEYS',
    'STUDIO_META_SIGNUP_ENABLED', 'STUDIO_META_COEXISTENCE_ENABLED', 'STUDIO_META_CALLBACK_VERIFIED',
    'STUDIO_META_GRAPH_ENABLED', 'STUDIO_META_TEMPLATES_ENABLED', 'STUDIO_META_SEND_ENABLED'];
  const settings = fields.map(name => env[name]);
  function configured() {
    if (!subscriberMode(env) || currentWorkspace()?._id !== studioId ||
        !matches(/^[a-f0-9]{24}$/, studioId) || fields.some((key, i) => env[key] !== settings[i]) ||
        (direct && globalThis[Symbol.for('sx.connect.fixture')])) throw configError();
  }
  configured();
  function assets(row) {
    configured();
    if (row?.studioId !== studioId || row.mode !== 'coexistence' || row.history !== false ||
        row.portfolioId === env.STUDIO_META_PROVIDER_PORTFOLIO_ID ||
        ![row.portfolioId, row.businessAccountId, row.phoneNumberId].every(id => matches(META_ID, id))) throw configError();
  }
  function signup(row) {
    assets(row);
    if (env.STUDIO_META_SIGNUP_ENABLED !== 'true' || env.STUDIO_META_COEXISTENCE_ENABLED !== 'true' ||
        env.STUDIO_META_GRAPH_ENABLED !== 'true' || env.STUDIO_META_CALLBACK_VERIFIED !== 'true') throw configError();
    return row.portfolioId;
  }
  function destination() {
    configured();
    if (env.STUDIO_META_SEND_ENABLED !== 'true') throw configError();
  }
  function request(href, init) {
    configured();
    if (env.STUDIO_META_GRAPH_ENABLED !== 'true' || init.redirect !== 'error' ||
        new URL(href).origin !== 'https://graph.facebook.com') throw configError();
  }
  return { assets, signup, destination, request };
}

function createMetaGrant({ env = {}, transport, clock = Date.now, studioId: selectedStudio, scanMedia } = {}) {
  const inspector = () => createMediaInspector({ env, transport, scanMedia });
  const appId = env.STUDIO_META_APP_ID;
  const appSecret = env.STUDIO_META_APP_SECRET;
  if (!matches(META_ID, appId) || !matches(/^[\x21-\x7e]{1,512}$/, appSecret)) throw configError();
  const test = env.STUDIO_META_TEST_RUN === 'true';
  const proof = env.STUDIO_META_DASHBOARD_PROOF;
  const dashboard = test && proof === 'confirmed';
  if (proof !== undefined && !dashboard) throw configError();
  const subscriber = subscriberMode(env);
  if (!subscriber && (env.NODE_ENV === 'production' || env.STUDIO_META_ROLLOUT === 'subscribers')) throw configError();
  const vault = createVault(env, appId, test, dashboard, subscriber);
  const direct = transport == null || transport === globalThis.fetch;
  const multi = env.STUDIO_META_TEST_STUDIOS !== undefined;
  const guard = subscriber ? subscriberGuard(env, selectedStudio, direct) :
    direct || test || multi ? createMetaTestGuard(env, selectedStudio) : null;
  const wire = subscriber ? (url, init) => {
    guard.request(url, init);
    return direct ? globalThis.fetch(url, init) : transport(url, init);
  } : direct ? developmentTransport(env, guard) : transport;
  const marker = env.STUDIO_META_SANDBOX_ID, uri = env.MONGO_URI;
  function requireTestRun() {
    if (!test || env.STUDIO_META_TEST_RUN !== 'true' || env.STUDIO_META_DASHBOARD_PROOF !== proof || !sandbox(env) ||
        env.STUDIO_META_GRAPH_ENABLED !== 'true' || env.STUDIO_META_APP_ID !== appId ||
        env.STUDIO_META_APP_SECRET !== appSecret || env.STUDIO_META_SANDBOX_ID !== marker ||
        env.MONGO_URI !== uri || [env.STUDIO_META_SIGNUP_ENABLED, env.STUDIO_META_HISTORY_ENABLED,
          env.STUDIO_META_COEXISTENCE_ENABLED].some(flag => flag !== undefined && flag !== 'false')) throw configError();
  }
  // The same pins apply to offline fakes and direct Graph calls. A test
  // grant is sandbox-specific and cannot authorize any onboarding effects.
  const graph = createGraphAdapter({ appId, appSecret, clock, subscriber, dashboardEnv: dashboard ? env : undefined,
    transport: test || multi ? (url, init, mediaId) => {
      if (test) requireTestRun();
      if (multi && (!sandbox(env) || env.STUDIO_META_GRAPH_ENABLED !== 'true' ||
          env.MONGO_URI !== uri || env.STUDIO_META_SANDBOX_ID !== marker || env.STUDIO_META_APP_ID !== appId ||
          env.STUDIO_META_APP_SECRET !== appSecret)) throw configError();
      if (!direct) guard.request(url, init, mediaId); // developmentTransport already checks direct calls
      return wire(url, init, mediaId);
    } : wire });

  function assertCurrent(grant) {
    if (grant.expiresAt != null && grant.expiresAt <= clock()) {
      throw failure('META_REVOKED', 'Meta access expired. Reconnect this studio.', 403);
    }
  }
  function current(connection) {
    if (test) {
      requireTestRun();
      if (connection?.mode !== 'test' || connection.history !== false) throw inputError();
    }
    guard?.assets(connection);
    const grant = vault.unseal(connection);
    assertCurrent(grant);
    return grant;
  }

  function assets(connection, feature, recheck, sending = false) {
    const binding = Object.freeze({ ...connection });
    function enabled() {
      if (test || binding.mode === 'test' || env.STUDIO_META_TEST_RUN === 'true' ||
          env.STUDIO_META_GRAPH_ENABLED !== 'true' || env[feature] !== 'true' ||
          env.STUDIO_META_APP_ID !== appId || env.STUDIO_META_APP_SECRET !== appSecret ||
          (sending && (env.STUDIO_META_SEND_ENABLED !== 'true' || typeof recheck !== 'function')) ||
          (subscriber && typeof recheck !== 'function') ||
          (direct && !subscriber && (!sandbox(env) || env.STUDIO_META_SANDBOX_ID !== marker || env.MONGO_URI !== uri))) throw configError();
      guard?.assets(binding);
    }
    enabled();
    const grant = current(binding);
    const check = async () => {
      if (recheck) await recheck();
      enabled();
      assertCurrent(grant);
    };
    return { binding, token: grant.token, check };
  }

  // The caller must persist a unique reservation for the verified assets
  // before activation. The plaintext grant never crosses this provider API.
  return {
    // Local runner only. No route accepts a token or a client-selected
    // sender. The runner separately verifies the actual replica and marker.
    async verifyTestSender(input) {
      requireTestRun();
      if (!input || Object.keys(input).some(key => !['studioId', 'generation', 'token'].includes(key))) throw inputError();
      const { studioId, generation, token } = input;
      const identity = { studioId, generation, mode: 'test' };
      validateIdentity(identity, true);
      const pins = { portfolioId: env.STUDIO_META_TEST_PORTFOLIO_ID,
        businessAccountId: env.STUDIO_META_TEST_WABA_ID, phoneNumberId: env.STUDIO_META_TEST_PHONE_NUMBER_ID };
      guard.assets({ ...identity, ...pins });
      return graph.verifyTestSender({ ...pins, token }, async (assets, verified, expiresAt, started) => {
        if (pairFor(env)) await graph.checkSample(assets, verified);
        requireTestRun();
        guard.assets({ ...identity, ...assets });
        return { ...assets, sealed: vault.seal({ ...identity, ...assets }, { token: verified, expiresAt, started }) };
      });
    },

    async verify({ studioId, generation, mode, code, portfolioId, businessAccountId, phoneNumberId, history = false }) {
      if (test) throw configError();
      const identity = { studioId, generation, mode, history };
      validateIdentity(identity);
      const expectedPortfolio = guard?.signup({ ...identity, portfolioId, businessAccountId, phoneNumberId }) ?? portfolioId;
      return graph.exchange({ mode, code, portfolioId: expectedPortfolio, businessAccountId, phoneNumberId },
        (assets, token, expiresAt, started) => {
          guard?.assets({ ...identity, ...assets });
          const grant = { token, expiresAt, started };
          if (mode === 'new') grant.registrationPin = String(randomInt(100000, 1000000));
          return { ...assets, sealed: vault.seal({ ...identity, ...assets }, grant) };
        });
    },

    check(connection) {
      current(connection);
      return true;
    },

    async activate(connection, beforeEffect) {
      if (test) throw configError();
      if (subscriber) {
        if (typeof beforeEffect !== 'function') throw configError();
        connection = Object.freeze({ ...connection });
        guard.signup(connection);
      }
      const grant = current(connection);
      const { token, started, registrationPin } = grant;
      const { mode, history, businessAccountId, phoneNumberId } = connection;
      const requests = await graph.activate({ mode, history, businessAccountId, phoneNumberId,
        registrationPin, started }, token, async () => {
        if (beforeEffect) await beforeEffect();
        guard?.assets(connection);
        assertCurrent(grant);
      });
      return { requests };
    },

    async templates(connection, recheck) {
      const { binding, token, check } = assets(connection, 'STUDIO_META_TEMPLATES_ENABLED', recheck);
      return graph.assets.templates(binding, token, check);
    },

    async download(connection, mediaId, recheck) {
      const { binding, token, check } = assets(connection, 'STUDIO_META_MEDIA_ENABLED', recheck);
      return graph.assets.download(binding, token, mediaId, check, inspector());
    },

    async send(connection, input, recheck) {
      const pair = pairFor(env);
      if (pair) {
        requireTestRun();
        const grant = current(connection);
        guard.destination(input.to);
        const check = async () => {
          await recheck();
          requireTestRun();
          guard.assets(connection);
          assertCurrent(grant);
        };
        return graph.sendPairItem(connection, grant.token, input, check, pair);
      }
      if (input?.type !== 'text') {
        if (!['template', 'image', 'document', 'video', 'audio'].includes(input?.type)) throw inputError();
        const feature = input.type === 'template' ? 'STUDIO_META_TEMPLATES_ENABLED' : 'STUDIO_META_MEDIA_ENABLED';
        const { binding, token, check } = assets(connection, feature, recheck, true);
        guard?.destination(input.to);
        return graph.assets.dispatch(binding, token, input, check, input.type === 'template' ? undefined : inspector());
      }
      if (subscriber) {
        const { binding, token, check } = assets(connection, 'STUDIO_META_SEND_ENABLED', recheck, true);
        if (input.phoneNumberId != null && input.phoneNumberId !== binding.phoneNumberId) throw inputError();
        const message = { ...input, phoneNumberId: binding.phoneNumberId };
        await check();
        return graph.send(message, token);
      }
      if (test && env.STUDIO_META_SEND_ENABLED !== 'true') throw configError();
      const grant = current(connection);
      const { phoneNumberId } = connection;
      if (input?.phoneNumberId != null && input.phoneNumberId !== phoneNumberId) throw inputError();
      guard?.destination(input?.to);
      if (test) {
        // STOP, the reply window or the grant may change during the GETs.
        const beforePost = async () => {
          if (recheck) await recheck();
          requireTestRun();
          if (env.STUDIO_META_SEND_ENABLED !== 'true') throw configError();
          guard.assets(connection);
          assertCurrent(grant);
        };
        if (dashboard) {
          if (typeof recheck !== 'function') throw configError();
          return graph.send({ ...input, phoneNumberId }, grant.token, beforePost);
        }
        await graph.assertTestSubscription(connection.businessAccountId, grant.token);
        await beforePost();
      }
      return graph.send({ ...input, phoneNumberId }, grant.token);
    },

    rotate(connection) {
      guard?.assets(connection);
      return vault.seal(connection, test ? current(connection) : vault.unseal(connection));
    },
  };
}

module.exports = { createMetaGrant };
