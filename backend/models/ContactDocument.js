const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    contactId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "StudioContact",
      required() { return this.status !== "Template"; },
    },
    studioProjectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "StudioProject",
      default: null,
    },
    type: {
      type: String,
      enum: ["Contract", "Questionnaire", "Message"],
      required: true,
    },
    title: { type: String, required: true },
    content: { type: String, default: "" },
    agreement: {
      type: new mongoose.Schema({
        quote: { type: mongoose.Schema.Types.ObjectId, ref: 'Quotation' },
        quoteNumber: String, quoteRevision: Number, version: Number, digest: String,
        publishedAt: Date, publishedBy: mongoose.Schema.Types.ObjectId, withdrawnAt: Date,
        signedAt: Date, signedBy: String, consent: String, verification: String, verifiedEmail: String,
        whatsappApproval: String,
      }, { _id: false }),
      default: undefined,
    },
    // Never include verification state in project or contact reads.
    signingSecret: {
      type: new mongoose.Schema({
        hash: String, nonce: String, requestedAt: Date, expiresAt: Date,
        remaining: Number, windowStart: Date, sentCount: Number,
      }, { _id: false }),
      select: false, default: undefined,
    },
    status: { type: String, enum: ["Draft", "Archived", "Template", "Pending", "Withdrawn", "Signed"], default: "Draft" },
  },
  { timestamps: true },
);
schema.index({ contactId: 1, studioProjectId: 1 });
schema.index({ "agreement.quote": 1, "agreement.version": 1 }, {
  unique: true, partialFilterExpression: { "agreement.quote": { $type: "objectId" } },
});
module.exports =
  mongoose.models.ContactDocument || mongoose.model("ContactDocument", schema);
