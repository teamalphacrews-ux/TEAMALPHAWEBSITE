const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, createHash } = require('node:crypto');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const mongoose = require('mongoose');
const gate = require('../services/studioArchiveGate');
require('../saas/tenantModels').installTenantModels(mongoose);
gate.installWriteFence(mongoose);
const { createPasswordRecovery } = require('../saas/passwordRecovery');
const env = {
  NODE_ENV: 'production', SAAS_ENABLED: 'true', FRONTEND_URL: 'https://studio.example.test',
  SAAS_RECOVERY_SMTP_HOST: 'mailer.example.test', SAAS_RECOVERY_SMTP_PORT: '2525',
  SAAS_RECOVERY_SMTP_USER: 'fixture', SAAS_RECOVERY_SMTP_PASS: 'server-only-fixture',
  SAAS_RECOVERY_FROM: 'security@example.test',
};
const email = 'owner+studio@example.test';
const hash = token => createHash('sha256').update(token).digest('hex');

test('recovery requires a dedicated sender and trusted origin, never legacy or user-supplied mail routing', async () => {
  for (const change of [
    { SAAS_ENABLED: 'false' }, { FRONTEND_URL: 'https://user:pass@example.test' },
    { FRONTEND_URL: 'http://studio.example.test' }, { SAAS_RECOVERY_SMTP_PORT: '0' },
    { SAAS_RECOVERY_FROM: 'one@example.test,two@example.test' },
    { SAAS_RECOVERY_SMTP_USER: '', SMTP_USER: 'legacy@example.test', EMAIL_USER: 'legacy@example.test' },
  ]) {
    const recovery = createPasswordRecovery({ env: { ...env, ...change } });
    assert.equal(recovery.available(), false);
    await assert.rejects(recovery.request({ body: { email } }), { status: 503 });
    await assert.rejects(recovery.reset({ body: {} }), { status: 503 });
  }
  const recovery = createPasswordRecovery({ env });
  for (const email of ['x,other@example.test', 'user@example.test\r\nBcc:other@example.test', 'name<a@example.test>', {}, null]) {
    await assert.rejects(recovery.request({ body: { email } }), { status: 400 });
  }
  for (const token of ['a'.repeat(63), ['a'.repeat(64)], { $ne: '' }]) {
    await assert.rejects(recovery.reset({ body: { token } }), { status: 410 });
  }
});

test('provider failure has the same response, clears only its own token and logs no secrets', async t => {
  let accepted, digest, issuedToken, cleanup;
  const warnings = [];
  t.mock.method(console, 'warn', (...args) => warnings.push(args));
  const recovery = createPasswordRecovery({ env, Account: {
    async findOneAndUpdate(_filter, update) {
      assert.equal(accepted, true, 'respond before looking up the account');
      digest = update.$set.resetTokenHash;
      return { _id: 'owner', email };
    },
    async updateOne(filter, update) { cleanup = { filter, update }; },
  }, send: async (_config, recipient, link) => {
    issuedToken = new URL(link).hash.slice(7);
    throw new Error(recipient + ' ' + link + ' ' + env.SAAS_RECOVERY_SMTP_PASS);
  } });
  await recovery.request({ body: { email } }, {
    status(code) { assert.equal(code, 202); return this; },
    json(data) { assert.deepEqual(data, { accepted: true }); accepted = true; },
  });
  assert.equal(digest, hash(issuedToken));
  assert.deepEqual(cleanup.filter, { _id: 'owner', resetTokenHash: digest });
  assert.deepEqual(cleanup.update, { $unset: { resetTokenHash: 1, resetExpiresAt: 1 } });
  assert.equal(warnings.length, 1);
  for (const secret of [email, digest, issuedToken, env.SAAS_RECOVERY_SMTP_PASS]) assert.ok(!JSON.stringify(warnings).includes(secret));
});

test('commercial recovery is single-use, resists concurrent requests and invalidates only the owner across studios', {
  skip: !process.env.STUDIO_AUDIT_MONGO_PORT && 'Requires a disposable local Mongo replica set',
}, async t => {
  const port = Number(process.env.STUDIO_AUDIT_MONGO_PORT);
  assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
  const database = 'audit_account_recovery_' + randomBytes(10).toString('hex');
  Object.assign(process.env, env, {
    JWT_SECRET: randomBytes(32).toString('hex'), SAAS_SIGNUP_ENABLED: 'true',
    SAAS_GOOGLE_CLIENT_ID: 'test.apps.googleusercontent.com', SAAS_GOOGLE_CLIENT_SECRET: 'test-only',
    SAAS_GOOGLE_REDIRECT_URI: 'https://api.example.test/api/saas/oauth/google/callback',
  });
  const mail = [], disconnected = [], studios = new Set();
  t.mock.method(require('nodemailer'), 'createTransport', options => ({
    sendMail: async message => { mail.push({ options, message }); return { accepted: [message.to.address] }; },
    close() {},
  }));
  const express = require('express'), app = express();
  app.set('io', { disconnectAccountSessions: (...args) => disconnected.push(args) });
  app.use(express.json(), require('../saas/access').createWorkspaceMiddleware(), gate.middleware());
  app.use('/api/saas', require('../saas/routes'));
  app.use('/api/studio/security', require('../routes/studioSecurityRoutes'));
  const { Account, Workspace } = require('../saas/models');
  await mongoose.connect('mongodb://127.0.0.1:' + port + '/' + database, { directConnection: true, serverSelectionTimeoutMS: 5000 });
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    for (const name of studios) await mongoose.connection.useDb(name, { useCache: true }).dropDatabase();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await once(server, 'listening');
  await Account.init();
  async function call(path, body, token, status = 200) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
      method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json();
    if (path.includes('/password/')) assert.equal(response.headers.get('Cache-Control'), 'no-store');
    if (!status) return response.status;
    assert.equal(response.status, status, path);
    return data;
  }
  const password = randomBytes(18).toString('hex'), replacement = randomBytes(18).toString('hex');
  async function provision(studioName, address = email) {
    const result = await call('saas/signup', { email: address, password, firstName: 'Test', lastName: 'Owner', studioName }, null, 201);
    assert.match(result.user.workspace.id, /^[a-f0-9]{24}$/);
    studios.add('studio_' + result.user.workspace.id);
    await Workspace.updateOne({ _id: result.user.workspace.id }, { $unset: { setupStep: 1 } });
    return result;
  }
  const a = await provision('First'), b = await provision('Second'), other = await provision('Other', 'other@example.test');
  process.env.SAAS_SIGNUP_ENABLED = 'google';
  const config = await call('saas/config');
  assert.equal(config.signupMode, 'google');
  assert.equal(config.passwordRecoveryEnabled, true);
  assert.ok(!JSON.stringify(config).includes(env.SAAS_RECOVERY_SMTP_PASS));
  await call('saas/signup', { email, password }, null, 403);
  for (const owner of [a, b, other]) await call('saas/workspaces', null, owner.token);

  const excluded = ['google', 'apple', 'disabled'];
  for (const name of excluded) {
    await Account.create({ email: name + '@example.test', firstName: name, passwordHash: 'fixture',
      ...(name === 'disabled' ? { state: 'disabled' } : { oauthProvider: name, oauthSubject: name }) });
  }
  const request = address => call('saas/password/forgot', { email: address, redirect: 'https://invalid.example.test/' }, null, 202);
  const replies = await Promise.all([email, email.toUpperCase(), 'unknown@example.test', ...excluded.map(name => name + '@example.test')].map(request));
  for (const reply of replies) assert.deepEqual(reply, { accepted: true });
  async function link(index) {
    for (let n = 0; n < 100 && !mail[index]; n++) await delay(20);
    const { message, options } = mail[index];
    assert.equal(options.requireTLS, true);
    assert.equal(options.port, 2525);
    assert.deepEqual(message.to, { address: email });
    const url = new URL(message.text.split('\n\n')[1]);
    assert.equal(url.origin + url.pathname + url.search, env.FRONTEND_URL + '/studio-os/reset-password');
    assert.match(url.hash, /^#token=[a-f0-9]{64}$/);
    return url.hash.slice(7);
  }
  const first = await link(0);
  const account = await Account.findOne({ email }).lean();
  for (const key of ['passwordHash', 'resetTokenHash', 'resetExpiresAt', 'resetRequestedAt']) assert.equal(account[key], undefined);
  const saved = await Account.findById(account._id).select('+resetTokenHash +resetExpiresAt +resetRequestedAt');
  assert.equal(saved.resetTokenHash, hash(first));
  assert.equal(saved.resetExpiresAt - saved.resetRequestedAt, 15 * 60_000);
  const reset = (token, status, password = replacement) => call('saas/password/reset', { token, password }, null, status);
  await reset(first, 400, 'short');
  await reset(first, 400, '😀'.repeat(19));
  await Account.updateOne({ email }, { $set: { resetExpiresAt: new Date(0), resetRequestedAt: new Date(0) } });
  await reset(first, 410);
  await request(email);
  const second = await link(1);
  assert.notEqual(first, second);
  await reset(first, 410);
  const statuses = await Promise.all([reset(second, 0), reset(second, 0)]);
  assert.deepEqual(statuses.sort(), [200, 410]);
  await reset(second, 410);
  assert.deepEqual(disconnected, [[String(account._id), 1]]);
  assert.equal(mail.length, 2);
  assert.equal(await Account.countDocuments({ resetTokenHash: { $exists: true } }), 0);
  assert.equal(await Account.countDocuments(), 5);
  for (const owner of [a, b]) await call('saas/workspaces', null, owner.token, 401);
  await call('saas/workspaces', null, other.token);
  // Three requests above plus two more hit the recovery ceiling. This
  // throttle must not let an outsider block regular password sign-in.
  await request(email);
  await request(email);
  await call('saas/password/forgot', { email }, null, 429);
  await call('saas/login', { email, password }, null, 401);
  const fresh = await call('saas/login', { email, password: replacement });
  const sessions = await call('studio/security/sessions', null, fresh.token);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].current, true);
});

test('a version change revokes pre-release JWTs and disconnects only older sockets for that account', async () => {
  const { resolveSession } = require('../saas/access');
  const { createWorkspaceRealtime } = require('../saas/realtime');
  const accountId = 'a'.repeat(24), workspaceId = 'b'.repeat(24);
  const options = { env: { SAAS_ENABLED: 'true', JWT_SECRET: randomBytes(32).toString('hex') },
    models: { Account: { findOne: async () => ({ credentialVersion: 1 }) },
      Workspace: { findOne: async () => ({}) }, Membership: { findOne: async () => ({}) } } };
  const jwt = require('jsonwebtoken');
  const previous = jwt.sign({ accountId, workspaceId, user: { id: 'c'.repeat(24) } }, options.env.JWT_SECRET);
  await assert.rejects(resolveSession(previous, options), { status: 401 });
  const namespaces = new Map(), disconnected = [];
  const { scoped, ensureWorkspace } = createWorkspaceRealtime({
    of(name) {
      if (!namespaces.has(name)) namespaces.set(name, { use() {}, on() {}, sockets: new Map() });
      return namespaces.get(name);
    },
  });
  for (const studio of ['north', 'south']) {
    const namespace = ensureWorkspace({ _id: studio });
    for (const [id, version] of [[accountId, 0], [accountId, 1], ['other', 0]]) {
      namespace.sockets.set(id + version, { accountId: id, credentialVersion: version, disconnect: () => disconnected.push([studio, id, version]) });
    }
  }
  scoped.disconnectAccountSessions(accountId, 1);
  assert.deepEqual(disconnected, [['north', accountId, 0], ['south', accountId, 0]]);
});
