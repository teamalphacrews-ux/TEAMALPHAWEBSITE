'use strict';

const { randomBytes } = require('node:crypto');

// Reserved .invalid hosts, disposable key material and fake Graph responses only.
function subscriberEnv(overrides = {}) {
  const secret = () => randomBytes(32).toString('hex');
  return {
    NODE_ENV: 'production', SAAS_ENABLED: 'true', STUDIO_META_ENABLED: 'true',
    STUDIO_META_ROLLOUT: 'subscribers', STUDIO_META_REVIEWED_APP_ID: '1811603889901647',
    STUDIO_META_APP_ID: '1811603889901647', STUDIO_META_CONFIG_ID: '9922891',
    STUDIO_META_PROVIDER_PORTFOLIO_ID: '90125001',
    STUDIO_META_APP_SECRET: secret(), STUDIO_META_VERIFY_TOKEN: secret(),
    STUDIO_META_KEY_ID: 'first', STUDIO_META_KEYS: JSON.stringify({ first: randomBytes(32).toString('base64') }),
    STUDIO_META_SIGNUP_VERSION: 'v5', STUDIO_META_GRAPH_ENABLED: 'true',
    STUDIO_META_SIGNUP_ENABLED: 'true', STUDIO_META_COEXISTENCE_ENABLED: 'true',
    STUDIO_META_CALLBACK_VERIFIED: 'true', STUDIO_META_SEND_ENABLED: 'false', STUDIO_META_PLATFORM_DB: 'fixture_platform',
    MONGO_URI: 'mongodb+srv://db.invalid/fixture_platform',
    FRONTEND_URL: 'https://studio.invalid', API_PUBLIC_URL: 'https://api.invalid',
    JWT_SECRET: secret(), ...overrides,
  };
}

module.exports = { subscriberEnv };
