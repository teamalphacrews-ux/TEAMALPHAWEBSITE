const mongoose = require('mongoose');
const { Account, Membership, CalendarBinding, WhatsAppBinding, ResetAsset } = require('./models');
const PushDevice = require('../models/StudioPushDevice');
const { workspaceDatabase } = require('./tenantContext');

const blocked = message => Object.assign(new Error(message), { status: 409, code: 'ACCOUNT_TENANT_BLOCKED' });
const ambiguous = workspace => blocked(`We could not verify account ownership in ${workspace?.name || 'this studio'}. Contact support before deleting your account.`);
const resetFirst = workspace => blocked(`${workspace.name} still has studio records or uploads. Save any data you need, then use Settings > Data Management > Reset Studio Data in that studio before deleting your account.`);
const same = (a, b) => String(a) === String(b);
const validId = value => mongoose.isObjectIdOrHexString(value);
const credentials = ['gmailconnections', 'gmailoauthnonces', 'drivebackupconnections', 'drivebackupoauthnonces', 'oauthstatenonces'];

// Only server-loaded memberships can select a local user. In particular, email
// alone cannot establish which account owns an old or re-invited local profile.
async function identity(workspace, member, session) {
  const owner = member?.role === 'owner';
  if (![workspace?._id, workspace?.ownerAccountId, member?._id, member?.accountId, member?.localUserId].every(validId) ||
      !same(member.workspaceId, workspace._id) || !['owner', 'admin', 'staff'].includes(member.role) ||
      !['active', 'removed'].includes(member.state) || owner !== same(workspace.ownerAccountId, member.accountId) ||
      (owner && (member.state !== 'active' || workspace.state !== 'active'))) throw ambiguous(workspace);

  const name = workspaceDatabase(workspace._id);
  if (name !== workspace.databaseName || name === mongoose.connection.name?.toLowerCase()) throw ambiguous(workspace);
  const db = mongoose.connection.getClient().db(name);
  if (db.databaseName !== name) throw ambiguous(workspace);

  const userId = new mongoose.Types.ObjectId(member.localUserId);
  const links = await Membership.find({ workspaceId: workspace._id, ...(!owner && { localUserId: userId }) })
    .select('accountId localUserId role state').session(session).lean();
  const self = links.find(row => same(row._id, member._id));
  if (!self || !same(self.accountId, member.accountId) || !same(self.localUserId, userId) ||
      self.role !== member.role || self.state !== member.state ||
      links.some(row => !validId(row.localUserId) || !validId(row.accountId) ||
        (row !== self && (!owner || row.state !== 'removed' || !['admin', 'staff'].includes(row.role)))) ||
      new Set(links.map(row => String(row.localUserId))).size !== links.length) throw ambiguous(workspace);

  const user = await db.collection('users').findOne({ _id: userId, role: 'admin' },
    { session, projection: { email: 1, studioOwner: 1 } });
  if (!user?.email || typeof user.email !== 'string' || (user.studioOwner ?? false) !== owner ||
      !await Account.exists({ _id: member.accountId, email: user.email }).session(session)) throw ambiguous(workspace);
  return { db, owner, userId, links };
}

// Explicit metadata allowlist. A reset keeps the owner and historical team
// accounts, but clears client users, business records, files and backup copies.
// Never infer emptiness from lastResetAt: a new record may have arrived since.
async function emptyStudio(workspace, { db, owner, userId, links }, session) {
  if (!owner) throw ambiguous(workspace);
  if (workspace.resetCleanupPending || await ResetAsset.exists({ workspaceId: workspace._id }).session(session))
    throw resetFirst(workspace);
  const ids = links.map(row => row.localUserId);
  const metadata = new Map([
    ['users', { _id: { $in: ids }, role: 'admin', leadId: null, galleryTag: null, cloudLink: null, cloudPassword: null,
      $or: [{ _id: userId, studioOwner: true }, { _id: { $ne: userId }, studioOwner: { $ne: true } }] }],
    ['adminsessions', { user: { $in: ids } }],
    ...credentials.map(name => [name, { userId: { $in: ids } }]),
    ['studiooperationleases', { expiresAt: { $type: 'date' } }],
    ['studioassistantconnections', { _id: { $in: ['openai', 'claude'] } }],
    ['notifications', { type: 'System', eventKey: /^studio-briefing:\d{4}-\d{2}-\d{2}$/ }],
  ]);

  // Uploads create a workspaceuploadstores marker before the provider call.
  // That collection and binary profile images are deliberately NOT metadata.
  // Check older in-app references as well, without contacting a provider.
  const config = await db.collection('studioconfigs').findOne({ key: 'studio' },
    { session, projection: { logoUrl: 1, profilePhotoUrl: 1, coverImage: 1 } });
  if (!config) throw ambiguous(workspace);
  metadata.set('studioconfigs', { _id: config._id, key: 'studio' });
  for (const url of [config.logoUrl, config.profilePhotoUrl, config.coverImage]) {
    if (url != null && (typeof url !== 'string' || /\/api\/studio\/profile-images\/|\/studio-x-os\/workspaces\/|\/uploads\/|res\.cloudinary\.com\//i.test(url)))
      throw resetFirst(workspace);
  }

  // MongoDB does not support listCollections within a transaction. The caller
  // holds the exclusive gate throughout deletion. All row checks use its session.
  const names = await db.listCollections({}, { nameOnly: true }).toArray();
  const removable = new Map();
  for (const { name, type } of names) {
    if (name.startsWith('system.')) continue;
    if (type !== 'collection') throw ambiguous(workspace);
    const filter = metadata.get(name);
    const other = await db.collection(name).findOne(filter ? { $nor: [filter] } : {},
      { session, projection: { _id: 1 } });
    if (other) throw resetFirst(workspace);
    if (filter) removable.set(name, filter);
  }
  if (!removable.has('users') || !removable.has('studioconfigs')) throw ambiguous(workspace);
  return removable;
}

async function inspectOwnedStudio(workspace, member, session = null) {
  try {
    await emptyStudio(workspace, await identity(workspace, member, session), session);
    return null;
  } catch (error) {
    if (error.code === 'ACCOUNT_TENANT_BLOCKED') return error.message;
    if (session) throw error; // Preserve transaction retry labels.
    return `We could not check the contents of ${workspace?.name || 'this studio'}. Try again before deleting your account.`;
  }
}

async function deleteTenantIdentity(workspace, member, session) {
  if (!session?.inTransaction?.()) throw ambiguous(workspace);
  const target = await identity(workspace, member, session);
  const { db, owner, userId } = target;
  const filters = owner ? await emptyStudio(workspace, target, session) : new Map([
    ['users', { _id: userId, role: 'admin', studioOwner: { $ne: true } }],
    ['adminsessions', { user: userId }],
    ...credentials.map(name => [name, { userId }]),
  ]);
  for (const [name, filter] of filters) {
    const collection = db.collection(name);
    const result = await collection.deleteMany(filter, { session });
    if ((name === 'users' && !result.deletedCount) ||
        await collection.findOne(owner ? {} : filter, { session, projection: { _id: 1 } })) throw ambiguous(workspace);
  }
  await PushDevice.deleteMany({ workspaceKey: String(workspace._id), ...(!owner && { userId: String(userId) }) }, { session });
  if (owner) {
    await CalendarBinding.deleteMany({ workspaceId: workspace._id }, { session });
    await WhatsAppBinding.deleteMany({ workspaceId: workspace._id }, { session });
    await require('./models').MuseGrant.deleteOne({ _id: workspace._id }, { session });
  }
}

module.exports = { inspectOwnedStudio, deleteTenantIdentity };
