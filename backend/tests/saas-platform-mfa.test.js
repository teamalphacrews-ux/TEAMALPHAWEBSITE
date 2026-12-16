const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { createSocialAuth, digest } = require('../saas/socialAuth');
const { createPlatformAuth } = require('../saas/platformAuth');

// Small in-memory store for the OAuth and platform session records only.
// Each atomic update returns a snapshot, even for simultaneous completions.
function store() {
  const rows = [];
  const find = filter => rows.find(row => Object.entries(filter).every(([key, value]) =>
    value?.$gt !== undefined ? row[key] > value.$gt : row[key] === value));
  const result = row => {
    const snapshot = structuredClone(row);
    return { select() { return snapshot; }, then(resolve) { resolve(snapshot); } };
  };
  function update(filter, changes) {
    const row = find(filter);
    if (row) {
      Object.assign(row, changes.$set);
      for (const key of Object.keys(changes.$unset || {})) delete row[key];
      for (const [key, by] of Object.entries(changes.$inc || {})) row[key] += by;
    }
    return row;
  }
  return {
    rows,
    create(data) { rows.push({ _id: randomBytes(12).toString('hex'), ...data }); },
    findOne: filter => result(find(filter)),
    findOneAndUpdate: (filter, changes) => result(update(filter, changes)),
    updateOne: (filter, changes) => ({ modifiedCount: +Boolean(update(filter, changes)) }),
    deleteOne(filter) {
      const i = rows.indexOf(find(filter));
      return { deletedCount: i < 0 ? 0 : rows.splice(i, 1).length };
    },
  };
}

function fixture(profile = {}) {
  const env = {
    NODE_ENV: 'test', SAAS_ENABLED: 'true', SAAS_SIGNUP_ENABLED: 'false', FRONTEND_URL: 'https://studio.example.test',
    SAAS_PLATFORM_ADMIN_EMAIL: 'operator@example.test', JWT_SECRET: randomBytes(32).toString('hex'),
    SAAS_GOOGLE_CLIENT_ID: 'fixture.apps.googleusercontent.com', SAAS_GOOGLE_CLIENT_SECRET: 'test-only',
    SAAS_GOOGLE_REDIRECT_URI: 'https://api.example.test/api/saas/oauth/google/callback',
    SAAS_RECOVERY_SMTP_HOST: 'smtp.example.test', SAAS_RECOVERY_SMTP_USER: 'test',
    SAAS_RECOVERY_SMTP_PASS: 'test-only', SAAS_RECOVERY_FROM: 'sender@example.test',
  };
  const models = { OAuthFlow: store(), PlatformSession: store() };
  const sent = [];
  let time = Date.now();
  const now = () => time;
  // Mock provider exchange, verification and email delivery. No external calls.
  const social = createSocialAuth({
    env, models, now, service: {},
    fetchImpl: async () => Response.json({ id_token: 'fixture' }),
    verifyIdToken: async () => ({ subject: 'operator-id', email: env.SAAS_PLATFORM_ADMIN_EMAIL, ...profile }),
  });
  const platform = createPlatformAuth({
    env, models, now, social,
    send: async (_settings, address, message) => {
      assert.equal(address, env.SAAS_PLATFORM_ADMIN_EMAIL);
      sent.push(message.text.match(/\b\d{6}\b/)[0]);
    },
  });
  async function begin(studio = false) {
    const { authorizationUrl, browserProof } = studio ? await social.start('google', 'login') : await platform.start();
    const state = new URL(authorizationUrl).searchParams.get('state');
    const { ticket, redirect } = await social.callback('google', { state, code: 'fixture' });
    assert.equal(redirect, env.FRONTEND_URL + (studio ? '/studio-os/auth/callback' : '/platform') + '#ticket=' + ticket);
    return { ticket, browserProof };
  }
  return { env, models, platform, social, begin, sent, advance: ms => { time += ms; } };
}
const wrong = code => code === '000000' ? '000001' : '000000';

test('platform and workspace Google tickets are distinct even for the same user', async () => {
  const { begin, social, platform, sent, models } = fixture({ hostedDomain: 'example.test' });
  await assert.rejects(social.start('google', 'platform'), { status: 400 });
  await assert.rejects(platform.complete(await begin(true)), { status: 401 });
  const proof = await begin();
  await assert.rejects(social.complete(proof, {}), { status: 401 });
  const { token } = await platform.complete(proof);
  assert.equal(sent.length, 0);
  assert.equal(models.PlatformSession.rows[0]._id, digest(token));
  await assert.rejects(platform.complete(proof), { status: 401 });
});

test('unlisted Google identity is denied before sending codes or creating sessions', async () => {
  const { begin, platform, models, sent } = fixture({ email: 'another@example.test', hostedDomain: 'example.test' });
  const proof = await begin();
  await assert.rejects(platform.complete({ ...proof, email: 'operator@example.test' }), { status: 403 });
  assert.equal(sent.length, 0);
  assert.equal(models.PlatformSession.rows.length, 0);
  await assert.rejects(platform.complete(proof), { status: 401 });
});

test('mailbox challenge requires browser proof, verifies once and supports logout', async () => {
  const { begin, platform, models, sent } = fixture({ hostedDomain: 'other.test' });
  const proof = await begin();
  await assert.rejects(platform.complete({ ...proof, browserProof: 'a'.repeat(64) }), { status: 401 });
  assert.deepEqual(await platform.complete(proof), { needsCode: true });
  assert.equal(sent.length, 1);
  const code = sent[0];
  assert.equal(models.PlatformSession.rows.length, 0);
  await assert.rejects(platform.complete(proof), { status: 401 });
  await assert.rejects(platform.complete({ ...proof, code: 'bad' }), { status: 400 });
  await assert.rejects(platform.complete({ ...proof, code: wrong(code) }), { status: 400 });
  const attempts = await Promise.allSettled([1, 2].map(() => platform.complete({ ...proof, code })));
  assert.equal(attempts.filter(a => a.status === 'fulfilled').length, 1);
  assert.equal(attempts.find(a => a.status === 'rejected').reason.status, 401);
  assert.equal(models.PlatformSession.rows.length, 1);
  const header = 'Bearer ' + attempts.find(a => a.status === 'fulfilled').value.token;
  const session = await platform.authenticate(header);
  assert.equal(session.actorId, digest('google:operator-id'));
  await platform.logout(session);
  await assert.rejects(platform.authenticate(header), { status: 401 });
});

test('expired, exhausted or unavailable mailbox verification cannot issue a session', async () => {
  const { begin, platform, env, models, sent, advance } = fixture();
  const proof = await begin();
  await platform.complete(proof);
  for (let i = 1; i <= 5; i++)
    await assert.rejects(platform.complete({ ...proof, code: wrong(sent[0]) }), { status: i === 5 ? 401 : 400 });
  await assert.rejects(platform.complete({ ...proof, code: sent[0] }), { status: 401 });
  const next = await begin();
  await platform.complete(next);
  advance(11 * 60_000);
  await assert.rejects(platform.complete({ ...next, code: sent[1] }), { status: 401 });
  env.SAAS_EMAIL_CODE_ENABLED = 'false';
  await assert.rejects(platform.complete(await begin()), { status: 503 });
  assert.equal(sent.length, 2);
  assert.equal(models.PlatformSession.rows.length, 0);
});
