const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { createEmailCode } = require('../saas/emailCode');
const { createPasswordRecovery } = require('../saas/passwordRecovery');

const env = {
  NODE_ENV: 'production', SAAS_ENABLED: 'true', FRONTEND_URL: 'https://studio.example.test',
  SAAS_RECOVERY_SMTP_HOST: 'mailer.example.test', SAAS_RECOVERY_SMTP_USER: 'fixture',
  SAAS_RECOVERY_SMTP_PASS: 'mail-fixture', SAAS_RECOVERY_FROM: 'security@example.test',
  JWT_SECRET: randomBytes(32).toString('hex'),
};
const email = 'member@example.test';

test('email codes require the dedicated account sender, active SaaS and a suitable server secret', async () => {
  for (const edit of [
    { SAAS_ENABLED: 'false' }, { SAAS_RECOVERY_SMTP_HOST: '', SMTP_HOST: 'other.example.test' },
    { JWT_SECRET: '' }, { JWT_SECRET: 'a'.repeat(31) }, { JWT_SECRET: ' '.repeat(64) },
    { SAAS_EMAIL_CODE_ENABLED: 'false' }, { SAAS_EMAIL_CODE_ENABLED: 'invalid' },
  ]) {
    const settings = { ...env, ...edit };
    const codes = createEmailCode({ env: settings, Account: {} });
    assert.equal(codes.available(), false);
    if (edit.SAAS_EMAIL_CODE_ENABLED) assert.equal(createPasswordRecovery({ env: settings, Account: {} }).available(), true);
    for (const route of [codes.request, codes.login, codes.reset]) await assert.rejects(route({}), { status: 503 });
  }
});

test('reject malformed addresses, purposes and codes before checking any account', async () => {
  const codes = createEmailCode({ env, Account: {} });
  for (const bad of ['', ['a@example.test'], 'a@example.test,b@example.test', 'a@example.test\r\nBcc:another@example.test']) {
    await assert.rejects(codes.request({ body: { email: bad, purpose: 'login' } }), { status: 400 });
  }
  for (const purpose of [undefined, ['login'], 'password', 'Login']) {
    await assert.rejects(codes.request({ body: { email, purpose } }), { status: 400 });
  }
  for (const code of [123456, '12345', '1234567', '１２３４５６', { $ne: '' }, ['123456']]) {
    const body = { email, code, password: 'example new password' };
    await assert.rejects(codes.login({ body }), { status: 410 });
    await assert.rejects(codes.reset({ body }), { status: 410 });
  }
});

test('failed delivery leaves no usable challenge and never exposes the code, address or server details', async t => {
  let accepted = false, pending, message, cleanup;
  const warnings = [];
  t.mock.method(console, 'warn', (...args) => warnings.push(args));
  const codes = createEmailCode({ env, Account: {
    async findOneAndUpdate(filter, update) {
      assert.equal(accepted, true);
      assert.equal(filter.email, email);
      pending = update.$set.recoveryCode;
      return { _id: 'member', email };
    },
    async updateOne(filter, update) { cleanup = { filter, update }; },
  }, send: async (config, address, payload) => {
    message = payload;
    throw new Error([config.pass, address, payload.text].join(' '));
  } });
  await codes.request({ body: { email, purpose: 'recovery' } }, {
    status(value) { assert.equal(value, 202); return this; },
    json(value) { assert.deepEqual(value, { accepted: true }); accepted = true; },
  });
  const code = message.text.split('\n\n')[1];
  assert.match(code, /^\d{6}$/);
  assert.ok(!message.subject.includes(code));
  assert.equal(pending.remaining, 0);
  assert.deepEqual(cleanup.filter, { _id: 'member', 'recoveryCode.nonce': pending.nonce });
  assert.deepEqual(cleanup.update, { $set: { recoveryCode: { requestedAt: pending.requestedAt } } });
  assert.equal(warnings.length, 1);
  for (const secret of [email, code, env.SAAS_RECOVERY_SMTP_PASS, pending.hash, pending.nonce]) {
    assert.ok(!JSON.stringify(warnings).includes(secret));
  }
});
