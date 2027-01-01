const crypto = require("crypto");
const { basisPointAmount } = require("./paise");
const { invoiceIssuer } = require('./invoiceBranding');
const { invoiceDefaults, billingDefaults, paymentSchedule, clientLinkOptions } = require('./documentDefaults');
function expiryAt(value) {
  if (!value) return null;
  const date = new Date(value).toISOString().slice(0, 10);
  // Valid through the selected calendar day in the studio's Asia/Kolkata timezone.
  return new Date(Date.parse(date + "T18:30:00Z"));
}
function expired(quote, now = new Date()) {
  if (quote.expiryEnabled === false) return false;
  const end = expiryAt(quote.validUntil);
  return !end || now >= end;
}
function tokenHash(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}
function invoiceFromQuote(quote, studio = {}) {
  const defaults = invoiceDefaults(studio, quote.acceptedAt);
  // Some historical quotations rounded a half-paise discount differently.
  // Preserve the accepted discount amount when the stored percentage cannot reproduce it.
  const discountBps = Math.round(quote.discountValue * 100);
  const subtotal = quote.subtotalPaise ?? quote.items.reduce((sum, item) => sum + item.quantity * item.unitPricePaise, 0);
  const exactPercent = quote.discountType === 'percent' && discountBps / 100 === quote.discountValue
    && basisPointAmount(subtotal, discountBps) === quote.discountPaise;
  const schedule = defaults.paymentScheduleEnabled
    ? paymentSchedule(quote.totalPaise, defaults.invoiceDate, defaults.dueDate, billingDefaults(studio).paymentMilestones)
    : [];
  return {
    ...defaults,
    issuer: invoiceIssuer(studio, quote.issuer?.toObject?.() || quote.issuer || {}),
    clientLinkOptions: clientLinkOptions(studio, quote.clientLinkOptions),
    title: quote.title || "",
    leadId: quote.lead || null,
    clientEmail: quote.email,
    clientPhone: quote.clientPhone || "",
    contactId: quote.contactId || null,
    studioProjectId: quote.studioProjectId || null,
    sourceQuoteNumber: quote.documentNumber || "",
    documentStatus: "Draft",
    documentNumber: `INV-${String(quote.invoiceId || quote._id).slice(-8).toUpperCase()}`,
    dueDate: new Date(defaults.dueDate),
    paymentScheduleEnabled: schedule.length > 0,
    paymentSchedule: schedule,
    items: quote.items.map((i) => ({
      title: i.title || "",
      description: i.description || "",
      quantity: i.quantity,
      unitPricePaise: i.unitPricePaise,
    })),
    discountType: exactPercent ? "percent" : "fixed",
    discountValue: exactPercent ? quote.discountValue : quote.discountPaise / 100,
    notes: quote.notes || "",
    design: {
      coverUrl: quote.design?.coverImage || "",
      accentColor: quote.design?.colorTheme || "#1f2427",
      fontFamily: quote.design?.fontTheme || "modern",
      showLogo: true,
    },
    clientName: quote.clientName,
    invoiceDate: defaults.invoiceDate,
    sourceQuotation: quote._id,
    sourceRevision: quote.revision,
    events: quote.items.map((i) => ({
      eventName: i.title || i.description,
      services: `Quantity: ${i.quantity}`,
      price: (i.quantity * i.unitPricePaise) / 100,
    })),
    deliverables: [],
    deliverablesPrice: 0,
    timeline: [],
    discount: quote.discountPaise / 100,
    extraCharges: 0,
    taxRateBps: quote.taxRateBps,
    taxAmount: quote.taxPaise / 100,
    terms: quote.terms,
    total: quote.totalPaise / 100,
    advancePaid: 0,
    status: "Pending",
  };
}
function publicQuote(q, studio) {
  const issuer = invoiceIssuer(studio || {}, q.issuer?.toObject?.() || q.issuer || {});
  return {
    _id: q._id,
    clientName: q.clientName,
    title: q.title,
    documentNumber:
      q.documentNumber ||
      `${studio?.invoicePrefix || "TA"}-Q-${String(q._id).slice(-6).toUpperCase()}`,
    issueDate: q.issueDate || q.createdAt,
    notes: q.notes || "",
    softCopyDeliverables: q.softCopyDeliverables || [],
    albumOptions: q.albumOptions?.toObject?.() || q.albumOptions || {},
    design: q.design || {},
    expiryEnabled: q.expiryEnabled !== false,
    autoCreateInvoice: q.autoCreateInvoice !== false,
    emailConfirmationStatus: q.emailConfirmationStatus || "none",
    timeline: (q.timeline || [])
      .filter((t) => ["created", "shared", "accepted"].includes(t.kind))
      .map((t) => ({ kind: t.kind, message: t.message, at: t.at })),
    items: q.items,
    discountPaise: q.discountPaise,
    discountType: q.discountType || "amount",
    discountValue: q.discountValue ?? q.discountPaise / 100,
    subtotalPaise: q.subtotalPaise,
    taxRateBps: q.taxRateBps,
    taxPaise: q.taxPaise,
    totalPaise: q.totalPaise,
    terms: q.terms,
    revision: q.revision,
    changeRequested: q.status === 'Sent' && !!q.changeRequestedRevision && q.changeRequestedRevision === q.revision,
    canRequestChanges: q.status === 'Sent' && Number.isSafeInteger(q.revision) && q.revision > 0 &&
      q.changeRequestedRevision !== q.revision && q.clientLinkOptions?.allowChat !== false && !expired(q),
    createdAt: q.createdAt,
    sharedAt: q.sharedAt,
    acceptedAt: q.acceptedAt,
    acceptedBy: q.acceptedBy,
    ...(q.whatsappApproval && { whatsappVerification: true, verificationConsent: require('../services/whatsappApproval').quoteConsent }),
    validUntil: q.validUntil,
    expiresAt: q.expiryEnabled === false ? null : expiryAt(q.validUntil),
    status:
      q.status === "Accepted" ? "Accepted" : expired(q) ? "Expired" : q.status,
    invoiceReady: !!q.invoiceGeneratedAt,
    studio: {
      name: issuer.name,
      address: issuer.address,
      email: issuer.email,
      phone: issuer.phone,
      website: issuer.website,
      taxId: issuer.taxId,
      logoUrl: issuer.logoUrl,
      prefix: studio?.invoicePrefix || "TA",
    },
  };
}
module.exports = {
  expiryAt,
  expired,
  tokenHash,
  invoiceFromQuote,
  publicQuote,
};
