const nodemailer = require("nodemailer");
const { currentWorkspace } = require("../saas/tenantContext");
const failure = (message, status = 503) =>
  Object.assign(new Error(message), { status });
const escapeHtml = (value) =>
  String(value || "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
// A commercial deployment can opt one workspace into approved Muse delivery.
// This transport is never selected for the general UI, scheduled mail or reminders.
const { singleAddress, studioSmtp } = require('./workspaceChannels');
function workspaceTransport() {
  const workspace = currentWorkspace();
  const env = process.env;
  if (!workspace || workspace._id !== env.SAAS_DOCUMENT_SMTP_WORKSPACE_ID) return null;
  const host = env.SAAS_DOCUMENT_SMTP_HOST;
  const port = Number(env.SAAS_DOCUMENT_SMTP_PORT || 587);
  const user = env.SAAS_DOCUMENT_SMTP_USER, pass = env.SAAS_DOCUMENT_SMTP_PASS;
  if (!host || !user || !pass || !singleAddress(env.SAAS_DOCUMENT_SMTP_FROM) ||
      !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, port, secure: port === 465, requireTLS: true, auth: { user, pass },
    connectionTimeout: 15000, socketTimeout: 30000 };
}
function senderAddress({ muse = false } = {}) {
  if (currentWorkspace()) return muse ? (workspaceTransport() ? process.env.SAAS_DOCUMENT_SMTP_FROM : "") : studioSmtp()?.address || "";
  if (muse) return "";
  const from = process.env.SMTP_FROM || process.env.SMTP_USER || process.env.EMAIL_USER || "";
  return /<([^<>]+)>/.exec(from)?.[1] || from;
}
function mailerReady({ muse = false } = {}) {
  if (currentWorkspace()) return muse ? !!workspaceTransport() : !!studioSmtp();
  if (muse) return false;
  return process.env.SMTP_HOST
    ? !!(
        (process.env.SMTP_USER || process.env.EMAIL_USER) &&
        (process.env.SMTP_PASS || process.env.EMAIL_PASS)
      )
    : !!(process.env.EMAIL_USER && process.env.EMAIL_PASS);
}
function frontendOrigin() {
  let parsed;
  try {
    parsed = new URL(process.env.FRONTEND_URL);
  } catch {
    throw failure(
      "Set FRONTEND_URL to the website address before sending quotations.",
    );
  }
  const octets = parsed.hostname.split(".");
  const privateIpv4 = octets.length === 4 && octets.every(n => /^\d{1,3}$/.test(n) && Number(n) <= 255) &&
    (octets[0] === "10" || (octets[0] === "192" && octets[1] === "168") || (octets[0] === "172" && Number(octets[1]) >= 16 && Number(octets[1]) <= 31));
  const localPreview = process.env.STUDIO_LOCAL_PREVIEW === "true" && process.env.NODE_ENV !== "production" && privateIpv4;
  if (
    parsed.username ||
    parsed.password ||
    (parsed.protocol !== "https:" &&
      !(
        parsed.protocol === "http:" &&
        (["localhost", "127.0.0.1"].includes(parsed.hostname) || localPreview)
      ))
  )
    throw failure("FRONTEND_URL must use HTTPS.");
  return parsed.origin;
}
// Only client document links opt in. Owner alerts, invitations, OAuth,
// enquiry forms and account management keep their existing canonical origin.
function portalOrigin(token) {
  return require('../saas/portalHosts').verifiedOrigin(token) || module.exports.frontendOrigin();
}
async function sendStudioMailUnlocked({ to, subject, text, html, cc, messageId, muse }) {
  if (!mailerReady({ muse: !!muse }))
    throw failure(
      "Studio email sending is not set up yet. Share the document link or finish outgoing email setup in Settings → Email & messages.",
    );
  const studio = await require('../models/StudioConfig').findOne({ key: 'studio' }) || {};
  if (muse) {
    if (cc || !singleAddress(to)) throw failure("A single client recipient is required.", 409);
    await require("./muse/documentReview").checkDelivery(muse, studio, to, subject, text);
  }
  const user = process.env.SMTP_USER || process.env.EMAIL_USER;
  const communication = studio.communication || {};
  const senderName = String(communication.senderName || studio.studioName || (currentWorkspace() ? 'Studio X OS' : 'Team Alpha')).replace(/[\r\n\x00-\x1f]/g, '').slice(0, 200);
  const address = senderAddress({ muse: !!muse });
  const validReply = currentWorkspace() ? singleAddress(communication.replyTo) : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(communication.replyTo || '');
  const replyTo = validReply ? communication.replyTo : undefined;
  const dedicated = muse ? workspaceTransport() : studioSmtp()?.transport;
  if (currentWorkspace() && (!singleAddress(to) || (cc && !singleAddress(cc)) || /[\r\n]/.test(subject))) {
    throw failure("Check the email address and subject.", 400);
  }
  if (currentWorkspace() && !dedicated) throw failure("Document email is unavailable.");
  const transport = nodemailer.createTransport(
    dedicated || (process.env.SMTP_HOST
      ? {
          host: process.env.SMTP_HOST,
          port: Number(process.env.SMTP_PORT || 587),
          secure: process.env.SMTP_SECURE === "true",
          auth: { user, pass: process.env.SMTP_PASS || process.env.EMAIL_PASS },
          connectionTimeout: 15000,
          socketTimeout: 30000,
        }
      : {
          service: "gmail",
          auth: { user, pass: process.env.EMAIL_PASS },
          connectionTimeout: 15000,
          socketTimeout: 30000,
        }),
  );
  try {
    const result = await transport.sendMail({
      from: { name: senderName, address },
      replyTo,
      to,
      cc,
      subject,
      text,
      html,
      messageId,
    });
    if (
      !result.accepted?.some(
        (address) => String(address).toLowerCase() === to.toLowerCase(),
      )
    )
      throw failure("The mail server did not accept the client recipient.");
    return { messageId: result.messageId, accepted: true };
  } finally {
    transport.close();
  }
}
function sendStudioMail(values) {
  return require('./studioArchiveGate').withShared(() => sendStudioMailUnlocked(values), { integrations: true, rejectPaused: true });
}
module.exports = { mailerReady, frontendOrigin, portalOrigin, sendStudioMail, escapeHtml, senderAddress, singleAddress };
