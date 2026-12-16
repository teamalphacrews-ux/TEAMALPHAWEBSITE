const crypto = require('node:crypto');
const { failure } = require('./access');
const { digest, frontendOrigin, createSocialAuth } = require('./socialAuth');
const { configuration, sendAccountMail } = require('./accountMail');

// One designated mailbox on this commercial deployment. The digest is an
// identifier, never a credential. No studio role, invitation or password grants access.
const COMMERCIAL_OPERATOR = 'f2afb6947712dcc8914ea30341e4c1c3b4c039fd0984d527f3cd8979aa1fe089';
const valid = token => typeof token === 'string' && /^[a-f0-9]{64}$/.test(token);
const expired = () => failure(401, 'Sign in again with your platform Google account.');
const denied = () => failure(403, 'This Google account does not have platform access.');

function createPlatformAuth({
  env = process.env, models = require('./models'), now = Date.now,
  social = createSocialAuth({ env, models }), send = sendAccountMail,
} = {}) {
  const { OAuthFlow, PlatformSession } = models;
  function operator() {
    if (env.SAAS_ENABLED !== 'true' || env.SAAS_PLATFORM_ENABLED === 'false') throw denied();
    if (frontendOrigin(env) === 'https://studioxos.com') return COMMERCIAL_OPERATOR;
    // Local integration tests and development cannot unlock the production origin.
    if (env.NODE_ENV !== 'production' && env.SAAS_PLATFORM_ADMIN_EMAIL)
      return digest(env.SAAS_PLATFORM_ADMIN_EMAIL.toLowerCase().trim());
    throw denied();
  }
  function codeHash(ticket, code) {
    return crypto.createHmac('sha256', env.JWT_SECRET).update('platform-v1:' + ticket + ':' + code).digest('hex');
  }
  async function complete({ ticket, browserProof, code } = {}) {
    const allowed = operator();
    if (!valid(ticket) || !valid(browserProof)) throw expired();
    const challenge = code !== undefined;
    if (challenge && (typeof code !== 'string' || !/^\d{6}$/.test(code))) throw failure(400, 'Enter the six-digit code.');
    const filter = {
      provider: 'google', purpose: 'platform', ticketHash: digest(ticket), proofHash: digest(browserProof),
      status: challenge ? 'challenge' : 'ready', expiresAt: { $gt: new Date(now()) },
      ...(challenge && { platformAttempts: { $gt: 0 } }),
    };
    // Claim once before issuing a session, or atomically consume one verification attempt.
    const flow = await OAuthFlow.findOneAndUpdate(filter,
      challenge ? { $inc: { platformAttempts: -1 } } : { $set: { status: 'completing' } }, { new: true })
      .select('+platformAttempts +platformCodeHash');
    if (!flow) throw expired();
    const { email, subject, hostedDomain } = flow.profile || {};
    if (typeof email !== 'string' || !subject || digest(email) !== allowed) {
      await OAuthFlow.deleteOne({ _id: flow._id });
      throw denied();
    }
    // Google can verify a third-party email at account creation without
    // managing that mailbox. Require fresh mailbox proof in that case.
    if (!challenge && hostedDomain !== email.split('@')[1]) {
      const mail = configuration(env);
      if (!mail || env.SAAS_EMAIL_CODE_ENABLED === 'false' || (env.JWT_SECRET || '').length < 32)
        throw failure(503, 'Platform email verification is unavailable.');
      const otp = crypto.randomInt(1000000).toString().padStart(6, '0');
      await send(mail, email, {
        subject: 'Studio X OS platform sign-in',
        text: 'Your platform administration code is ' + otp + '. Use it only in the tab where you started signing in. If this was not you, ignore this email.',
      });
      const armed = await OAuthFlow.updateOne({ _id: flow._id, status: 'completing' }, { $set: {
        status: 'challenge', platformCodeHash: codeHash(ticket, otp), platformAttempts: 5,
      } });
      if (!armed.modifiedCount) throw expired();
      return { needsCode: true };
    }
    if (challenge && (!valid(flow.platformCodeHash) || !crypto.timingSafeEqual(
      Buffer.from(codeHash(ticket, code), 'hex'), Buffer.from(flow.platformCodeHash, 'hex')))) {
      if (flow.platformAttempts <= 0) throw expired();
      throw failure(400, 'Incorrect code. Check your latest platform email.');
    }
    const consumed = await OAuthFlow.deleteOne({
      _id: flow._id, status: challenge ? 'challenge' : 'completing', expiresAt: { $gt: new Date(now()) },
    });
    if (!consumed.deletedCount) throw expired();
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(now() + 30 * 60_000);
    await PlatformSession.create({ _id: digest(token), operator: allowed, actorId: digest('google:' + subject), expiresAt });
    return { token, expiresAt };
  }
  async function authenticate(header) {
    const token = /^Bearer ([0-9a-f]{64})$/.exec(header || '')?.[1];
    if (!token) throw expired();
    const session = await PlatformSession.findOne({ _id: digest(token), operator: operator(), expiresAt: { $gt: new Date(now()) } });
    if (!session) throw expired();
    return session;
  }
  return {
    start: () => { operator(); return social.startPlatform(); },
    complete, authenticate,
    logout: session => PlatformSession.deleteOne({ _id: session._id }),
  };
}
module.exports = { createPlatformAuth };
