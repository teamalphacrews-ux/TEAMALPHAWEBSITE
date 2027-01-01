const crypto = require("crypto");
const Invoice = require("../models/Invoice");
const StudioConfig = require("../models/StudioConfig");
const { tokenHash } = require("../utils/quoteLifecycle");
const { deliveryCandidates } = require("./deliveryCandidates");
const { currentWorkspace } = require("../saas/tenantContext");
const { hasFeature, assertFeature } = require("../saas/entitlements");
const mailer = require("./studioMailer");
const { portalOrigin, escapeHtml } = mailer;
const number = (i) =>
  i.documentNumber || `INV-${String(i._id).slice(-8).toUpperCase()}`;
async function shareInvoice(invoice, { markSent = true, draftFilter } = {}) {
  const origin = portalOrigin();
  for (let attempt = 0; attempt < 4; attempt++) {
    const current = await Invoice.findById(invoice._id).select(
      "+shareToken +shareTokenHash",
    );
    if (
      !current ||
      current.status === "Cancelled" ||
      current.documentStatus === "Cancelled"
    )
      throw Object.assign(
        new Error("Cancelled or unavailable invoices cannot be shared"),
        { status: 409 },
      );
    if (current.clientLinkOptions?.showPayments === false) throw Object.assign(new Error('Client payment visibility is disabled for this invoice. Enable it in studio settings and regenerate the client link before sharing.'), { status: 409 });
    if (!require('../utils/documentDefaults').linkIsActive(current)) throw Object.assign(new Error('This invoice link expired or was revoked. Regenerate it before sharing.'), { status: 409 });
    if (current.shareToken && current.shareTokenHash) {
      if (draftFilter) throw Object.assign(new Error("Invoice was already shared."), { status: 409 });
      const existingOrigin = portalOrigin(current.shareToken);
      if (markSent) {
        const update = await Invoice.updateOne(
          {
            _id: current._id,
            shareTokenHash: current.shareTokenHash,
            status: { $ne: "Cancelled" },
            documentStatus: { $ne: "Cancelled" },
          },
          { $set: { documentStatus: "Sent" } },
        );
        if (!update.matchedCount) continue;
      }
      return `${existingOrigin}/invoice/${current.shareToken}`;
    }
    const token = require('../saas/publicTokens').createShareToken();
    const options = require('../utils/documentDefaults').clientLinkOptions({}, current.clientLinkOptions);
    const update = await Invoice.updateOne(
      {
        _id: current._id,
        shareTokenHash: { $exists: false },
        status: { $ne: "Cancelled" },
        documentStatus: { $ne: "Cancelled" },
        ...draftFilter,
      },
      {
        $set: {
          shareToken: token,
          shareTokenHash: tokenHash(token),
          sharedAt: current.sharedAt || new Date(),
          clientLinkOptions: options,
          ...(options.linkExpiryDays ? { linkExpiresAt: new Date(Date.now() + options.linkExpiryDays * 86400000) } : {}),
          ...(markSent ? { documentStatus: "Sent" } : {}),
        },
        $unset: { linkRevokedAt: 1 },
      },
    );
    if (update.matchedCount) return `${origin}/invoice/${token}`;
    if (draftFilter) break;
  }
  throw Object.assign(new Error("Invoice sharing changed. Please retry."), {
    status: 409,
  });
}
async function sendInvoiceEmail(invoice, options = {}) {
  const approved = options.museApproval;
  if (approved && (options.subject != null || options.message != null || options.sendCopy || options.channel ||
      !/^[a-f\d]{32}$/.test(options.requestId))) {
    throw Object.assign(new Error("Invalid approved invoice delivery."), { status: 400 });
  }
  if (options.channel === 'reminder') assertFeature(currentWorkspace(), 'paymentReminders');
  if (!mailer.mailerReady({ muse: !!approved }))
    throw Object.assign(
      new Error(
        "Email is not configured. Connect the studio email service or share the invoice link.",
      ),
      { status: 503 },
    );
  if (!invoice.clientEmail)
    throw Object.assign(new Error("Add a client email before sending"), {
      status: 400,
    });
  const subjectInput = options.subject;
  if (
    subjectInput != null &&
    (typeof subjectInput !== "string" ||
      subjectInput.length > 200 ||
      /[\x00-\x1f\x7f]/.test(subjectInput))
  )
    throw Object.assign(
      new Error("Use a subject without line breaks and up to 200 characters"),
      { status: 400 },
    );
  if (
    options.message != null &&
    (typeof options.message !== "string" || options.message.length > 12000)
  )
    throw Object.assign(new Error("Message must be up to 12000 characters"), {
      status: 400,
    });
  const key = options.requestId;
  if (key && (typeof key !== "string" || !/^[a-zA-Z0-9:_-]{8,120}$/.test(key)))
    throw Object.assign(new Error("Invalid delivery request"), { status: 400 });
  const studio = await StudioConfig.findOne({ key: "studio" });
  const draftFilter = approved && await require('./muse/documentReview').verifyDraft('invoice', invoice, studio, approved);
  const defaults = require('../utils/documentDefaults').communicationValues(studio, 'invoice', invoice);
  const url = await shareInvoice(invoice, { markSent: false, draftFilter });
  const subject = String(
    options.subject ||
      defaults.subject,
  )
    .trim()
    .slice(0, 200);
  const message = String(
    options.message ||
      defaults.message,
  ).slice(0, 12000);
  const delivery = {
    to: invoice.clientEmail,
    ...(approved && { muse: { kind: 'invoice', id: invoice._id, revision: approved.revision, url } }),
    subject,
    text: `${message}\n\nView invoice: ${url}`,
    html: `<p>${escapeHtml(message).replace(/\n/g, "<br>")}</p><p><a href="${escapeHtml(url)}">View invoice</a></p>`,
  };
  if (options.sendCopy && studio?.email) delivery.cc = studio.email;
  if (key) {
    const claim = await Invoice.updateOne(
      {
        _id: invoice._id,
        status: { $ne: "Cancelled" },
        documentStatus: { $ne: "Cancelled" },
        deliveryRequests: { $not: { $elemMatch: { key } } },
        ...(options.channel === 'reminder' && { status: 'Pending', documentStatus: 'Sent',
          total: invoice.total, advancePaid: invoice.advancePaid, editVersion: invoice.editVersion,
          clientEmail: invoice.clientEmail, paymentReminders: true, linkRevokedAt: null,
          'clientLinkOptions.showPayments': { $ne: false } }),
        ...(approved && {
          status: 'Pending', documentStatus: 'Draft', clientEmail: invoice.clientEmail,
          'deliveryRequests.0': { $exists: false }, shareTokenHash: tokenHash(url.split('/').at(-1)),
        }),
      },
      {
        $push: { deliveryRequests: { key, state: "sending", at: new Date() } },
      },
    );
    if (!claim.modifiedCount) {
      const previous = await Invoice.findById(invoice._id);
      if (
        previous?.deliveryRequests?.some(
          (r) => r.key === key && r.state === "sent",
        )
      )
        return { url, message: "This invoice email was already sent" };
      throw Object.assign(
        new Error(
          "This email request is already processing or needs delivery review. Check history before retrying.",
        ),
        { status: 409 },
      );
    }
  }
  try {
    await mailer.sendStudioMail(delivery);
  } catch (err) {
    if (key)
      await Invoice.updateOne(
        { _id: invoice._id, "deliveryRequests.key": key },
        { $set: { "deliveryRequests.$.state": "unknown" } },
      );
    await Invoice.updateOne(
      { _id: invoice._id },
      {
        $push: {
          deliveries: {
            $each: [
              {
                sentAt: new Date(),
                channel: "email",
                state: "unknown",
                error:
                  "Email delivery could not be confirmed. Check the recipient before retrying.",
              },
            ],
            $slice: -50,
          },
        },
      },
    );
    throw Object.assign(
      new Error(
        "Email delivery could not be confirmed. Check delivery history and the recipient before retrying.",
      ),
      { status: 503 },
    );
  }
  if (key)
    await Invoice.updateOne(
      { _id: invoice._id, "deliveryRequests.key": key },
      { $set: { "deliveryRequests.$.state": "sent" } },
    );
  await Invoice.updateOne(
    {
      _id: invoice._id,
      status: { $ne: "Cancelled" },
      documentStatus: { $ne: "Cancelled" },
    },
    {
      $set: { documentStatus: "Sent" },
      $push: {
        deliveries: {
          $each: [
            {
              sentAt: new Date(),
              editVersion: invoice.editVersion,
              channel: options.channel || "email",
              subject,
              state: "sent",
            },
          ],
          $slice: -50,
        },
      },
    },
  );
  return { url, message: "Invoice email sent" };
}
async function runInvoiceDeliveryJobs() {
  const now = new Date();
  const interrupted = {
    "scheduledDelivery.state": "sending",
    "scheduledDelivery.claimAt": {
      $lt: new Date(now.getTime() - 10 * 60000),
    },
  };
  if (await Invoice.exists(interrupted)) await Invoice.updateMany(
    interrupted,
    {
      $set: {
        "scheduledDelivery.state": "unknown",
        "scheduledDelivery.error":
          "Delivery was interrupted and cannot be confirmed. Review with the recipient before sending again.",
      },
    },
  );
  const dispatch = require('./clientDispatch');
  const emailEnabled = mailer.mailerReady();
  const whatsAppEnabled = await dispatch.paymentChannel();
  if (!emailEnabled && !whatsAppEnabled) return;
  if (emailEnabled && currentWorkspace() && require('./workspaceChannels').studioSmtp() && !await dispatch.activeOwner()) return;
  const scheduled = !emailEnabled ? [] : await Invoice.find({
    "scheduledDelivery.state": "scheduled",
    "scheduledDelivery.at": { $lte: now },
    status: { $ne: "Cancelled" },
    documentStatus: { $ne: "Cancelled" },
  })
    .select("+shareToken")
    .sort({ "scheduledDelivery.at": 1, _id: 1 })
    .limit(25);
  for (const invoice of scheduled) {
    const claim = await Invoice.updateOne(
      {
        _id: invoice._id,
        updatedAt: invoice.updatedAt ?? null,
        "scheduledDelivery.state": "scheduled",
        "scheduledDelivery.at": invoice.scheduledDelivery.at,
        status: { $ne: "Cancelled" },
        documentStatus: { $ne: "Cancelled" },
      },
      {
        $set: {
          "scheduledDelivery.state": "sending",
          "scheduledDelivery.claimAt": now,
        },
      },
    );
    if (!claim.modifiedCount) continue;
    const claimedSchedule = {
      _id: invoice._id,
      "scheduledDelivery.at": invoice.scheduledDelivery.at,
      "scheduledDelivery.claimAt": now,
      "scheduledDelivery.state": "sending",
    };
    try {
      if (invoice.scheduledDelivery.requestedBy) await require('./studioSecurity').assertPermission(String(invoice.scheduledDelivery.requestedBy), 'invoiceIssue');
      else if (invoice.documentStatus !== 'Sent') throw Object.assign(new Error('This historical scheduled draft must be reviewed and issued by the studio before delivery.'), { status: 409 });
      await sendInvoiceEmail(invoice, {
        ...(invoice.scheduledDelivery.toObject?.() ||
          invoice.scheduledDelivery),
        requestId: `schedule:${new Date(invoice.scheduledDelivery.at).getTime()}`,
      });
      await Invoice.updateOne(
        claimedSchedule,
        {
          $set: {
            "scheduledDelivery.state": "sent",
            "scheduledDelivery.error": "",
          },
        },
      );
    } catch (e) {
      await Invoice.updateOne(
        claimedSchedule,
        {
          $set: {
            "scheduledDelivery.state": "failed",
            "scheduledDelivery.error":
              e.status === 503
                ? e.message
                : "Delivery failed. Review and retry manually.",
          },
        },
      );
    }
  }
  // A downgrade pauses automated reminders, including for already issued invoices.
  // Manually scheduled emails above still run.
  if (!hasFeature(currentWorkspace(), 'paymentReminders')) return;
  // A persisted daily marker prevents repeat sends while the process ticks every minute.
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const invoices = deliveryCandidates(Invoice, {
    paymentReminders: true,
    documentStatus: "Sent",
    status: "Pending",
    ...(!whatsAppEnabled && { clientEmail: { $ne: "" } }),
  });
  let attempts = 0;
  for await (const invoice of invoices) {
    if (!require('../utils/documentDefaults').linkIsActive(invoice) || invoice.clientLinkOptions?.showPayments === false) continue;
    const payments = invoice.paymentScheduleEnabled
      ? invoice.paymentSchedule
      : [
          {
            amountPaise: Math.round(invoice.total * 100),
            dueDate: invoice.dueDate,
          },
        ];
    let remainingCredit = Math.round((invoice.advancePaid || 0) * 100);
    for (let index = 0; index < payments.length; index++) {
      const payment = payments[index];
      const owed = Math.max(0, payment.amountPaise - remainingCredit);
      remainingCredit = Math.max(0, remainingCredit - payment.amountPaise);
      if (!owed || !payment.dueDate) continue;
      const diff = Math.round(
        (Date.parse(today) -
          Date.parse(new Date(payment.dueDate).toISOString().slice(0, 10))) /
          86400000,
      );
      if (!(invoice.reminderOffsets || []).includes(diff)) continue;
      const key = `${index}:${today}`;
      if ((!emailEnabled || invoice.reminderLog?.includes(key)) && !whatsAppEnabled) continue;
      if (!await require('./paymentReconciliation').canRemindInvoice(invoice)) continue;
      if (whatsAppEnabled) {
        const claimed = await dispatch.remindOnWhatsApp(invoice, key, owed, new Date(payment.dueDate).toISOString().slice(0, 10));
        if (claimed && ++attempts >= 200) return;
      }
      if (!emailEnabled || invoice.reminderLog?.includes(key) || (whatsAppEnabled && !invoice.clientEmail)) continue;
      const claim = await Invoice.updateOne(
        { _id: invoice._id, reminderLog: { $ne: key }, status: "Pending", documentStatus: 'Sent',
          paymentReminders: true, advancePaid: invoice.advancePaid, total: invoice.total, editVersion: invoice.editVersion,
          clientEmail: invoice.clientEmail, linkRevokedAt: null, 'clientLinkOptions.showPayments': { $ne: false } },
        { $push: { reminderLog: key } },
      );
      if (!claim.modifiedCount) continue;
      try {
        await sendInvoiceEmail(invoice, {
          subject: `Payment reminder: ${number(invoice)}`,
          message: `Hi ${invoice.clientName},\n\nYour payment of INR ${(owed / 100).toFixed(2)} is due on ${new Date(payment.dueDate).toISOString().slice(0, 10)}. Please review your invoice for the studio payment instructions.`,
          channel: "reminder",
          requestId: `reminder:${key}`,
        });
      } catch {
        await Invoice.updateOne(
          { _id: invoice._id },
          {
            $push: {
              deliveries: {
                $each: [
                  {
                    sentAt: now,
                    channel: "reminder",
                    state: "failed",
                    error:
                      "Reminder delivery failed; contact the client manually.",
                  },
                ],
                $slice: -50,
              },
            },
          },
        );
      }
      // Only a durable claim consumes a delivery slot. Ineligible or previously
      // claimed invoices should never keep later invoices from being scanned.
      if (++attempts >= 200) return;
    }
  }
}
module.exports = {
  shareInvoice,
  sendInvoiceEmail,
  runInvoiceDeliveryJobs,
  invoiceNumber: number,
};
