'use strict';

// Set the review attestation only after checking Meta's actual decision for
// the published app. This local release switch cannot grant Meta permissions.
const originalApp = '1811603889901647';
const secret = value => typeof value === 'string' && /^[\x21-\x7e]{16,512}$/.test(value);
const httpsOrigin = value => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value;
  } catch { return false; }
};

function subscriberMode(env) {
  if (env?.STUDIO_META_ROLLOUT !== 'subscribers' || env.NODE_ENV !== 'production' ||
      env.SAAS_ENABLED !== 'true' || env.STUDIO_META_ENABLED !== 'true' ||
      env.STUDIO_META_APP_ID !== originalApp || env.STUDIO_META_REVIEWED_APP_ID !== originalApp ||
      typeof env.STUDIO_META_PROVIDER_PORTFOLIO_ID !== 'string' ||
      !/^[1-9]\d{4,29}$/.test(env.STUDIO_META_PROVIDER_PORTFOLIO_ID) ||
      [originalApp, env.STUDIO_META_CONFIG_ID].includes(env.STUDIO_META_PROVIDER_PORTFOLIO_ID) ||
      env.STUDIO_META_SIGNUP_VERSION !== 'v5' || !/^\d{5,30}$/.test(env.STUDIO_META_CONFIG_ID || '') ||
      !secret(env.STUDIO_META_APP_SECRET) || !secret(env.STUDIO_META_VERIFY_TOKEN) ||
      env.STUDIO_META_APP_SECRET === env.STUDIO_META_VERIFY_TOKEN ||
      !httpsOrigin(env.FRONTEND_URL) || !httpsOrigin(env.API_PUBLIC_URL) ||
      env.STUDIO_META_HISTORY_ENABLED === 'true' || env.STUDIO_META_MEDIA_ENABLED === 'true' ||
      env.STUDIO_LOCAL_PREVIEW === 'true' || env.STUDIO_CONNECT_SIMULATION === 'true' ||
      env.STUDIO_META_SANDBOX_ID || env.STUDIO_META_WORKSPACES ||
      env.STUDIO_META_DASHBOARD_PROOF !== undefined ||
      Object.keys(env).some(key => key.startsWith('STUDIO_META_TEST_') && env[key] !== undefined)) return false;
  const db = env.STUDIO_META_PLATFORM_DB;
  if (typeof db !== 'string' || !/^[a-zA-Z0-9_-]{1,63}$/.test(db) ||
      /^(?:admin|config|local|test|test_.*|studio_[a-f0-9]{24})$/i.test(db)) return false;
  try {
    const uri = new URL(env.MONGO_URI);
    if (!['mongodb+srv:', 'mongodb:'].includes(uri.protocol) || !uri.hostname ||
        uri.pathname !== '/' + db || uri.hash) return false;
    const keys = JSON.parse(env.STUDIO_META_KEYS);
    return !!keys && !Array.isArray(keys) && typeof keys === 'object' &&
      Object.hasOwn(keys, env.STUDIO_META_KEY_ID) && Object.entries(keys).every(([key, value]) =>
        /^[a-zA-Z0-9_-]{1,40}$/.test(key) && typeof value === 'string' &&
        /^[A-Za-z0-9+/]{43}=$/.test(value) && Buffer.from(value, 'base64').toString('base64') === value &&
        ![env.STUDIO_META_APP_SECRET, env.STUDIO_META_VERIFY_TOKEN, env.JWT_SECRET, env.VAULT_SECRET].includes(value));
  } catch { return false; }
}

async function verifySubscriberDatabase(connection, env) {
  const deny = () => {
    throw Object.assign(new Error('Studio WhatsApp database unavailable.'), {
      code: 'META_CONFIGURATION', status: 503, ambiguous: false,
    });
  };
  if (!subscriberMode(env) || connection?.readyState !== 1 ||
      connection.name !== env.STUDIO_META_PLATFORM_DB || connection.db?.databaseName !== connection.name) deny();
  const options = connection.getClient()?.options;
  if (options?.tls !== true || options.tlsInsecure || options.tlsAllowInvalidCertificates ||
      options.tlsAllowInvalidHostnames || options.rejectUnauthorized === false) deny();
  const hello = await connection.db.admin().command({ hello: 1 });
  if (!hello?.isWritablePrimary || !hello.setName || !(hello.logicalSessionTimeoutMinutes > 0)) deny();
}

module.exports = { subscriberMode, verifySubscriberDatabase };
