// STUDIO_AUDIT_MONGO_PORT=<disposable replica port> node --test integration/emailCode.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const mongoose = require('mongoose');
const { workspaceDatabase } = require('../saas/tenantContext');

const secret = () => randomBytes(24).toString('hex');
const email = 'owner+otp@example.test', other = 'other@example.test';

test('Studio X OS email sign-in and password recovery codes', {
  skip: !process.env.STUDIO_AUDIT_MONGO_PORT && 'Requires a disposable local Mongo replica set',
  timeout: 90000,
}, async t => {
  const port = Number(process.env.STUDIO_AUDIT_MONGO_PORT);
  assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
  const database = 'audit_email_code_' + randomBytes(10).toString('hex');
  Object.assign(process.env, {
    NODE_ENV: 'test', JWT_SECRET: secret(), SAAS_ENABLED: 'true', SAAS_SIGNUP_ENABLED: 'true', SAAS_EMAIL_CODE_ENABLED: 'true',
    FRONTEND_URL: 'https://studio.example.test', SAAS_RECOVERY_FROM: 'security@example.test',
    SAAS_RECOVERY_SMTP_HOST: 'mailer.example.test', SAAS_RECOVERY_SMTP_USER: 'fixture',
    SAAS_RECOVERY_SMTP_PASS: secret(), SAAS_RECOVERY_SMTP_PORT: '2525',
  });
  const mail = [], disconnected = [], studios = new Set();
  t.mock.method(require('nodemailer'), 'createTransport', options => ({
    async sendMail(message) {
      mail.push({ options, message });
      return { accepted: [message.to.address] };
    },
    close() {},
  }));
  const gate = require('../services/studioArchiveGate');
  require('../saas/tenantModels').installTenantModels(mongoose);
  gate.installWriteFence(mongoose);
  const { Account } = require('../saas/models');
  const express = require('express'), app = express();
  app.set('io', { disconnectAccountSessions: (...args) => disconnected.push(args) });
  app.use(express.json(), require('../saas/access').createWorkspaceMiddleware(), gate.middleware());
  app.use('/api/saas', require('../saas/routes'));
  await mongoose.connect('mongodb://127.0.0.1:' + port + '/' + database,
    { directConnection: true, serverSelectionTimeoutMS: 5000 });
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    for (const name of studios) await mongoose.connection.useDb(name, { useCache: true }).dropDatabase();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await once(server, 'listening');
  await Account.init();
  const origin = 'http://127.0.0.1:' + server.address().port + '/api/saas/';

  const device = randomBytes(16).toString('hex');
  async function call(path, body, status = 200, token) {
    const res = await fetch(origin + path, {
      method: body ? 'POST' : 'GET', body: JSON.stringify(body),
      headers: { 'X-Studio-Device': device, 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    });
    const data = await res.json();
    if (path.startsWith('email-code/')) assert.match(res.headers.get('cache-control'), /no-store/);
    if (status === 429) assert.ok(Number(res.headers.get('retry-after')) > 0);
    if (status === null) return { status: res.status, data };
    assert.equal(res.status, status, path + ' ' + (data.msg || ''));
    return data;
  }
  async function redeemOnce(path, body) {
    const results = await Promise.all([call(path, body, null), call(path, body, null)]);
    assert.deepEqual(results.map(result => result.status).sort(), [200, 410]);
    await call(path, body, 410);
    return results.find(result => result.status === 200).data;
  }
  async function request(address, purpose) {
    const reply = await call('email-code/request', { email: address, purpose }, 202);
    assert.deepEqual(reply, { accepted: true });
  }
  // Delivery runs after the neutral HTTP response. Only the test transport sees the code.
  async function nextDelivery(address) {
    for (let n = 0; n < 200 && !mail.length; n++) await delay(20);
    assert.ok(mail.length, 'Expected a message in the test transport');
    const { options, message } = mail.shift();
    assert.equal(options.requireTLS, true);
    assert.equal(options.host, 'mailer.example.test');
    assert.deepEqual(message.to, { address });
    assert.equal(message.from.address, 'security@example.test');
    return message.text;
  }
  async function nextCode(address, purpose) {
    const text = await nextDelivery(address);
    const code = text.split('\n\n')[1];
    assert.match(code, /^\d{6}$/);
    // SMTP acceptance precedes the write that makes the code usable.
    const armed = { email: address, [purpose + 'Code.remaining']: 5 };
    for (let n = 0; n < 200; n++) {
      if (await Account.exists(armed)) return code;
      await delay(20);
    }
    assert.fail('The delivered code never became available');
  }
  async function getCode(address, purpose) {
    await request(address, purpose);
    return nextCode(address, purpose);
  }
  async function resetLink(address) {
    await call('password/forgot', { email: address }, 202);
    const text = await nextDelivery(address);
    return text.match(/#token=([a-f0-9]{64})/)[1];
  }
  const password = secret();
  async function signup(address, studioName) {
    const result = await call('signup', {
      email: address, password, firstName: 'Test', lastName: 'Member', studioName,
    }, 201);
    studios.add(workspaceDatabase(result.user.workspace.id));
    return result;
  }
  const first = await signup(email, 'First'), second = await signup(email, 'Second');
  const unrelated = await signup(other, 'Other');
  process.env.SAAS_SIGNUP_ENABLED = 'false';
  const access = (session, status) => call('workspaces', undefined, status, session.token);
  const allowResend = address => Account.updateOne({ email: address },
    { $set: { 'loginCode.requestedAt': new Date(0) } });

  await t.test('only existing password accounts receive mail and registration can stay closed', async () => {
    const config = await call('config');
    assert.equal(config.emailCodeEnabled, true);
    assert.equal(config.enabled, false);
    assert.ok(!JSON.stringify(config).includes(process.env.SAAS_RECOVERY_SMTP_PASS));
    await call('email-code/request', { email, purpose: 'signup' }, 400);
    for (const name of ['google', 'apple', 'disabled', 'unknown']) {
      const address = name + '@example.test';
      if (name !== 'unknown') await Account.create({
        firstName: name, email: address, passwordHash: 'fixture',
        ...(name === 'disabled' ? { state: 'disabled' } : { oauthProvider: name, oauthSubject: name }),
      });
      await request(address, 'login');
      await request(address, 'recovery');
    }
    assert.equal(await Account.countDocuments(), 5);
  });

  let signedIn;
  await t.test('concurrent sends and redemptions yield one message and one usable sign-in', async () => {
    await Promise.all([request(email, 'login'), request(email.toUpperCase(), 'login')]);
    const code = await nextCode(email, 'login');
    assert.equal((await Account.findOne({ email }).lean()).loginCode, undefined);
    const { loginCode } = await Account.findOne({ email }).select('+loginCode').lean();
    assert.equal(loginCode.expiresAt - loginCode.requestedAt, 10 * 60_000);
    assert.equal(loginCode.remaining, 5);
    assert.ok(loginCode.hash && loginCode.nonce && !Object.values(loginCode).includes(code));
    await call('email-code/reset', { email, code, password: secret() }, 410);
    await call('email-code/login', { email: other, code }, 410);
    signedIn = await redeemOnce('email-code/login', { email: email.toUpperCase(), code });
    assert.equal(signedIn.user.accountId, first.user.accountId);
    assert.equal(signedIn.user.workspace.id, first.user.workspace.id);
    assert.equal((await access(signedIn)).workspaces.length, 2);
    await request(email, 'login');
    assert.equal(mail.length, 0);
  });

  await t.test('expired codes and codes exhausted by five failed attempts cannot sign in', async () => {
    const code = await getCode(other, 'login');
    await Account.updateOne({ email: other }, { $set: { 'loginCode.expiresAt': new Date(0) } });
    await call('email-code/login', { email: other, code }, 410);
    await allowResend(other);
    const fresh = await getCode(other, 'login');
    const wrong = fresh === '000000' ? '000001' : '000000';
    await Promise.all(Array.from({ length: 5 }, () => call('email-code/login', { email: other, code: wrong }, 410)));
    await call('email-code/login', { email: other, code: fresh }, 410);
    await access(unrelated);
  });

  await t.test('code reset revokes pending links, codes and all sessions for this account only', async () => {
    const code = await getCode(email, 'recovery'), replacement = secret();
    assert.equal((await Account.findOne({ email }).lean()).recoveryCode, undefined);
    await call('email-code/login', { email, code }, 410);
    await call('email-code/reset', { email, code, password: 'short' }, 400);
    await allowResend(email);
    const pending = await getCode(email, 'login'), token = await resetLink(email);
    const result = await redeemOnce('email-code/reset', { email, code, password: replacement });
    assert.deepEqual(result, { changed: true });
    await call('email-code/login', { email, code: pending }, 410);
    await call('password/reset', { token, password: secret() }, 410);
    for (const session of [first, second, signedIn]) await access(session, 401);
    assert.deepEqual(disconnected, [[first.user.accountId, 1]]);
    await access(unrelated);
    await call('login', { email, password }, 401);
    await access(await call('login', { email, password: replacement }));
  });

  await t.test('a link reset also revokes outstanding login and recovery codes', async () => {
    await allowResend(other);
    const login = await getCode(other, 'login'), recovery = await getCode(other, 'recovery');
    const token = await resetLink(other);
    await call('password/reset', { token, password: secret() });
    await call('email-code/login', { email: other, code: login }, 410);
    await call('email-code/reset', { email: other, code: recovery, password: secret() }, 410);
    await access(unrelated, 401);
  });

  await t.test('request limits are per address and purpose, separate from the reset link', async () => {
    const address = 'limit@example.test';
    for (const purpose of ['login', 'recovery']) {
      for (let n = 0; n < 5; n++) await request(address, purpose);
      await call('email-code/request', { email: address.toUpperCase(), purpose }, 429);
    }
    await call('password/forgot', { email: address }, 202);
    assert.equal(mail.length, 0);
    assert.equal(await Account.countDocuments(), 5);
  });
});
