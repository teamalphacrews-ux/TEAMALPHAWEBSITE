const mongoose = require('mongoose');
const models = require('./models');
const { currentWorkspace, workspaceDatabase } = require('./tenantContext');
const { requiresSetup } = require('./setupAccess');
const gate = require('../services/studioArchiveGate');
const State = require('../models/StudioArchiveState');
const StudioConfig = require('../models/StudioConfig');
const PushDevice = require('../models/StudioPushDevice');
const { defaultStudioProfile } = require('./service');
const { defaults: preferenceDefaults } = require('../utils/studioPreferences');

const CONFIRMATION = 'RESET';
const KEPT_COLLECTIONS = new Set(['users', 'adminsessions']);
const fail = (status, message, code) => Object.assign(new Error(message), { status, code });
const stale = () => fail(409, 'Studio data changed. Check reset status and try again.', 'WORKSPACE_RESET_STALE');
const notReady = 'Finish studio setup before resetting studio data.';
const cleanupPending = () => fail(503, 'The studio records were cleared. Retry to finish removing studio uploads.', 'WORKSPACE_RESET_CLEANUP_PENDING');

function assertOwner(identity, actorId, sessionId) {
  const { workspace, account, membership } = identity || {};
  const scope = currentWorkspace();
  if (!scope || scope._id !== String(workspace?._id) || !account?._id ||
      membership?.state !== 'active' || membership?.role !== 'owner' ||
      String(membership.workspaceId) !== scope._id || String(membership.accountId) !== String(account._id) ||
      String(workspace.ownerAccountId) !== String(account._id) || String(membership.localUserId) !== actorId ||
      !sessionId || sessionId !== identity.decoded?.sid) {
    throw fail(403, 'Only the signed-in studio owner can reset studio data.', 'WORKSPACE_RESET_OWNER_REQUIRED');
  }
}

function getStatus(identity, actorId, sessionId) {
  assertOwner(identity, actorId, sessionId);
  const { workspace } = identity;
  const phase = workspace.resetCleanupPending ? 'cleanup' : workspace.lastResetAt ? 'complete' : 'idle';
  return {
    workspaceId: String(workspace._id), workspaceName: workspace.name, revision: workspace.resetRevision || 0,
    eligible: !requiresSetup(workspace), phase,
    ...(workspace.lastResetAt && { lastResetAt: workspace.lastResetAt }),
    ...(workspace.untrackedHostedAssets > 0 && { untrackedHostedAssets: workspace.untrackedHostedAssets }),
    ...(requiresSetup(workspace) && { msg: notReady }),
  };
}

async function getReviewStatus(identity, actorId, sessionId) {
  const status = getStatus(identity, actorId, sessionId);
  if (!status.eligible) return status;
  const { code, ...review } = await gate.maintenanceReview();
  const maintenance = { ...review, supportReference: status.workspaceId + '/' + status.revision };
  if (!code) return { ...status, maintenance };
  const messages = {
    busy: 'Studio maintenance is in progress. Check status again shortly.',
    recovering: 'The studio is finishing an earlier operation. Check status again shortly.',
    unconfirmed: 'An earlier operation may still be running. Check status again shortly.',
    support_required: 'Contact Studio X OS support with the reference below to verify an earlier operation.',
  };
  return { ...status, maintenance, eligible: false, code, msg: messages[review.state] };
}

function verifyConfirmation(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => !['revision', 'confirmation'].includes(key)) ||
      body.confirmation !== CONFIRMATION) {
    throw fail(400, 'Type RESET exactly to confirm.', 'WORKSPACE_RESET_CONFIRMATION');
  }
  if (!Number.isSafeInteger(body.revision) || body.revision < 0) throw stale();
}

function completed(workspaceId, revision, untrackedHostedAssets) {
  return { success: true, workspaceId: String(workspaceId), revision, phase: 'complete', setupRequired: false,
    ...(untrackedHostedAssets > 0 && { untrackedHostedAssets }) };
}

async function verifyActiveOwner({ identity, database, actorId, sessionId, session }) {
  const { workspace, account, membership } = identity;
  const activeAccount = await models.Account.findOne({ _id: account._id, state: 'active' },
    { credentialVersion: 1 }).session(session).lean();
  // The password may have changed while waiting for exclusive admission.
  if (activeAccount && (activeAccount.credentialVersion ?? 0) !== (identity.decoded?.credentialVersion ?? 0)) {
    throw fail(401, 'Sign in again before resetting studio data.', 'WORKSPACE_RESET_SESSION_REQUIRED');
  }
  const activeMembership = await models.Membership.exists({
    _id: membership._id, workspaceId: workspace._id, accountId: account._id,
    localUserId: actorId, role: 'owner', state: 'active',
  }).session(session);
  if (!activeAccount || !activeMembership) {
    throw fail(403, 'The studio owner has changed. Sign in again.', 'WORKSPACE_RESET_OWNER_REQUIRED');
  }
  const ownerId = new mongoose.Types.ObjectId(actorId);
  const owner = await database.collection('users').findOne({
    _id: ownerId, role: 'admin', studioOwner: true, accountDisabled: { $ne: true },
  }, { session });
  const activeSession = owner && await database.collection('adminsessions').findOne({
    _id: new mongoose.Types.ObjectId(sessionId), user: ownerId, revokedAt: null,
    expiresAt: { $gt: new Date() }, version: owner.sessionVersion || 0,
  }, { session });
  if (!activeSession) throw fail(401, 'Sign in again before resetting studio data.', 'WORKSPACE_RESET_SESSION_REQUIRED');
}

async function replaceTenantRecords({ database, workspaceId, session, revision, collections }) {
  const members = await models.Membership.find({ workspaceId }).select('localUserId').session(session).lean();
  const retainedIds = members.map(member => member.localUserId);
  const users = database.collection('users'), sessions = database.collection('adminsessions');
  const retainedUsers = { _id: { $in: retainedIds } };
  const deletedUsers = { _id: { $nin: retainedIds } };
  const deletedSessions = { user: { $nin: retainedIds } };
  await users.updateMany(retainedUsers, {
    $set: { studioPreferences: preferenceDefaults(), workspaceDataVersion: revision, updatedAt: new Date() },
    $unset: {
      galleryTag: 1, cloudLink: 1, cloudPassword: 1, leadId: 1, clearedChats: 1, lastChatClearAt: 1,
      googleAccessToken: 1, googleRefreshToken: 1, googleTokenExpiry: 1, googleCalendarSource: 1,
      googleConnectionId: 1, googleSyncRevision: 1, googleSyncLease: 1, googleSyncLeaseUntil: 1,
      googleCalendarId: 1, googleEmail: 1, googleWebhookId: 1, googleResourceId: 1,
      googleLastSyncAt: 1, googleSyncError: 1, vaultPassword: 1, iv: 1,
    },
  }, { session });
  await users.deleteMany(deletedUsers, { session });
  await sessions.deleteMany(deletedSessions, { session });

  // Inventory comes from the server-validated tenant DB under an exclusive lease.
  // New module collections are included without maintaining a second data schema.
  for (const { name } of collections) {
    if (name.startsWith('system.') || KEPT_COLLECTIONS.has(name)) continue;
    const collection = database.collection(name);
    await collection.deleteMany({}, { session });
    if (await collection.findOne({}, { session, projection: { _id: 1 } })) throw Error('Studio collection cleanup could not be verified.');
  }
  if (await users.findOne(deletedUsers, { session, projection: { _id: 1 } }) ||
      await sessions.findOne(deletedSessions, { session, projection: { _id: 1 } })) {
    throw Error('Studio user cleanup could not be verified.');
  }
}

async function finishAssetCleanup({ workspace, account }, revision) {
  const target = { workspaceId: workspace._id, revision };
  const { deleteResetAsset } = require('./workspaceResetAssets');
  try {
    for (;;) {
      const asset = await models.ResetAsset.findOne(target).lean();
      if (!asset) break;
      await gate.assertExclusive();
      await deleteResetAsset(String(workspace._id), asset.descriptor);
      await gate.assertExclusive();
      await models.ResetAsset.deleteOne({ ...target, _id: asset._id });
    }
    await mongoose.connection.transaction(async session => {
      const lease = await gate.assertExclusive(session);
      if (await models.ResetAsset.exists(target).session(session)) throw cleanupPending();
      const updated = await models.Workspace.updateOne({
        _id: workspace._id, ownerAccountId: account._id, resetRevision: revision, resetCleanupPending: true,
      }, { $set: { resetCleanupPending: false, lastResetAt: new Date() } }, { session });
      const state = await State.updateOne({
        _id: lease.key, maintenanceToken: lease.token, maintenanceUntil: { $gt: new Date() }, dataVersion: revision,
        resetCleanupPending: true,
      }, { $set: { resetCleanupPending: false } }, { session });
      if (updated.matchedCount !== 1 || state.matchedCount !== 1) throw cleanupPending();
    });
  } catch {
    gate.reportUploadCleanup(revision);
    throw cleanupPending();
  }
}

async function resetWorkspace(identity, actorId, sessionId, body) {
  const status = getStatus(identity, actorId, sessionId);
  verifyConfirmation(body);
  if (!status.eligible) throw fail(409, notReady, 'WORKSPACE_RESET_SETUP_REQUIRED');
  const { workspace, account } = identity;
  const { revision, phase } = status;
  if (body.revision === revision - 1 && phase === 'complete') return completed(workspace._id, revision, status.untrackedHostedAssets);
  if (body.revision !== revision && !(phase === 'cleanup' && body.revision === revision - 1)) throw stale();

  const database = mongoose.connection.getClient().db(workspaceDatabase(workspace._id));
  return gate.withExclusive(async lease => {
    if (phase === 'cleanup') {
      await verifyActiveOwner({ identity, database, actorId, sessionId });
      await finishAssetCleanup(identity, revision);
      return completed(workspace._id, revision, status.untrackedHostedAssets);
    }

    const collections = await database.listCollections({ type: 'collection' }, { nameOnly: true }).toArray();
    const { assets, warnings = [], untrackedHostedAssets: assetCount } =
      await require('./workspaceResetAssets').inventoryResetAssets({ database, workspaceId: String(workspace._id) });
    const untrackedHostedAssets = assetCount ?? warnings.reduce((sum, warning) => sum + (warning.count || 0), 0);
    const nextRevision = revision + 1, hasAssets = assets.length > 0;
    await mongoose.connection.transaction(async session => {
      await gate.assertExclusive(session);
      await verifyActiveOwner({ identity, database, actorId, sessionId, session });
      const target = { _id: workspace._id, state: 'active', ownerAccountId: account._id, setupStep: null,
        resetCleanupPending: { $ne: true },
        ...(revision ? { resetRevision: revision } : { $or: [{ resetRevision: 0 }, { resetRevision: { $exists: false } }] }) };
      const updated = await models.Workspace.updateOne(target, {
        $set: { resetRevision: nextRevision, resetCleanupPending: hasAssets, untrackedHostedAssets,
          ...(!hasAssets && { lastResetAt: new Date() }) },
        $inc: { setupRevision: 1 },
        $unset: { setupReviewStep: 1 },
      }, { session, runValidators: true });
      if (updated.matchedCount !== 1) throw stale();

      await require('./recordLimits').preserveUsageBeforeReset(session);
      await replaceTenantRecords({ database, workspaceId: workspace._id, session, revision: nextRevision, collections });
      await StudioConfig.create([defaultStudioProfile(workspace.name, account.email)], { session, ordered: true });
      await models.CalendarBinding.deleteMany({ workspaceId: workspace._id }, { session });
      await models.WhatsAppBinding.deleteMany({ workspaceId: workspace._id }, { session });
      await models.MuseGrant.deleteOne({ _id: workspace._id }, { session });
      await PushDevice.deleteMany({ workspaceKey: String(workspace._id) }, { session });
      if (await models.CalendarBinding.exists({ workspaceId: workspace._id }).session(session) ||
          await models.WhatsAppBinding.exists({ workspaceId: workspace._id }).session(session) ||
          await PushDevice.exists({ workspaceKey: String(workspace._id) }).session(session)) {
        throw Error('Studio integration cleanup could not be verified.');
      }
      if (hasAssets) {
        await models.ResetAsset.insertMany(assets.map(descriptor => ({
          workspaceId: workspace._id, revision: nextRevision, descriptor,
        })), { session });
      }

      await gate.assertExclusive(session);
      const versioned = await State.updateOne({
        _id: lease.key, maintenanceToken: lease.token, maintenanceUntil: { $gt: new Date() }, dataVersion: revision,
      }, { $set: { dataVersion: nextRevision, resetCleanupPending: hasAssets, integrationsPaused: false } }, { session });
      if (versioned.matchedCount !== 1) throw stale();
    });
    // A delayed release alert should match the owner's post-commit status.
    lease.committedRevision = nextRevision;
    if (hasAssets) await finishAssetCleanup(identity, nextRevision);
    return completed(workspace._id, nextRevision, untrackedHostedAssets);
  }, { allowResetCleanup: phase === 'cleanup', waitForReaders: true });
}

module.exports = { getStatus, getReviewStatus, resetWorkspace };
