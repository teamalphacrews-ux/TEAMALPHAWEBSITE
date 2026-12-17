const crypto = require('node:crypto');
const { failure } = require('./access');
const { emailOf, validatePassword } = require('./service');
const { mailbox, configuration, sendAccountMail } = require('./accountMail');
const { eligible: recoveryEligible, loginEligible, changePassword } = require('./passwordRecovery');

const LIFETIME = 10 * 60_000;
const COOLDOWN = 2 * 60_000;
const ATTEMPTS = 5;
const invalid = () => failure(410, 'This code is invalid or has expired. Check your latest email or request a new code.');
const unavailable = () => failure(503, 'Email codes are unavailable. Try another sign-in method.');

function codeHash(secret, email, purpose, nonce, code) {
  // A database snapshot alone must not suffice to check six-digit guesses.
  return crypto.createHmac('sha256', secret)
    .update(JSON.stringify(['studio-x-os/email-code/v1', email, purpose, nonce, code])).digest();
}

function message(purpose, code) {
  const login = purpose === 'login';
  return {
    subject: login ? 'Your Studio X OS sign-in code' : 'Your Studio X OS password reset code',
    text: [
      login ? 'Enter this code to sign in to Studio X OS.' : 'Enter this code to reset your Studio X OS password.',
      code,
      'This code works once and expires in 10 minutes. Never share it with anyone.',
      'If you didn’t request this code, you can ignore this email.',
    ].join('\n\n'),
  };
}

function createEmailCode({ Account = require('./models').Account, env = process.env, now = Date.now, send = sendAccountMail } = {}) {
  const config = () => (env.SAAS_EMAIL_CODE_ENABLED ?? 'true') === 'true' &&
    typeof env.JWT_SECRET === 'string' && Buffer.byteLength(env.JWT_SECRET.trim()) >= 32 && configuration(env);
  const available = () => Boolean(config());

  async function issue(settings, email, purpose) {
    const eligible = purpose === 'login' ? loginEligible : recoveryEligible;
    const field = purpose === 'login' ? 'loginCode' : 'recoveryCode';
    const code = crypto.randomInt(1_000_000).toString().padStart(6, '0');
    const nonce = crypto.randomBytes(16).toString('hex');
    const hash = codeHash(env.JWT_SECRET, email, purpose, nonce, code).toString('hex');
    const stamp = now();
    const account = await Account.findOneAndUpdate({
      email, ...eligible, $or: [
        { [field + '.requestedAt']: { $exists: false } },
        { [field + '.requestedAt']: { $lte: new Date(stamp - COOLDOWN) } },
      ],
    }, { $set: { [field]: {
      hash, nonce, requestedAt: new Date(stamp), expiresAt: new Date(stamp + LIFETIME), remaining: 0,
    } } }, { projection: { email: 1 }, timestamps: false });
    if (!account) return;

    // Only arm a challenge after the mailer accepts it. A late completion
    // cannot reactivate a code replaced by a resend or a password change.
    const current = { _id: account._id, [field + '.nonce']: nonce };
    try {
      await send(settings, account.email, message(purpose, code));
    } catch {
      await Account.updateOne(current, { $set: { [field]: { requestedAt: new Date(stamp) } } }, { timestamps: false });
      throw unavailable();
    }
    await Account.updateOne(current, { $set: { [field + '.remaining']: ATTEMPTS } }, { timestamps: false });
  }

  async function request(req, res) {
    const settings = config();
    if (!settings) throw unavailable();
    const { purpose } = req.body || {};
    const email = emailOf(req.body?.email);
    if (!mailbox(email)) throw failure(400, 'Enter a valid email address.');
    if (purpose !== 'login' && purpose !== 'recovery') throw failure(400, 'Choose sign-in or password recovery.');
    // No account or delivery status is exposed, including via response time.
    res.status(202).json({ accepted: true });
    try { await issue(settings, email, purpose); }
    catch { console.warn('Studio X OS email code delivery could not be confirmed.'); }
  }

  async function verify(body, purpose) {
    const eligible = purpose === 'login' ? loginEligible : recoveryEligible;
    const field = purpose === 'login' ? 'loginCode' : 'recoveryCode';
    const email = emailOf(body?.email), code = body?.code;
    if (!mailbox(email) || typeof code !== 'string' || !/^\d{6}$/.test(code)) throw invalid();
    const match = () => ({ email, ...eligible, [field + '.expiresAt']: { $gt: new Date(now()) } });
    // Reserve each attempt before comparing, even across concurrent API workers.
    const account = await Account.findOneAndUpdate({
      ...match(), [field + '.remaining']: { $gt: 0 },
    }, { $inc: { [field + '.remaining']: -1 } }, { projection: { [field]: 1 }, timestamps: false });
    const challenge = account?.[field];
    if (!challenge?.nonce || !/^[a-f0-9]{64}$/.test(challenge.hash) ||
        !crypto.timingSafeEqual(Buffer.from(challenge.hash, 'hex'), codeHash(env.JWT_SECRET, email, purpose, challenge.nonce, code))) {
      throw invalid();
    }
    // Recheck the exact challenge and time at the final write, after any
    // password hashing. Only one concurrent verifier can consume this proof.
    return () => ({ ...match(), _id: account._id, [field + '.nonce']: challenge.nonce, [field + '.hash']: challenge.hash });
  }

  async function login(req) {
    if (!available()) throw unavailable();
    const claim = await verify(req.body, 'login');
    const account = await Account.findOneAndUpdate(claim(), {
      $unset: { 'loginCode.hash': 1, 'loginCode.nonce': 1, 'loginCode.expiresAt': 1, 'loginCode.remaining': 1 },
    }, { new: true, timestamps: false });
    if (!account) throw invalid();
    return account;
  }

  async function reset(req, res) {
    if (!available()) throw unavailable();
    const password = req.body?.password;
    validatePassword(password, { fresh: true });
    const claim = await verify(req.body, 'recovery');
    return changePassword(Account, claim, password, invalid, req, res);
  }

  return { available, request, login, reset };
}

module.exports = { createEmailCode };
