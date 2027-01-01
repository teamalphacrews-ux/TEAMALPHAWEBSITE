const { createHash } = require('node:crypto');
const Quotation = require("../models/Quotation");
const Invoice = require("../models/Invoice");
const Lead = require("../models/Lead");
const Task = require("../models/Task");
const StudioConfig = require("../models/StudioConfig");
const ProjectMessage = require("../models/ProjectMessage");
const { tokenHash } = require("../utils/quoteLifecycle");
const { publicInvoice } = require("../routes/publicInvoiceRoutes");
const { deliveryUrl } = require("../utils/productionTask");
const { clientLinkOptions, linkIsActive } = require('../utils/documentDefaults');
const fail = (status, message) => {
  throw Object.assign(new Error(message), { status });
};
async function acceptedQuote(token, includePlanner = false) {
  if (!require('../saas/publicTokens').isShareToken(token))
    fail(404, "This project link is unavailable.");
  const search = Quotation.findOne({
    shareTokenHash: tokenHash(token),
    status: "Accepted",
  });
  const quote = await (includePlanner ? search.select('+plannerSecret +shareTokenHash') : search);
  if (!quote || !linkIsActive(quote))
    fail(404, "This project link is unavailable. Please contact the studio.");
  return quote;
}
function publicTask(task, visibility = clientLinkOptions()) {
  let url = "";
  if (
    [
      "Ready",
      "Uploaded to Drive",
      "Delivered",
      "Awaiting your selection",
    ].includes(task.productionStage)
  ) {
    try {
      url = deliveryUrl(task.deliveryUrl);
    } catch {
      /* old unsafe URLs stay private */
    }
  }
  let previews;
  if (visibility.showDeliverables && task.clientVisible && task.deliveryType === 'Photos' && task.lead && url && task.photoProofs?.length) {
    try { previews = require('../utils/productionTask').photoProofs(task.photoProofs, url); }
    catch { /* Keep a malformed legacy collection private. */ }
  }
  return {
    ...(previews?.length ? { photoProofs: previews } : {}),
    id: task._id,
    title: task.clientTitle || task.deliveryType || "Project delivery",
    type: task.deliveryType || "Other",
    ...(visibility.showProgress ? { stage: task.productionStage || "Not started", update: task.clientUpdate || "", dueDate: task.dueDate || null, updatedAt: task.updatedAt } : {}),
    url: visibility.showDeliverables ? url : '',
    ...(visibility.showDeliverables && visibility.allowChat && url && task.deliveryType === 'Album' &&
      task.productionStage !== 'Delivered' && task.updatedAt ? {
        reviewVersion: createHash('sha256').update(JSON.stringify([String(task._id), url, task.deliveryPublishedAt || task.updatedAt,
          task.clientTitle, task.clientUpdate, task.productionStage])).digest('hex'),
      } : {}),
    crew: visibility.showCrew && task.assignee?.name
      ? {
          name: task.assignee.name,
          role: task.assignee.specialty || "Studio team",
        }
      : null,
  };
}
// The invoice's business identity is a snapshot. Smart Link transfer details
// come from this studio on each refresh, including any explicitly cleared values.
function smartLinkInvoice(invoice, studio) {
  const document = publicInvoice(invoice, studio);
  const methods = document.acceptedPaymentMethods || [];
  const outstanding = document.status === 'Pending' && document.currency === 'INR' &&
    document.total > (document.advancePaid ?? 0);
  const upi = outstanding && (methods.includes('UPI') || methods.includes('G-pay'));
  const bank = outstanding && methods.includes('BANKING');
  const details = document.studio;
  details.upiId = upi ? studio.upiId ?? details.upiId : '';
  details.bankDetails = bank ? studio.bankDetails ?? details.bankDetails : '';
  details.paymentInstructions = details.upiId || details.bankDetails
    ? studio.paymentInstructions ?? details.paymentInstructions : '';
  return document;
}
async function projectView(quote) {
  const visibility = clientLinkOptions({}, quote.clientLinkOptions);
  const invoice = quote.invoiceId
    ? await Invoice.findOne({
        _id: quote.invoiceId,
        sourceQuotation: quote._id,
      })
    : null;
  const approved =
    invoice?.documentStatus === "Sent" && invoice.status !== "Cancelled";
  if (invoice && (invoice.clientLinkOptions?.showPayments === false || !linkIsActive(invoice))) {
    visibility.showPayments = false;
  }
  const studio = approved ? await StudioConfig.findOne({ key: 'studio' }) || {} : {};
  const invoiceView = !visibility.showPayments ? { state: 'hidden' } : !invoice
    ? { state: "preparing" }
    : invoice.documentStatus === "Cancelled" || invoice.status === "Cancelled"
      ? { state: "cancelled", number: invoice.documentNumber }
      : approved
        ? {
            state: "issued",
            document: smartLinkInvoice(invoice, studio),
          }
        : {
            state: "awaiting_approval",
            number: invoice.documentNumber,
            quotedTotal: Number(quote.totalPaise || 0) / 100,
          };
  let deliveries = [];
  if (approved) {
    const lead = quote.lead
      ? await Lead.findById(quote.lead)
      : quote.studioProjectId
        ? await Lead.findOne({ studioProjectId: quote.studioProjectId })
        : null;
    const matchesProject =
      lead &&
      (!quote.studioProjectId ||
        String(lead.studioProjectId) === String(quote.studioProjectId));
    if (matchesProject)
      deliveries = (
        await Task.find({ lead: lead._id, clientVisible: true })
          .populate("assignee", "name specialty")
          .sort({ dueDate: 1, createdAt: 1 })
      )
        .filter(
          (task) =>
            task.clientVisible === true &&
            String(task.lead?._id || task.lead) === String(lead._id),
        )
        .map(task => publicTask(task, visibility));
  }
  const versions = deliveries.map(item => item.reviewVersion).filter(Boolean);
  if (versions.length) {
    const feedback = await ProjectMessage.find({
      quotation: quote._id, author: 'client', 'albumReview.version': { $in: versions },
    }).select('albumReview createdAt').sort({ createdAt: -1, _id: -1 }).lean();
    const latest = new Map(feedback.reverse().map(row => [row.albumReview.version, row]));
    for (const item of deliveries) {
      const reply = latest.get(item.reviewVersion);
      if (reply) item.feedback = { decision: reply.albumReview.decision, at: reply.createdAt };
    }
  }
  const crew = [...new Map(deliveries.filter(task => task.crew).map(task => [task.crew.name + task.crew.role, task.crew])).values()];
  const started = deliveries.some((task) => task.stage && task.stage !== "Not started");
  const order = [
    "Photos",
    "Album",
    "Traditional video",
    "Cinematic video",
    "Other",
  ];
  deliveries.sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
  return {
    visibility,
    ...(quote.plannerSecret && visibility.allowChat ? { planner: await require('./weddingPlanner').clientView(quote) } : {}),
    ...(quote.agreementVersion ? { agreement: await require('./projectAgreement').clientView(quote) } : {}),
    supportHours: studio.communication?.supportHours || '',
    crew: visibility.showCrew && (started || deliveries.some(task => task.url)) ? crew : [],
    invoice: invoiceView,
    production: {
      state: !visibility.showProgress ? (visibility.showDeliverables ? 'deliveries_only' : 'hidden') : !approved
        ? "awaiting_invoice"
        : !started
          ? "not_started"
          : deliveries.every((task) =>
                ["Delivered", "Uploaded to Drive"].includes(task.stage),
              )
            ? "delivered"
            : "in_progress",
      deliveries: !visibility.showProgress ? (visibility.showDeliverables ? deliveries.filter(task => task.url) : []) : started ? deliveries : [],
    },
  };
}
async function assertClientChat(quote) {
  if (!clientLinkOptions({}, quote.clientLinkOptions).allowChat) fail(403, 'Chat support is not enabled for this project link. Please contact the studio directly.');
}
function messageValues(body) {
  if (
    !body ||
    typeof body.text !== "string" ||
    !body.text.trim() ||
    body.text.trim().length > 2000 ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(body.text)
  )
    fail(400, "Enter a message of 1–2,000 characters.");
  if (
    typeof body.requestId !== "string" ||
    !/^[a-zA-Z0-9_-]{8,120}$/.test(body.requestId)
  )
    fail(400, "A message request ID is required.");
  return { text: body.text.trim(), requestId: body.requestId };
}
const publicMessage = (message) => ({
  _id: message._id,
  text: message.text,
  author: message.author,
  createdAt: message.createdAt,
});
async function messages(quoteId, before) {
  if (before && !/^[a-f\d]{24}$/i.test(before))
    fail(400, "Invalid message cursor.");
  const result = await ProjectMessage.find({
    quotation: quoteId,
    ...(before ? { _id: { $lt: before } } : {}),
  })
    .sort({ _id: -1 })
    .limit(100);
  return {
    messages: result.map(publicMessage).reverse(),
    nextCursor:
      result.length === 100 ? String(result[result.length - 1]._id) : null,
  };
}
async function albumFeedback(quote, review) {
  const { decision, version, notes } = review;
  if (!['approve', 'changes'].includes(decision) || typeof version !== 'string' || !/^[a-f0-9]{64}$/.test(version) ||
      typeof notes !== 'string' || notes.length > 1200 || (decision === 'changes' && !notes.trim()))
    fail(400, 'Choose a response and describe any changes in 1–1,200 characters.');
  const project = await projectView(quote);
  const item = project.production.deliveries.find(row => row.reviewVersion === version);
  if (!item) fail(409, 'The album has changed or is no longer shared. Refresh this page and review the latest version.');
  const action = decision === 'approve' ? 'Layout approved' : 'Changes requested';
  const title = item.title.replace(/[\r\n]+/g, ' ').slice(0, 160);
  return { albumReview: { version, decision },
    text: ['Album review · ' + title + ' · ' + version.slice(0, 8), action, notes.trim()].filter(Boolean).join('\n') };
}

async function saveMessage(quote, author, body) {
  if (author === 'client') await assertClientChat(quote);
  const feedback = author === 'client' && body?.albumReview ? await albumFeedback(quote, body.albumReview) : null;
  const values = messageValues(feedback ? { requestId: body.requestId, text: feedback.text } : body);
  const key = { quotation: quote._id, author, requestId: values.requestId };
  const existing = await ProjectMessage.findOne(key);
  const replay = message => {
    if (feedback && (message?.albumReview?.version !== feedback.albumReview.version || message.text !== values.text))
      fail(409, 'A different response was already sent. Refresh to check it.');
    return publicMessage(message);
  };
  if (existing) return replay(existing);
  const recent = await ProjectMessage.countDocuments({
    quotation: quote._id,
    author,
    createdAt: { $gte: new Date(Date.now() - 60000) },
  });
  if (recent >= 20)
    fail(429, "Please wait a minute before sending more messages.");
  let message;
  try {
    message = await ProjectMessage.create({
      ...key,
      text: values.text,
      ...(feedback && { albumReview: feedback.albumReview }),
      studioRead: author === "studio",
    });
  } catch (error) {
    if (error.code === 11000)
      return replay(await ProjectMessage.findOne(key));
    throw error;
  }
  if (author === "client")
    await require("../models/Notification")
      .create({
        title: feedback ? 'Album feedback received' : "Client support message",
        description: `${quote.clientName} sent a project message.`,
        type: "System",
        link: "/admin/chats",
      })
      .catch(() => {});
  return publicMessage(message);
}
module.exports = {
  acceptedQuote,
  projectView,
  publicTask,
  messageValues,
  publicMessage,
  messages,
  saveMessage,
  assertClientChat,
};
