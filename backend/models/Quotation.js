const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    shareToken: { type: String, select: false },
    shareTokenHash: { type: String, select: false },
    sharedAt: Date,
    linkExpiresAt: Date,
    linkRevokedAt: Date,
    clientLinkOptions: { type: require('./documentLinkOptions'), default: undefined },
    issuer: { type: new mongoose.Schema({ name: String, address: String, email: String, phone: String, website: String, taxId: String, logoUrl: String, paymentInstructions: String, bankDetails: String, upiId: String }, { _id: false }), default: undefined },
    acceptedAt: Date,
    whatsappApproval: String,
    whatsappVerifiedAt: Date,
    agreementVersion: Number,
    plannerSecret: { type: require('./weddingPlanner'), select: false, default: undefined },
    invoiceGeneratedAt: Date,
    acceptedBy: String,
    acceptedNotifiedAt: Date,
    changeRequestedRevision: Number,
    changeRequests: {
      type: [new mongoose.Schema({
        revision: Number, at: Date, message: { type: String, maxlength: 1200 },
      }, { _id: false })],
      default: undefined, select: false,
    },
    pendingProductionTemplate: { type: require('./productionTemplateSchema'), default: undefined },
    emailConfirmationStatus: {
      type: String,
      enum: ["none", "queued", "sent", "failed", "unknown", "unavailable"],
      default: "none",
    },
    invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: "Invoice" },
    documentNumber: { type: String, maxlength: 40 },
    issueDate: Date,
    contactId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "StudioContact",
      default: null,
    },
    studioProjectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "StudioProject",
      default: null,
    },
    clientPhone: String,
    autoCreateInvoice: { type: Boolean, default: true },
    autoCreateDeliveryTasks: { type: Boolean, default: false },
    deliveryTasksCreatedAt: Date,
    expiryEnabled: { type: Boolean, default: true },
    remindersEnabled: { type: Boolean, default: false },
    reminderDays: { type: [Number], default: [3, 7, 14, 21, 30] },
    design: {
      coverImage: String,
      colorTheme: { type: String, default: "#1f2427" },
      fontTheme: { type: String, default: "modern" },
    },
    notes: String,
    softCopyDeliverables: { type: [String], default: undefined },
    albumOptions: { type: require("./quoteAlbumOptions"), default: undefined },
    cancelledAt: Date,
    archivedAt: Date,
    expiredNotifiedAt: Date,
    timeline: [
      { kind: String, message: String, at: { type: Date, default: Date.now } },
    ],
    clientName: { type: String, required: true },
    email: { type: String, required: true },
    lead: { type: mongoose.Schema.Types.ObjectId, ref: "Lead", default: null },
    title: { type: String, required: true },
    validUntil: Date,
    status: {
      type: String,
      enum: ["Draft", "Sent", "Accepted", "Declined", "Cancelled", "Archived"],
      default: "Draft",
    },
    items: [
      {
        title: String,
        description: String,
        quantity: Number,
        unitPricePaise: Number,
      },
    ],
    discountType: {
      type: String,
      enum: ["amount", "percent"],
      default: "amount",
    },
    discountValue: Number,
    discountPaise: { type: Number, default: 0 },
    taxRateBps: { type: Number, default: 0 },
    subtotalPaise: Number,
    taxPaise: Number,
    totalPaise: Number,
    terms: String,
    revision: { type: Number, default: 1 },
    history: [
      { revision: Number, status: String, totalPaise: Number, changedAt: Date },
    ],
  },
  { timestamps: true },
);
schema.index(
  { shareTokenHash: 1 },
  {
    unique: true,
    partialFilterExpression: { shareTokenHash: { $type: "string" } },
  },
);
schema.index(
  { documentNumber: 1 },
  {
    unique: true,
    partialFilterExpression: { documentNumber: { $type: "string" } },
  },
);
schema.index({ 'pendingProductionTemplate.id': 1 }, { sparse: true });
schema.index({ sharedAt: 1, _id: 1 }, { partialFilterExpression: { sharedAt: { $type: 'date' } } });
schema.index({ acceptedAt: 1, _id: 1 }, { partialFilterExpression: { status: 'Accepted' } });
schema.index(
  { deliveryTasksCreatedAt: 1, _id: 1 },
  { partialFilterExpression: { status: "Accepted", autoCreateDeliveryTasks: true } },
);
module.exports =
  mongoose.models.Quotation || mongoose.model("Quotation", schema);
