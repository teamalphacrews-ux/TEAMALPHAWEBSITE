const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { mailbox, configuration, sendAccountMail } = require('./accountMail');
const { emailOf, validatePassword } = require('./service');
const { failure } = require('./access');
const { digest } = require('./socialAuth');

const LIFETIME = 15 * 60_000;
const COOLDOWN = 2 * 60_000;
const loginEligible = {
  state: 'active', oauthProvider: { $exists: false }, oauthSubject: { $exists: false },
  passwordHash: { $type: 'string', $ne: '' },
};
const eligible = { ...loginEligible, frozen: { $ne: true } };
function deliver(config, address, link) {
  return sendAccountMail(config, address, {
    subject: 'Reset your Studio X OS password',
    text: [
      'Use this private link to choose a new Studio X OS password. It expires in 15 minutes and works once.',
      link,
      'Changing your password signs you out of all studios. If you didn’t request this, ignore this email. Never share this link.',
    ].join('\n\n'),
  });
}

// Both recovery methods consume their proof, revoke other pending credentials
// and retire existing sessions in the same account update.
async function changePassword(Account, claim, password, invalid, req, res) {
  const passwordHash = await bcrypt.hash(password, 12);
  const changed = await Account.findOneAndUpdate(claim(), {
    $set: { passwordHash }, $inc: { credentialVersion: 1 },
    $unset: { resetTokenHash: 1, resetExpiresAt: 1, loginCode: 1, recoveryCode: 1 },
  }, { new: true, projection: { credentialVersion: 1 } });
  if (!changed) throw invalid();
  try { req.app?.get('io')?.disconnectAccountSessions?.(String(changed._id), changed.credentialVersion); }
  catch { console.warn('Studio X OS session refresh deferred to the next check.'); }
  res.json({ changed: true });
}

function createPasswordRecovery({ Account = require('./models').Account, env = process.env, now = Date.now, send = deliver } = {}) {
  const available = () => Boolean(configuration(env));
  const unavailable = () => failure(503, 'Password recovery is unavailable. Please contact support.');
  const invalid = () => failure(410, 'This link is invalid or has expired. Request a new link.');
  async function issue(email, config) {
    const token = crypto.randomBytes(32).toString('hex'), stamp = now();
    const resetTokenHash = digest(token);
    // Concurrent requests across API instances can claim only one delivery slot.
    const account = await Account.findOneAndUpdate({
      email, ...eligible, $or: [{ resetRequestedAt: { $exists: false } }, { resetRequestedAt: { $lte: new Date(stamp - COOLDOWN) } }],
    }, { $set: { resetTokenHash, resetRequestedAt: new Date(stamp), resetExpiresAt: new Date(stamp + LIFETIME) } },
    { projection: { email: 1 }, timestamps: false });
    if (!account) return;
    try {
      await send(config, account.email, config.origin + '/studio-os/reset-password#token=' + token);
    } catch {
      // A failed older send must never clear a replacement link or its cooldown.
      await Account.updateOne({ _id: account._id, resetTokenHash },
        { $unset: { resetTokenHash: 1, resetExpiresAt: 1 } }, { timestamps: false });
      throw unavailable();
    }
  }
  async function request(req, res) {
    const config = configuration(env);
    if (!config) throw unavailable();
    const email = emailOf(req.body?.email);
    if (!mailbox(email)) throw failure(400, 'Enter a valid email address.');
    // Respond before the lookup so neither latency nor provider errors identify accounts.
    res.status(202).json({ accepted: true });
    try { await issue(email, config); }
    catch { console.warn('Studio X OS password recovery delivery could not be confirmed.'); }
  }
  async function reset(req, res) {
    if (!available()) throw unavailable();
    const { token, password } = req.body || {};
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw invalid();
    validatePassword(password, { fresh: true });
    const resetTokenHash = digest(token);
    const claim = () => ({ ...eligible, resetTokenHash, resetExpiresAt: { $gt: new Date(now()) } });
    // Invalid links never start bcrypt. Check expiry again after hashing, then
    // consume the token and invalidate every studio's sessions in one write.
    if (!await Account.exists(claim())) throw invalid();
    return changePassword(Account, claim, password, invalid, req, res);
  }
  return { available, request, reset };
}

module.exports = { createPasswordRecovery, eligible, loginEligible, changePassword };
