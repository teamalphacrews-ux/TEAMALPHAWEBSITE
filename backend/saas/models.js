const mongoose = require('mongoose');
const { Schema } = mongoose;
// The account directory is global; operational models live in separate studio databases.
const globalModel = (name, schema) => mongoose.connection.models[name] || mongoose.connection.model(name, schema);
// Keep the challenge on the account so verification and password changes
// can consume it atomically. Expiry is checked at use, never via an account TTL.
const emailCode = new Schema({
  hash: String, nonce: String, requestedAt: Date, expiresAt: Date, remaining: Number,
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
  state: { type: String, enum: ['active', 'disabled'], default: 'active' },
}, { timestamps: true });
account.index({ oauthProvider: 1, oauthSubject: 1 }, { unique: true, partialFilterExpression: { oauthProvider: { $exists: true }, oauthSubject: { $exists: true } } });
const workspace = new Schema({
  name: { type: String, required: true }, slug: { type: String, required: true, unique: true },
  databaseName: { type: String, required: true, unique: true, immutable: true },
  ownerAccountId: { type: Schema.Types.ObjectId, required: true, ref: 'SaaSAccount' },
  state: { type: String, enum: ['provisioning', 'active', 'suspended', 'failed'], default: 'provisioning' },
  provisioningExpiresAt: Date,
  planId: { type: String, enum: ['starter', 'studio', 'scale'], default: 'starter' },
  // Set only by new provisioning. Studios created before guided setup keep their existing access.
  setupStep: { type: Number, enum: [1, 2, 3, 4] }, setupCompletedAt: Date,
  // Reviewing an established studio never changes its operational access.
  setupReviewStep: { type: Number, enum: [1, 2, 3, 4] }, setupRevision: { type: Number, min: 0 },
  resetRevision: { type: Number, default: 0, min: 0, validate: Number.isSafeInteger },
  resetCleanupPending: { type: Boolean, default: false },
  lastResetAt: Date,
  untrackedHostedAssets: { type: Number, default: 0, min: 0 },
  subscriptionStatus: { type: String, enum: ['trialing', 'pending', 'active', 'past_due', 'cancelled', 'expired'], default: 'trialing' },
  trialEndsAt: { type: Date, required: true }, seatLimit: { type: Number, default: 5 },
  seatsReserved: { type: Number, default: 1, min: 0 },
  razorpaySubscriptionId: String, razorpayPlanId: String, razorpayPlanAmountPaise: Number,
  pendingSubscriptionId: String, pendingPlanId: String,
  pendingRazorpayPlanId: String, pendingRazorpayPlanAmountPaise: Number,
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
const invitation = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, required: true, ref: 'SaaSWorkspace' },
  email: { type: String, required: true, lowercase: true, trim: true },
  role: { type: String, enum: ['admin', 'staff'], required: true },
  tokenHash: { type: String, required: true, unique: true, select: false },
  state: { type: String, enum: ['pending', 'accepting', 'accepted', 'cancelled', 'expired'], default: 'pending' },
  expiresAt: { type: Date, required: true }, invitedBy: Schema.Types.ObjectId, acceptingUntil: Date,
}, { timestamps: true });
invitation.index({ workspaceId: 1, email: 1 }, { unique: true, partialFilterExpression: { state: 'pending' } });
// Google's stable subject identifies one primary calendar. The built-in _id
// index makes cross-workspace claims exclusive, including first-time races.
const calendarBinding = new Schema({ _id: String, workspaceId: { type: Schema.Types.ObjectId, required: true } });
const billingEvent = new Schema({ _id: String, subscriptionId: String, createdAt: { type: Date, default: Date.now } });
const resetAsset = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, required: true },
  revision: { type: Number, required: true },
  descriptor: { type: Schema.Types.Mixed, required: true },
}, { versionKey: false });
resetAsset.index({ workspaceId: 1, revision: 1 });
const oauthFlow = new Schema({
  provider: { type: String, enum: ['google', 'apple'], required: true },
  purpose: { type: String, enum: ['signup', 'login'], required: true },
  stateHash: { type: String, required: true, unique: true, select: false },
  proofHash: { type: String, required: true, select: false }, nonceHash: { type: String, required: true, select: false },
  pkceVerifier: { type: String, select: false },
  ticketHash: { type: String, unique: true, sparse: true, select: false },
  status: { type: String, enum: ['pending', 'exchanging', 'ready', 'completing', 'consumed', 'failed'], default: 'pending' },
  profile: { subject: String, email: String, firstName: String, lastName: String },
  expiresAt: { type: Date, required: true },
}, { timestamps: true });
oauthFlow.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = {
  Account: globalModel('SaaSAccount', account), Workspace: globalModel('SaaSWorkspace', workspace),
  Membership: globalModel('SaaSMembership', membership), Invitation: globalModel('SaaSInvitation', invitation),
  BillingEvent: globalModel('SaaSBillingEvent', billingEvent),
  CalendarBinding: globalModel('SaaSCalendarBinding', calendarBinding),
  ResetAsset: globalModel('SaaSResetAsset', resetAsset),
  OAuthFlow: globalModel('SaaSOAuthFlow', oauthFlow),
};
