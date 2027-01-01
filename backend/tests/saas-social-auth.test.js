const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const { createSocialAuth, createIdTokenVerifier, providerConfig, publicProviderStatus, digest } = require('../saas/socialAuth');
const { RegistrationPolicy, RegistrationRequest } = require('../saas/registrationPolicy');
// This OAuth fixture has no database. Model the default registry state here,
// leaving policy and approval integration to saas-registration-policy.test.js.
test.beforeEach(t => {
  t.mock.method(RegistrationPolicy, 'findById', () => ({ lean: async () => null }));
  t.mock.method(RegistrationRequest, 'findOne', () => ({ lean: async () => null }));
});
const time = Date.parse('2026-10-26T12:00:00.000Z');
const clientId = 'studio-test.apps.googleusercontent.com';
const env = { NODE_ENV: 'test', SAAS_ENABLED: 'true', SAAS_SIGNUP_ENABLED: 'true', FRONTEND_URL: 'https://studio.example.com', SAAS_GOOGLE_CLIENT_ID: clientId, SAAS_GOOGLE_CLIENT_SECRET: 'test-only-provider-secret', SAAS_GOOGLE_REDIRECT_URI: 'https://api.example.com/api/saas/oauth/google/callback' };
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', alg: 'RS256', use: 'sig' };
const jsonResponse = data => ({ ok: true, headers: { get: () => null }, text: async () => JSON.stringify(data) });
function token(overrides = {}, options = {}) {
  return jwt.sign({ iss: 'https://accounts.google.com', aud: clientId, sub: 'provider-person-1', email: 'owner@example.com', email_verified: true, nonce: 'nonce-for-test', iat: time / 1000, exp: time / 1000 + 3600, ...overrides }, options.key || privateKey, { algorithm: options.algorithm || 'RS256', keyid: options.kid || 'test-key' });
}
const verification = { clientId, nonceHash: digest('nonce-for-test') };
test('social providers fail closed without gates, exact callbacks and valid Apple HTTPS/key configuration', () => {
  assert.deepEqual(publicProviderStatus({}), { google: { enabled: false }, apple: { enabled: false } });
  assert.equal(publicProviderStatus(env).google.enabled, true);
  assert.equal(providerConfig('unknown', env), null);
  assert.equal(providerConfig('google', { ...env, SAAS_GOOGLE_REDIRECT_URI: 'https://evil.test/different' }), null);
  assert.equal(providerConfig('google', { ...env, FRONTEND_URL: 'https://user:pass@studio.example.com' }), null);
  const appleKey = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  const apple = { ...env, SAAS_APPLE_CLIENT_ID: 'com.example.studio.web', SAAS_APPLE_TEAM_ID: 'ABCDEFGHIJ', SAAS_APPLE_KEY_ID: '0123456789', SAAS_APPLE_PRIVATE_KEY: appleKey, SAAS_APPLE_REDIRECT_URI: 'https://api.example.com/api/saas/oauth/apple/callback' };
  assert.equal(publicProviderStatus(apple).apple.enabled, true);
  assert.equal(providerConfig('apple', { ...apple, SAAS_APPLE_REDIRECT_URI: 'https://127.0.0.1/api/saas/oauth/apple/callback' }), null);
  assert.equal(providerConfig('apple', { ...apple, SAAS_APPLE_REDIRECT_URI: 'http://localhost/api/saas/oauth/apple/callback' }), null);
  assert.equal(providerConfig('apple', { ...apple, SAAS_APPLE_PRIVATE_KEY: 'not a private key' }), null);
});
test('actual signed Google and Apple tokens validate only trusted claims and verified email', async () => {
  let requests = 0;
  const verify = createIdTokenVerifier({ now: () => time, fetchImpl: async url => { assert.ok(['https://www.googleapis.com/oauth2/v3/certs', 'https://appleid.apple.com/auth/keys'].includes(url)); requests++; return jsonResponse({ keys: [jwk] }); } });
  const profile = await verify('google', token({ given_name: 'Asha', family_name: 'Rao' }), verification);
  assert.deepEqual(profile, { subject: 'provider-person-1', email: 'owner@example.com', firstName: 'Asha', lastName: 'Rao' });
  assert.equal((await verify('apple', token({ iss: 'https://appleid.apple.com', email_verified: 'true' }), verification)).subject, profile.subject);
  for (const claims of [
    { iss: 'https://evil.test' }, { aud: 'another-client' }, { aud: [clientId, 'other'] }, { azp: 'other' },
    { exp: time / 1000 - 1 }, { iat: time / 1000 + 120 }, { iat: time / 1000 - 800 },
    { nonce: 'wrong' }, { nonce: undefined }, { email_verified: 'false' }, { email_verified: false },
    { email: 'not-an-email' }, { sub: '' },
  ]) await assert.rejects(verify('google', token(claims), verification), error => error.status === 401);
  assert.equal(requests, 2, 'JWKS cache is bounded and reused for known signing keys');
});
test('wrong signatures, unknown signing keys and algorithm substitution are rejected', async () => {
  const verify = createIdTokenVerifier({ now: () => time, fetchImpl: async () => jsonResponse({ keys: [jwk] }) });
  const rogue = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  await assert.rejects(verify('google', token({}, { key: rogue }), verification), error => error.status === 401);
  await assert.rejects(verify('google', token({}, { kid: 'unknown-key' }), verification), error => error.status === 401);
  await assert.rejects(verify('google', token({}, { key: 'test-only-hmac', algorithm: 'HS256' }), verification), error => error.status === 401);
});

const copy = value => value == null ? value : structuredClone(value);
function matches(row, filter) {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === '$or') return expected.some(item => matches(row, item));
    const actual = row[key];
    if (expected && typeof expected === 'object' && !(expected instanceof Date)) {
      if ('$exists' in expected) return (actual !== undefined) === expected.$exists;
      if ('$gt' in expected) return actual > expected.$gt;
      if ('$lte' in expected) return actual <= expected.$lte;
    }
    return String(actual) === String(expected);
  });
}
function update(row, changes) { Object.assign(row, copy(changes.$set || {})); Object.keys(changes.$unset || {}).forEach(key => delete row[key]); }
function query(value) { return { select() { return this; }, sort() { return this; }, then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); } }; }
function store(seed = []) {
  const rows = copy(seed);
  return { rows,
    create: async data => {
      if (data.email && rows.some(row => row.email === data.email || (data.oauthProvider && row.oauthProvider === data.oauthProvider && row.oauthSubject === data.oauthSubject))) throw Object.assign(new Error('Duplicate'), { code: 11000 });
      const row = { _id: 'record-' + rows.length, state: 'active', ...copy(data) }; rows.push(row); return copy(row);
    },
    find: filter => query(rows.filter(row => matches(row, filter)).map(copy)),
    findOne: filter => query(copy(rows.find(row => matches(row, filter)) || null)),
    exists: async filter => rows.some(row => matches(row, filter)),
    findOneAndUpdate: (filter, changes) => { const row = rows.find(row => matches(row, filter)); if (row) update(row, changes); return query(copy(row || null)); },
    updateOne: async (filter, changes) => { const row = rows.find(row => matches(row, filter)); if (row) update(row, changes); return { modifiedCount: Number(Boolean(row)) }; },
  };
}
function fixture({ environment = env, account, member = false, verifyFailure = false } = {}) {
  let clock = time, sequence = 0, provisions = 0, sessions = 0;
  const models = { OAuthFlow: store(), Account: store(account ? [account] : []), Membership: store(member ? [{ _id: 'member-1', accountId: account._id, workspaceId: 'workspace-1', state: 'active', role: 'owner' }] : []), Workspace: store(member ? [{ _id: 'workspace-1', state: 'active' }] : []) };
  const authenticatedAt = [];
  const service = {
    text(value, field) { if (typeof value !== 'string' || !value.trim()) throw Object.assign(new Error('Enter ' + field), { status: 400 }); return value.trim(); },
    async provisionWorkspace(person, name) { provisions++; await Promise.resolve(); const workspace = await models.Workspace.create({ name }); const membership = await models.Membership.create({ accountId: person._id, workspaceId: workspace._id, role: 'owner' }); return { workspace, membership }; },
    async issueSession(person, workspace, _membership, _req, proof) {
      sessions++;
      authenticatedAt.push(proof?.accountAuthenticatedAt);
      return { token: 'test-session', user: { role: 'admin', email: person.email, workspace: { id: workspace._id } } };
    },
  };
  const calls = [];
  const auth = createSocialAuth({ models, service, env: environment, now: () => clock, tokenFactory: () => (++sequence).toString(16).padStart(64, '0'), fetchImpl: async (url, options) => { calls.push({ url, options }); return jsonResponse({ id_token: 'provider-token-never-stored', access_token: 'not-retained', refresh_token: 'not-retained' }); }, verifyIdToken: async (_provider, _token, verification) => { assert.match(verification.nonceHash, /^[a-f\d]{64}$/); if (verifyFailure) throw Object.assign(new Error('Identity verification failed.'), { status: 401 }); return { subject: 'provider-person-1', email: 'owner@example.com', firstName: 'Asha', lastName: '' }; } });
  return { auth, models, calls, service, authenticatedAt, advance: ms => { clock += ms; }, counts: () => ({ provisions, sessions }) };
}
async function ready(f) {
  const started = await f.auth.start('google', 'signup');
  const state = new URL(started.authorizationUrl).searchParams.get('state');
  const finished = await f.auth.callback('google', { state, code: 'authorization-code' });
  return { started, finished, body: { ticket: finished.ticket, browserProof: started.browserProof } };
}

const testerEmail = 'studio.tester@gmail.com';
const privateSettings = { ...env, SAAS_SIGNUP_ENABLED: 'false', SAAS_GOOGLE_TESTER_EMAIL: '  Studio.Tester@GMAIL.COM  ' };
function signedLoginFixture({ environment = privateSettings, claims = {}, account, member } = {}) {
  const f = fixture({ environment, account, member });
  let nonce;
  const auth = createSocialAuth({
    models: f.models, service: f.service, env: environment, now: () => time,
    fetchImpl: async url => {
      if (url === 'https://www.googleapis.com/oauth2/v3/certs' || url === 'https://appleid.apple.com/auth/keys') return jsonResponse({ keys: [jwk] });
      assert.ok(['https://oauth2.googleapis.com/token', 'https://appleid.apple.com/auth/token'].includes(url));
      const appleClaims = url.includes('appleid.apple.com') ? { iss: 'https://appleid.apple.com', aud: environment.SAAS_APPLE_CLIENT_ID } : {};
      return jsonResponse({ id_token: token({ nonce, email: testerEmail, given_name: 'Asha', ...appleClaims, ...claims }) });
    },
  });
  async function authorize(provider = 'google', purpose = 'login') {
    const started = await auth.start(provider, purpose);
    const params = new URL(started.authorizationUrl).searchParams;
    nonce = params.get('nonce');
    const { ticket } = await auth.callback(provider, { state: params.get('state'), code: 'provider-code' });
    return { ticket, browserProof: started.browserProof };
  }
  return { ...f, auth, authorize };
}
test('Google-only public registration provisions a verified address and keeps returning sign-in', async () => {
  const environment = { ...env, SAAS_SIGNUP_ENABLED: 'google' };
  const f = signedLoginFixture({ environment, claims: { email: 'public@example.test' } });
  const ticket = await f.authorize('google', 'signup');
  const setup = await f.auth.complete(ticket, {});
  assert.equal(setup.needsWorkspace, true);
  assert.equal(setup.profile.email, 'public@example.test');
  const first = await f.auth.complete({ ...ticket, studioName: 'Light Studio' }, {});
  assert.equal(first.user.email, setup.profile.email);
  environment.SAAS_SIGNUP_ENABLED = 'false';
  const again = await f.auth.complete(await f.authorize(), {});
  assert.equal(again.user.workspace.id, first.user.workspace.id);
  assert.deepEqual(f.counts(), { provisions: 1, sessions: 2 });
});
test('Google-only signup blocks other providers, outstanding tickets and first-time non-Google login', async () => {
  const environment = { ...env, SAAS_APPLE_CLIENT_ID: 'com.example.studio.web', SAAS_APPLE_TEAM_ID: 'ABCDEFGHIJ',
    SAAS_APPLE_KEY_ID: '0123456789', SAAS_APPLE_REDIRECT_URI: 'https://api.example.com/api/saas/oauth/apple/callback',
    SAAS_APPLE_PRIVATE_KEY: crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' }) };
  const f = signedLoginFixture({ environment });
  const earlier = await f.authorize('apple', 'signup');
  environment.SAAS_SIGNUP_ENABLED = 'google';
  await assert.rejects(f.auth.start('apple', 'signup'), { status: 503 });
  await assert.rejects(f.auth.complete(earlier, {}), { status: 403 });
  const login = await f.authorize('apple', 'login');
  await assert.rejects(f.auth.complete(login, {}), { status: 403 });
  assert.deepEqual(f.counts(), { provisions: 0, sessions: 0 });
});
test('private Google login provisions one first studio for the configured verified Gmail, then reuses it', async () => {
  const f = signedLoginFixture({ claims: { email: 'Studio.Tester@Gmail.com' } });
  const body = await f.authorize();
  const setup = await f.auth.complete(body, {});
  assert.equal(setup.needsWorkspace, true);
  assert.equal(setup.profile.email, testerEmail);
  assert.deepEqual(f.counts(), { provisions: 0, sessions: 0 });
  const first = await f.auth.complete({ ...body, studioName: 'Private Studio', accountAuthenticatedAt: time + 3600000 }, {});
  assert.equal(first.user.email, testerEmail);
  assert.equal(f.models.Membership.rows[0].role, 'owner');
  const repeat = await f.auth.complete(await f.authorize(), {});
  assert.equal(repeat.user.workspace.id, first.user.workspace.id);
  assert.deepEqual(f.counts(), { provisions: 1, sessions: 2 });
  assert.deepEqual(f.authenticatedAt, [time, time]);
});
test('closed registration checks the exact Google-verified Gmail and rejects unrelated sign-in methods', async () => {
  const appleKey = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  const apple = { ...privateSettings, SAAS_APPLE_CLIENT_ID: 'com.example.studio.web', SAAS_APPLE_TEAM_ID: 'ABCDEFGHIJ', SAAS_APPLE_KEY_ID: '0123456789', SAAS_APPLE_PRIVATE_KEY: appleKey, SAAS_APPLE_REDIRECT_URI: 'https://api.example.com/api/saas/oauth/apple/callback' };
  for (const [address, configuredEmail, provider] of [
    ['other@gmail.com', testerEmail, 'google'],
    ['studio.tester+alias@gmail.com', testerEmail, 'google'],
    ['owner@example.com', 'owner@example.com', 'google'],
    [testerEmail, '', 'google'],
    [testerEmail, testerEmail + ',other@gmail.com', 'google'],
    [testerEmail, testerEmail, 'apple'],
  ]) {
    const f = signedLoginFixture({ environment: { ...apple, SAAS_GOOGLE_TESTER_EMAIL: configuredEmail }, claims: { email: address } });
    const body = await f.authorize(provider);
    await assert.rejects(f.auth.complete({ ...body, email: testerEmail, studioName: 'Private Studio' }, {}), { status: 403 });
    assert.equal(f.models.Account.rows.length, 0);
    assert.deepEqual(f.counts(), { provisions: 0, sessions: 0 });
  }
  const unverified = signedLoginFixture({ claims: { email_verified: false } });
  await assert.rejects(unverified.authorize(), { status: 401 });
  assert.deepEqual(unverified.counts(), { provisions: 0, sessions: 0 });
});
test('private first-studio access preserves removed memberships, suspended studios and password accounts', async () => {
  const account = { _id: 'previous-owner', state: 'active', email: testerEmail, oauthProvider: 'google', oauthSubject: 'provider-person-1' };
  for (const [memberState, studioState] of [['removed', 'active'], ['active', 'suspended']]) {
    const f = signedLoginFixture({ account, member: true });
    f.models.Membership.rows[0].state = memberState;
    f.models.Workspace.rows[0].state = studioState;
    await assert.rejects(f.auth.complete({ ...await f.authorize(), studioName: 'Another Studio' }, {}), { status: 403 });
    assert.deepEqual(f.counts(), { provisions: 0, sessions: 0 });
  }
  const password = signedLoginFixture({ account: { _id: 'password-owner', state: 'active', email: testerEmail } });
  await assert.rejects(password.auth.complete(await password.authorize(), {}), { status: 409 });
  assert.deepEqual(password.counts(), { provisions: 0, sessions: 0 });
});
test('private onboarding keeps signup closed even for the configured address and old signup flows', async () => {
  const environment = { ...privateSettings, SAAS_SIGNUP_ENABLED: 'true' };
  const f = signedLoginFixture({ environment });
  const earlierSignup = await f.authorize('google', 'signup');
  environment.SAAS_SIGNUP_ENABLED = 'false';
  await assert.rejects(f.auth.start('google', 'signup'), { status: 503 });
  await assert.rejects(f.auth.complete(earlierSignup, {}), { status: 403 });
});
function signupRouter(t, environment) {
  for (const key of Object.keys(environment)) {
    const previous = process.env[key];
    process.env[key] = environment[key];
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  const router = require('../saas/routes');
  function request(method, url, body) {
    return new Promise((resolve, reject) => {
      const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(data) { resolve({ status: this.statusCode, data }); } };
      router.handle({ method, url, body, headers: {}, socket: { remoteAddress: '127.0.0.1' } }, res, error => reject(error || new Error('No response')));
    });
  }
  return request;
}
test('Google-only mode requires configuration and refuses direct password registration', async t => {
  const request = signupRouter(t, { ...env, SAAS_SIGNUP_ENABLED: 'google' });
  const { data } = await request('GET', '/config');
  assert.equal(data.enabled, true);
  assert.equal(data.signupMode, 'google');
  assert.equal(data.oauth.google.enabled, true);
  const signup = await request('POST', '/signup', { email: 'public@example.test', studioName: 'Sample' });
  assert.equal(signup.status, 403);
  assert.match(signup.data.msg, /Google/);
  process.env.SAAS_GOOGLE_CLIENT_SECRET = '';
  const unavailable = await request('GET', '/config');
  assert.equal(unavailable.data.enabled, false);
  assert.equal(unavailable.data.signupMode, 'closed');
  assert.equal(unavailable.data.authEnabled, true);
  assert.equal((await request('POST', '/signup', {})).status, 503);
});
test('closed mode keeps the private tester out of public configuration', async t => {
  const request = signupRouter(t, privateSettings);
  const config = await request('GET', '/config');
  assert.equal(config.data.enabled, false);
  assert.equal(JSON.stringify(config.data).toLowerCase().includes(testerEmail), false);
  const signup = await request('POST', '/signup', { email: testerEmail, studioName: 'Private Studio' });
  assert.equal(signup.status, 503);
  assert.match(signup.data.msg, /registration|invite-only/i);
});
test('start binds state, nonce, browser proof and S256 PKCE without requesting Gmail/Calendar scopes', async () => {
  const f = fixture(), started = await f.auth.start('google', 'signup'), url = new URL(started.authorizationUrl), flow = f.models.OAuthFlow.rows[0];
  assert.equal(url.origin, 'https://accounts.google.com'); assert.equal(url.searchParams.get('scope'), 'openid email profile');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('code_challenge'), crypto.createHash('sha256').update(flow.pkceVerifier).digest('base64url'));
  assert.equal(flow.stateHash, digest(url.searchParams.get('state'))); assert.equal(flow.proofHash, digest(started.browserProof));
  assert.equal(flow.nonceHash, digest(url.searchParams.get('nonce'))); assert.ok(flow.expiresAt > time);
  assert.equal(JSON.stringify(flow).includes(started.browserProof), false);
});
function googleRoutes(f) {
  const router = require('../saas/socialRoutes').createSocialRouter({ social: f.auth, env });
  // Exercise Express routing and redirects with synthetic provider responses only.
  const request = (method, url, data) => new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      set() { return this; },
      status(code) { this.statusCode = code; return this; },
      json(body) { resolve({ status: this.statusCode, body }); },
      redirect(status, location) { resolve({ status, location }); },
    };
    router.handle({ method, url, headers: {}, [method === 'GET' ? 'query' : 'body']: data }, res,
      error => reject(error || new Error('No OAuth route matched')));
  });
  return {
    start: body => request('POST', '/google/start', body),
    callback: query => request('GET', '/google/callback', query),
    complete: body => request('POST', '/complete', body),
  };
}
const iosCallback = 'com.studioxos.mobile.beta://oauth/google';
test('iOS Google login keeps the registered Google redirect and hands back only a proof-bound single-use ticket', async () => {
  const f = fixture({ account: { _id: 'existing', email: 'owner@example.com', state: 'active', oauthProvider: 'google', oauthSubject: 'provider-person-1' }, member: true });
  const api = googleRoutes(f);
  const { body } = await api.start({ purpose: 'login', channel: 'ios', redirect_uri: 'https://other.example.test/' });
  assert.equal(body.channel, 'ios');
  const url = new URL(body.authorizationUrl), flow = f.models.OAuthFlow.rows[0];
  assert.equal(flow.channel, 'ios');
  const { OAuthFlow } = require('../saas/models');
  assert.equal(new OAuthFlow(flow).channel, 'ios', 'the persistence schema retains the server-selected channel');
  assert.equal(flow.status, 'pending');
  assert.equal(url.searchParams.get('redirect_uri'), env.SAAS_GOOGLE_REDIRECT_URI);
  assert.equal(url.searchParams.get('scope'), 'openid email profile');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('code_challenge'), crypto.createHash('sha256').update(flow.pkceVerifier).digest('base64url'));
  assert.equal(flow.nonceHash, digest(url.searchParams.get('nonce')));
  const state = url.searchParams.get('state');
  const result = await api.callback({ state, code: 'test-code', channel: 'web', redirect: 'other://untrusted' });
  assert.equal(result.status, 303);
  const ticket = new URLSearchParams(new URL(result.location).hash.slice(1)).get('ticket');
  assert.match(ticket, /^[a-f0-9]{64}$/);
  assert.equal(result.location, iosCallback + '#ticket=' + ticket);
  assert.equal(new URLSearchParams(f.calls[0].options.body).get('redirect_uri'), env.SAAS_GOOGLE_REDIRECT_URI);
  assert.equal((await api.callback({ state, code: 'replay', channel: 'ios' })).location, env.FRONTEND_URL + '/studio-os/auth/callback#error=expired');
  assert.equal(f.calls.length, 1);
  assert.equal((await api.complete({ ticket, browserProof: 'f'.repeat(64) })).status, 401);
  const proof = { ticket, browserProof: body.browserProof };
  assert.equal((await api.complete(proof)).body.user.workspace.id, 'workspace-1');
  assert.equal((await api.complete(proof)).status, 401);
  assert.deepEqual(f.counts(), { provisions: 0, sessions: 1 });
});
test('only an identified iOS Google login returns fixed app errors, without reflecting provider details', async () => {
  const f = fixture({ verifyFailure: true }), api = googleRoutes(f);
  for (const [input, expected] of [[{ error: 'access_denied', error_description: 'raw detail' }, 'cancelled'], [{ code: 'bad-code' }, 'verification_failed']]) {
    const { body } = await api.start({ purpose: 'login', channel: 'ios' });
    const state = new URL(body.authorizationUrl).searchParams.get('state');
    assert.deepEqual(await api.callback({ state, ...input }), { status: 303, location: iosCallback + '#error=' + expected });
    assert.equal(f.models.OAuthFlow.rows.at(-1).status, 'failed');
    assert.equal((await api.callback({ state, channel: 'ios', ...input })).location, env.FRONTEND_URL + '/studio-os/auth/callback#error=expired');
  }
  const { body } = await api.start({ purpose: 'login' });
  assert.equal(Object.hasOwn(body, 'channel'), false);
  const state = new URL(body.authorizationUrl).searchParams.get('state');
  assert.equal((await api.callback({ state, channel: 'ios', error: 'cancelled' })).location, env.FRONTEND_URL + '/studio-os/auth/callback#error=cancelled');
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.counts(), { provisions: 0, sessions: 0 });
});
test('the iOS channel excludes other providers, signup, platform and arbitrary destinations', async () => {
  const f = fixture(), api = googleRoutes(f);
  for (const channel of ['other://oauth/google', ['ios'], { value: 'ios' }, null]) {
    assert.equal((await api.start({ purpose: 'login', channel })).status, 400);
  }
  await assert.rejects(f.auth.start('apple', 'login', 'ios'), { status: 400 });
  await assert.rejects(f.auth.start('google', 'signup', 'ios'), { status: 400 });
  await assert.rejects(f.auth.start('google', 'platform', 'ios'), { status: 400 });
  assert.equal(f.models.OAuthFlow.rows.length, 0);
  const { body } = await api.start({ purpose: 'login', returnURL: iosCallback });
  const state = new URL(body.authorizationUrl).searchParams.get('state');
  const callback = await api.callback({ state, code: 'test-code', channel: 'ios', returnURL: iosCallback });
  const destination = new URL(callback.location);
  assert.equal(destination.origin + destination.pathname, env.FRONTEND_URL + '/studio-os/auth/callback');
  assert.match(destination.hash, /^#ticket=[a-f0-9]{64}$/);
});
test('callback atomically consumes state, binds provider, expires and never stores provider tokens', async () => {
  const f = fixture(), { started, finished } = await ready(f), state = new URL(started.authorizationUrl).searchParams.get('state');
  assert.equal(finished.redirect, 'https://studio.example.com/studio-os/auth/callback#ticket=' + finished.ticket);
  assert.equal(f.models.OAuthFlow.rows[0].status, 'ready');
  assert.equal(f.models.OAuthFlow.rows[0].pkceVerifier, undefined);
  assert.equal(JSON.stringify(f.models.OAuthFlow.rows).includes('not-retained'), false);
  assert.equal(JSON.stringify(f.models.OAuthFlow.rows).includes('provider-token-never-stored'), false);
  assert.equal(new URLSearchParams(f.calls[0].options.body).get('grant_type'), 'authorization_code');
  await assert.rejects(f.auth.callback('google', { state, code: 'replay' }), error => error.status === 401);
  const expired = fixture(), start = await expired.auth.start('google', 'signup'); expired.advance(11 * 60000);
  await assert.rejects(expired.auth.callback('google', { state: new URL(start.authorizationUrl).searchParams.get('state'), code: 'expired' }), error => error.status === 401);
  assert.equal(expired.calls.length, 0);
});
test('failed provider verification invalidates callback state and cannot produce a ticket', async () => {
  const f = fixture({ verifyFailure: true }), started = await f.auth.start('google', 'signup');
  await assert.rejects(f.auth.callback('google', { state: new URL(started.authorizationUrl).searchParams.get('state'), code: 'code' }), error => error.status === 401);
  assert.equal(f.models.OAuthFlow.rows[0].status, 'failed'); assert.equal(f.models.OAuthFlow.rows[0].ticketHash, undefined);
});
test('Apple exchange uses ES256 client credentials and trusts token email rather than callback user JSON', async () => {
  const pair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const appleEnv = { ...env, SAAS_APPLE_CLIENT_ID: 'com.example.studio.web', SAAS_APPLE_TEAM_ID: 'ABCDEFGHIJ', SAAS_APPLE_KEY_ID: '0123456789', SAAS_APPLE_PRIVATE_KEY: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }), SAAS_APPLE_REDIRECT_URI: 'https://api.example.com/api/saas/oauth/apple/callback' };
  const f = fixture({ environment: appleEnv });
  const start = await f.auth.start('apple', 'signup'), authUrl = new URL(start.authorizationUrl);
  assert.equal(authUrl.origin, 'https://appleid.apple.com'); assert.equal(authUrl.searchParams.get('response_mode'), 'form_post');
  const callback = await f.auth.callback('apple', { state: authUrl.searchParams.get('state'), code: 'apple-code', user: JSON.stringify({ email: 'forged@example.com', name: { firstName: 'Asha\u0000', lastName: '' } }) });
  const fields = new URLSearchParams(f.calls[0].options.body);
  assert.equal(f.calls[0].url, 'https://appleid.apple.com/auth/token');
  const credential = jwt.verify(fields.get('client_secret'), pair.publicKey, { algorithms: ['ES256'], audience: 'https://appleid.apple.com', issuer: 'ABCDEFGHIJ', subject: 'com.example.studio.web', clockTimestamp: time / 1000 });
  assert.equal(credential.exp - credential.iat, 300); assert.equal(fields.has('code_verifier'), false);
  const result = await f.auth.complete({ ticket: callback.ticket, browserProof: start.browserProof }, {});
  assert.equal(result.profile.email, 'owner@example.com'); assert.equal(result.profile.firstName, 'Asha');
  const repeat = await f.auth.start('apple', 'signup');
  const repeated = await f.auth.callback('apple', { state: new URL(repeat.authorizationUrl).searchParams.get('state'), code: 'repeat-apple-code' });
  assert.equal((await f.auth.complete({ ticket: repeated.ticket, browserProof: repeat.browserProof }, {})).needsWorkspace, true, 'Missing repeat-consent name does not block onboarding');
});
test('completion requires initiating browser proof and does not accept client identity fields', async () => {
  const f = fixture(), { body } = await ready(f);
  await assert.rejects(f.auth.complete({ ...body, browserProof: 'f'.repeat(64) }, {}), error => error.status === 401);
  assert.deepEqual(await f.auth.complete({ ...body, email: 'attacker@example.com', workspaceId: 'other' }, {}), { needsWorkspace: true, profile: { email: 'owner@example.com', firstName: 'Asha', lastName: '' } });
  assert.deepEqual(f.counts(), { provisions: 0, sessions: 0 });
  const session = await f.auth.complete({ ...body, studioName: 'Sample Studio', firstName: 'Asha', lastName: '', email: 'attacker@example.com', role: 'admin' }, {});
  assert.equal(session.user.email, 'owner@example.com'); assert.deepEqual(f.counts(), { provisions: 1, sessions: 1 });
  assert.equal(f.models.Account.rows[0].oauthSubject, 'provider-person-1'); assert.match(f.models.Account.rows[0].passwordHash, /^\$2/);
  await assert.rejects(f.auth.complete(body, {}), error => error.status === 401);
});
test('same email on password or other-provider account is never linked automatically', async () => {
  for (const extra of [{}, { oauthProvider: 'apple', oauthSubject: 'apple-person' }]) {
    const f = fixture({ account: { _id: 'existing', email: 'owner@example.com', state: 'active', ...extra } }), { body } = await ready(f);
    await assert.rejects(f.auth.complete(body, {}), error => error.status === 409);
    assert.deepEqual(f.counts(), { provisions: 0, sessions: 0 });
  }
});
test('provider subject remains identity when email changes; existing users sign in with registration disabled', async () => {
  const settings = { ...env }, f = fixture({ environment: settings, account: { _id: 'existing', email: 'original@example.com', state: 'active', oauthProvider: 'google', oauthSubject: 'provider-person-1' }, member: true });
  const { body } = await ready(f); settings.SAAS_SIGNUP_ENABLED = 'false';
  assert.equal((await f.auth.complete(body, {})).user.email, 'original@example.com'); assert.equal(f.counts().provisions, 0);
  assert.ok((await f.auth.start('google', 'login')).authorizationUrl);
  await assert.rejects(f.auth.start('google', 'signup'), error => error.status === 503);
  const disabled = fixture({ environment: { ...env, SAAS_SIGNUP_ENABLED: 'false' } });
  const start = await disabled.auth.start('google', 'login'), callback = await disabled.auth.callback('google', { state: new URL(start.authorizationUrl).searchParams.get('state'), code: 'code' });
  await assert.rejects(disabled.auth.complete({ ticket: callback.ticket, browserProof: start.browserProof }, {}), error => error.status === 403);
});
test('concurrent completion and separate browser flows create only one initial studio', async () => {
  const f = fixture(), first = await ready(f), second = await ready(f), details = { studioName: 'One Studio', firstName: 'Asha' };
  const results = await Promise.allSettled([
    f.auth.complete({ ...first.body, ...details }, {}), f.auth.complete({ ...first.body, ...details }, {}), f.auth.complete({ ...second.body, ...details }, {}),
  ]);
  assert.equal(f.counts().provisions, 1); assert.equal(f.models.Account.rows.length, 1);
  assert.ok(results.some(row => row.status === 'fulfilled')); assert.ok(results.some(row => row.status === 'rejected'));
  assert.equal(f.models.Account.rows[0].socialProvisioningToken, undefined);
});
test('completion rejects expired tickets even before MongoDB TTL cleanup', async () => {
  const f = fixture(), { body } = await ready(f); f.advance(11 * 60000);
  await assert.rejects(f.auth.complete(body, {}), error => error.status === 401); assert.equal(f.counts().sessions, 0);
});
test('disabled social accounts cannot issue sessions or create another studio', async () => {
  const f = fixture({ account: { _id: 'disabled', email: 'owner@example.com', state: 'disabled', oauthProvider: 'google', oauthSubject: 'provider-person-1' }, member: true }), { body } = await ready(f);
  await assert.rejects(f.auth.complete(body, {}), error => error.status === 403); assert.deepEqual(f.counts(), { provisions: 0, sessions: 0 });
});
test('OAuth flow metadata remains in the global identity database, never a studio database', async () => {
  const { Mongoose } = require('mongoose');
  const mongoose = new Mongoose();
  const { installTenantModels } = require('../saas/tenantModels');
  const { runInWorkspace } = require('../saas/tenantContext');
  const installation = installTenantModels(mongoose);
  const flow = mongoose.connection.model('SaaSOAuthFlow', new mongoose.Schema({ stateHash: String }));
  const workspace = { _id: 'a'.repeat(24), databaseName: 'studio_' + 'a'.repeat(24) };
  await runInWorkspace(workspace, async () => {
    assert.equal(mongoose.model('SaaSOAuthFlow'), flow);
    const connection = mongoose.connection.useDb(workspace.databaseName, { useCache: true });
    installation.ensureWorkspaceModels(connection);
    assert.equal(connection.models.SaaSOAuthFlow, undefined);
    assert.equal(flow.findOne().model.db, mongoose.connection);
  });
});
