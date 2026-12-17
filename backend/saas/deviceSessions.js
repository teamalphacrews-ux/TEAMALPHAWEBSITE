const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { Workspace, Membership, Account } = require('./models');
const { planLimits } = require('./plans');
const { currentWorkspace, runInWorkspace } = require('./tenantContext');
const { failure } = require('./access');

// Password resets invalidate tokens across all studios without rewriting tenant
// sessions. Match both account and local-user versions before counting a device.
async function validUsers(workspaceId, session) {
  const members = await Membership.find({ workspaceId, state: 'active' })
    .select('localUserId accountId').session(session).lean();
  const accounts = await Account.find({ _id: { $in: members.map(m => m.accountId) }, state: 'active' })
    .select('credentialVersion').session(session).lean();
  const users = await require('../models/User').find({ _id: { $in: members.map(m => m.localUserId) },
    accountDisabled: { $ne: true }, role: 'admin' }).select('_id +sessionVersion').session(session).lean();
  const byAccount = new Map(accounts.map(a => [String(a._id), a.credentialVersion ?? 0]));
  const byUser = new Map(users.map(u => [String(u._id), u.sessionVersion ?? 0]));
  return new Map(members.map(m => [String(m.localUserId), {
    credential: byAccount.get(String(m.accountId)), local: byUser.get(String(m.localUserId)),
  }]));
}

function validDevice(entry, versions) {
  const version = versions.get(String(entry.user));
  return version?.local === (entry.version ?? 0) && version.credential === (entry.credentialVersion ?? 0);
}

async function activeDeviceCount(versions, config, session, now) {
  const active = await require('../models/AdminSession').find({ revokedAt: null, expiresAt: { $gt: now },
    createdAt: { $gt: new Date(now.getTime() - config.absoluteSessionHours * 3600000) },
    lastSeenAt: { $gt: new Date(now.getTime() - config.idleTimeoutMinutes * 60000) },
  }).select('user version credentialVersion').session(session).lean();
  return active.filter(row => validDevice(row, versions)).length;
}

// Downgrades and sign-ins write the same registry document. Neither can
// silently take a slot from a different session during a concurrent change.
async function assertDeviceCapacity(workspace, limit, session) {
  return runInWorkspace(workspace, async () => {
    const config = await require('../services/studioSecurity').securityConfig();
    const versions = await validUsers(workspace._id, session);
    const count = await activeDeviceCount(versions, config, session, new Date());
    if (count > limit) throw failure(409, 'This studio has ' + count + ' active devices. Sign out of extra devices before changing plans.');
  });
}

async function admitDevice(row, req, config) {
  const workspaceId = currentWorkspace()._id;
  const Session = require('../models/AdminSession');
  const key = req.headers?.['x-studio-device'];
  // This identifier never grants access. Missing or invalid IDs count as a new device.
  const deviceHash = typeof key === 'string' && /^[0-9a-f]{32}$/.test(key)
    ? crypto.createHash('sha256').update(workspaceId + '/' + key).digest('hex') : undefined;

  await mongoose.connection.transaction(async session => {
    // Concurrent sign-ins must conflict on the same document, even across servers.
    const workspace = await Workspace.findOneAndUpdate({ _id: workspaceId, state: 'active' },
      { $inc: { deviceSessionRevision: 1 } }, { session, new: true, timestamps: false });
    if (!workspace) throw failure(403, 'This studio is not available.');
    const { deviceLimit } = planLimits(workspace);
    const now = new Date();
    const versions = await validUsers(workspaceId, session);
    if (!validDevice(row, versions)) throw failure(401, 'Account access changed. Sign in again.');

    // Re-authentication replaces the old token. Replaying a browser ID cannot
    // create multiple live sessions for one slot. Rollback preserves it on failure.
    if (deviceHash) await Session.updateMany({ deviceHash, revokedAt: null }, { $set: { revokedAt: now } }, { session });
    if (await activeDeviceCount(versions, config, session, now) >= deviceLimit) {
      throw failure(409, 'This studio has reached its limit of ' + deviceLimit + (deviceLimit === 1 ? ' device.' : ' devices.') +
        ' Sign out on another device or wait for an inactive session to expire, then sign in again.');
    }
    await Session.create([{ ...row, deviceHash }], { session });
  });
}
module.exports = { admitDevice, assertDeviceCapacity };
