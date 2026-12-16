const nodemailer = require('nodemailer');
const { emailOf } = require('./service');
const { frontendOrigin } = require('./socialAuth');

// A single mailbox, never a display name, list, group or SMTP envelope supplied by the caller.
function mailbox(value) {
  return typeof value === 'string' && value.length <= 254 &&
    /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(value);
}
function configuration(env) {
  const host = env.SAAS_RECOVERY_SMTP_HOST, port = Number(env.SAAS_RECOVERY_SMTP_PORT || 587);
  const user = env.SAAS_RECOVERY_SMTP_USER, pass = env.SAAS_RECOVERY_SMTP_PASS, from = env.SAAS_RECOVERY_FROM;
  if (env.SAAS_ENABLED !== 'true' || !host || !/^[a-z0-9.-]+$/i.test(host) || !user || !pass ||
    !Number.isInteger(port) || port < 1 || port > 65535 || !mailbox(from)) return null;
  try { return { origin: frontendOrigin(env), host, port, user, pass, from }; }
  catch { return null; }
}
async function sendAccountMail({ host, port, user, pass, from }, address, { subject, text }) {
  const transport = nodemailer.createTransport({
    host, port, secure: port === 465, requireTLS: true, auth: { user, pass },
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
    disableFileAccess: true, disableUrlAccess: true,
  });
  try {
    const result = await transport.sendMail({
      from: { name: 'Studio X OS', address: from }, to: { address },
      subject, text,
    });
    if (!result?.accepted?.some(value => emailOf(value) === address)) throw new Error('Delivery unavailable.');
  } finally { transport.close(); }
}

module.exports = { mailbox, configuration, sendAccountMail };
