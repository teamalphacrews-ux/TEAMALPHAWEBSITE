const mongoose = require('mongoose');
const { Schema } = mongoose;
// The account directory is global; operational models live in separate studio databases.
const globalModel = (name, schema) => mongoose.connection.models[name] || mongoose.connection.model(name, schema);
// Keep the challenge on the account so verification and password changes
// can consume it atomically. Expiry is checked at use, never via an account TTL.
const emailCode = new Schema({
  hash: String, nonce: String, requestedAt: Date, expiresAt: Date, remaining: Number,
}, { _id: false });
const platformChange = new Schema({
  requestId: { type: String, required: true }, actorId: { type: String, required: true },
  at: { type: Date, required: true }, from: { type: String, required: true }, to: { type: String, required: true },
}, { _id: false });
const account = new Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  firstName: { type: String, required: true }, lastName: { type: String, default: '' },
  passwordHash: { type: String, required: true, select: false },
  // An atomic password change invalidates sessions in every member studio.
  credentialVersion: { type: Number, default: 0, min: 0, validate: Number.isSafeInteger },
  resetTokenHash: { type: String, select: false, unique: true, sparse: true },
  resetExpiresAt: { type: Date, select: false },
  resetRequestedAt: { type: Date, select: false },
  loginCode: { type: emailCode, select: false },
  recoveryCode: { type: emailCode, select: false },
  // Stable provider subjects identify social accounts; email is never an account-linking credential.
  oauthProvider: { type: String, enum: ['google', 'apple'], immutable: true },
  oauthSubject: { type: String, maxlength: 255, immutable: true },
  socialProvisioningToken: { type: String, select: false }, socialProvisioningUntil: Date,
  workspaceProvisionRevision: { type: Number, select: false },
  state: { type: String, enum: ['active', 'disabled', 'suspended'], default: 'active' },
  frozen: { type: Boolean, default: false },
  statusChanges: { type: [platformChange], select: false, default: undefined },
}, { timestamps: true });
account.index({ oauthProvider: 1, oauthSubject: 1 }, { unique: true, partialFilterExpression: { oauthProvider: { $exists: true }, oauthSubject: { $exists: true } } });
// Product feedback is private control-plane data. Never load it with a studio session.
const ownerFeedback = new Schema({
  accountId: { type: Schema.Types.ObjectId, required: true },
  rating: { type: Number, min: 1, max: 5, required: true, validate: Number.isInteger },
  message: { type: String, required: true, maxlength: 1000 },
  submittedAt: { type: Date, required: true },
  publicSharingAt: Date, caseStudyContactAt: Date,
  story: { type: new Schema({
    challenge: { type: String, maxlength: 320, required: true },
    change: { type: String, maxlength: 320, required: true },
    outcome: { type: String, maxlength: 320, required: true },
    consentAt: { type: Date, required: true },
  }, { _id: false }) },
  publishedAt: Date, publicationActor: String, publicationVersion: Number,
  status: { type: String, enum: ['private', 'pending', 'approved', 'declined'], required: true },
  reviewedAt: Date, reviewedBy: String,
}, { _id: false });
// An owner challenge can prove DNS control, but never chooses a trusted origin.
const portalChallenge = new Schema({
  accountId: { type: Schema.Types.ObjectId, required: true },
  host: { type: String, required: true, maxlength: 240 },
  value: { type: String, required: true },
  expiresAt: { type: Date, required: true },
  verifiedAt: Date,
}, { _id: false });
const workspace = new Schema({
  portalChallenge: { type: portalChallenge, select: false },
  portalLastLookup: { type: Date, select: false },
  name: { type: String, required: true }, slug: { type: String, required: true, unique: true },
  databaseName: { type: String, required: true, unique: true, immutable: true },
  ownerAccountId: { type: Schema.Types.ObjectId, required: true, ref: 'SaaSAccount' },
  state: { type: String, enum: ['provisioning', 'active', 'suspended', 'failed'], default: 'provisioning' },
  ownerFeedback: { type: ownerFeedback, select: false },
  ownerFeedbackRevision: { type: Number, select: false, min: 0, validate: Number.isSafeInteger },
  provisioningExpiresAt: Date,
  planId: { type: String, enum: ['free', 'starter', 'studio', 'scale'], default: 'starter' },
  planEdition: { type: String, enum: ['growth'], immutable: true },
  // Only present when a platform access change differs from the existing mandate.
  billedPlanId: { type: String, enum: ['starter', 'studio', 'scale'] },
  planChangeVersion: { type: Number, min: 0, validate: Number.isSafeInteger },
  planChanges: { type: [platformChange], select: false, default: undefined },
  // Set only by new provisioning. Studios created before guided setup keep their existing access.
  setupStep: { type: Number, enum: [1, 2, 3, 4] }, setupCompletedAt: Date,
  // Reviewing an established studio never changes its operational access.
  setupReviewStep: { type: Number, enum: [1, 2, 3, 4] }, setupRevision: { type: Number, min: 0 },
  resetRevision: { type: Number, default: 0, min: 0, validate: Number.isSafeInteger },
  resetCleanupPending: { type: Boolean, default: false },
  lastResetAt: Date,
  untrackedHostedAssets: { type: Number, default: 0, min: 0 },
  subscriptionStatus: { type: String, enum: ['free', 'trialing', 'pending', 'active', 'past_due', 'cancelled', 'expired'], default: 'trialing' },
  trialEndsAt: { type: Date, required() { return this.planEdition !== 'growth' || this.subscriptionStatus === 'trialing'; } }, seatLimit: { type: Number, default() { return require('./plans').planLimits({ planId: this.planId || 'starter', planEdition: this.planEdition }).seatLimit; } },
  recordUsage: { type: Schema.Types.Mixed, select: false },
  recordTimeZone: { type: String, select: false },
  recordRevision: { type: Number, select: false },
  deviceSessionRevision: { type: Number, select: false },
  // Complimentary access is separate from the provider's plan, seat and payment state.
  bonusUntil: Date,
  bonusQueuedMs: { type: Number, min: 0, validate: Number.isSafeInteger },
  bonusGrants: { select: false, default: undefined, type: [new Schema({
    requestId: { type: String, required: true }, actorId: { type: String, required: true },
    days: { type: Number, min: 1, max: 365, required: true }, at: { type: Date, required: true },
    queued: Boolean, until: Date,
  }, { _id: false })] },
  seatsReserved: { type: Number, default: 1, min: 0 },
  razorpaySubscriptionId: String, razorpayPlanId: String, razorpayPlanAmountPaise: Number,
  pendingSubscriptionId: String, pendingPlanId: String,
  pendingRazorpayPlanId: String, pendingRazorpayPlanAmountPaise: Number,
  pendingUpgrade: new Schema({
    fromSubscriptionId: { type: String, required: true },
    startsAt: { type: Number, required: true, validate: Number.isSafeInteger },
    mode: { type: String, required: true, enum: ['live', 'test'] },
    requestId: { type: String, required: true },
    renewalStopped: { type: Boolean, required: true },
    authorization: { type: String, enum: ['received', 'ended'] },
    timing: { type: String, enum: ['now'] },
    replacingScheduled: Boolean,
  }, { _id: false }),
  billingEventAt: { type: Number, default: 0 },
  checkoutState: { type: String, enum: ['creating', 'pending', 'reconcile'] }, checkoutRequestedAt: Date,
  billingSyncToken: String, billingSyncUntil: Date,
}, { timestamps: true });
const membership = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, required: true, ref: 'SaaSWorkspace' },
  accountId: { type: Schema.Types.ObjectId, required: true, ref: 'SaaSAccount' },
  localUserId: { type: Schema.Types.ObjectId, required: true },
  role: { type: String, enum: ['owner', 'admin', 'staff'], required: true },
  state: { type: String, enum: ['active', 'removed'], default: 'active' },
}, { timestamps: true });
membership.index({ workspaceId: 1, accountId: 1 }, { unique: true });
membership.index({ accountId: 1, state: 1 });
const invitation = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, required: true, ref: 'SaaSWorkspace' },
  email: { type: String, required: true, lowercase: true, trim: true },
  role: { type: String, enum: ['admin', 'staff'], required: true },
  tokenHash: { type: String, required: true, unique: true, select: false },
  state: { type: String, enum: ['pending', 'accepting', 'accepted', 'cancelled', 'expired'], default: 'pending' },
  expiresAt: { type: Date, required: true }, invitedBy: Schema.Types.ObjectId, acceptingUntil: Date,
}, { timestamps: true });
invitation.index({ workspaceId: 1, email: 1 }, { unique: true, partialFilterExpression: { state: 'pending' } });
// Reuse the existing global integration directory without another collection.
// Legacy calendar keys are 64 hex characters. WhatsApp keys are 5–30 digits.
// Only typed senders participate in the workspace uniqueness constraint.
// Owner deletion and reset already clear all directory rows for the studio.
function isSender() { return this.kind === 'whatsapp'; }
const calendarBinding = new Schema({
  _id: { type: String, required: true, validate(value) {
    return !isSender.call(this) || /^\d{5,30}$/.test(value);
  } },
  workspaceId: { type: Schema.Types.ObjectId, required: true },
  kind: { type: String, enum: ['whatsapp'] },
  ownerId: { type: Schema.Types.ObjectId, required: isSender },
  businessAccountId: { type: String, required: isSender },
  appId: { type: String, required: isSender },
  last4: String,
  encrypted: { type: String, required: isSender, select: false },
  stage: { type: String, enum: ['subscribing', 'contacts', 'history', 'ready'], required: isSender },
}, { timestamps: true });
calendarBinding.index({ workspaceId: 1 }, {
  unique: true, name: 'oneWhatsAppSenderPerStudio', partialFilterExpression: { kind: 'whatsapp' },
});
const billingEvent = new Schema({ _id: String, subscriptionId: String, createdAt: { type: Date, default: Date.now } });
const resetAsset = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, required: true },
  revision: { type: Number, required: true },
  descriptor: { type: Schema.Types.Mixed, required: true },
}, { versionKey: false });
resetAsset.index({ workspaceId: 1, revision: 1 });
const oauthFlow = new Schema({
  provider: { type: String, enum: ['google', 'apple'], required: true },
  purpose: { type: String, enum: ['signup', 'login', 'platform'], required: true },
  channel: { type: String, enum: ['ios'], immutable: true },
  stateHash: { type: String, required: true, unique: true, select: false },
  proofHash: { type: String, required: true, select: false }, nonceHash: { type: String, required: true, select: false },
  pkceVerifier: { type: String, select: false },
  ticketHash: { type: String, unique: true, sparse: true, select: false },
  status: { type: String, enum: ['pending', 'exchanging', 'ready', 'completing', 'challenge', 'consumed', 'failed'], default: 'pending' },
  profile: { subject: String, email: String, firstName: String, lastName: String, hostedDomain: String },
  platformCodeHash: { type: String, select: false },
  platformAttempts: { type: Number, select: false },
  expiresAt: { type: Date, required: true },
}, { timestamps: true });
oauthFlow.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const platformSession = new Schema({
  _id: String, operator: { type: String, required: true }, actorId: { type: String, required: true },
  expiresAt: { type: Date, required: true },
}, { versionKey: false });
platformSession.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
// One revocable grant per owner workspace. Only a digest is retained in the directory.
// Document summaries and action receipts remain in the studio's own database.
const museGrant = new Schema({
  _id: Schema.Types.ObjectId, accountId: Schema.Types.ObjectId, membershipId: Schema.Types.ObjectId,
  localUserId: Schema.Types.ObjectId, credentialVersion: Number, sessionVersion: Number, resetRevision: Number,
  grantId: String, digest: { type: String, required: true, unique: true, select: false },
  mode: { type: String, enum: ['read', 'write', 'send'], required: true }, last4: String,
  issuedAt: Date, expiresAt: { type: Date, required: true }, lastUsedAt: Date, verifiedAt: Date, minute: Number, calls: Number,
}, { versionKey: false });
museGrant.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = {
  MuseGrant: globalModel('SaaSMuseGrant', museGrant),
  PlatformSession: globalModel('SaaSPlatformSession', platformSession),
  Account: globalModel('SaaSAccount', account), Workspace: globalModel('SaaSWorkspace', workspace),
  Membership: globalModel('SaaSMembership', membership), Invitation: globalModel('SaaSInvitation', invitation),
  BillingEvent: globalModel('SaaSBillingEvent', billingEvent),
  CalendarBinding: globalModel('SaaSCalendarBinding', calendarBinding),
  ResetAsset: globalModel('SaaSResetAsset', resetAsset),
  OAuthFlow: globalModel('SaaSOAuthFlow', oauthFlow),
};
