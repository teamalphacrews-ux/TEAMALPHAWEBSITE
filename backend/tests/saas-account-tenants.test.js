const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { Account, Membership, CalendarBinding, ResetAsset } = require('../saas/models');
const PushDevice = require('../models/StudioPushDevice');
const { workspaceDatabase } = require('../saas/tenantContext');
const { inspectOwnedStudio, deleteTenantIdentity } = require('../saas/accountTenants');

const id = () => new mongoose.Types.ObjectId();
function scope() {
  const workspace = { _id: id(), name: 'North', ownerAccountId: id(), state: 'active' };
  workspace.databaseName = workspaceDatabase(workspace._id);
  const owner = { _id: id(), accountId: workspace.ownerAccountId, localUserId: id(),
    workspaceId: workspace._id, role: 'owner', state: 'active' };
  return { workspace, owner };
}

test('tenant deletion rejects a mismatched scope and requires an active transaction', async () => {
  const { workspace, owner } = scope();
  assert.match(await inspectOwnedStudio({ ...workspace, databaseName: 'legacy' }, owner), /North/);
  assert.match(await inspectOwnedStudio(workspace, { ...owner, workspaceId: id() }), /North/);
  await assert.rejects(deleteTenantIdentity(workspace, owner), { status: 409 });
});

// STUDIO_AUDIT_MONGO_PORT must point to a disposable loopback replica set.
test('owner closure and member cleanup respect business data and studio boundaries', {
  skip: !process.env.STUDIO_AUDIT_MONGO_PORT && 'Requires a disposable local Mongo replica set',
}, async t => {
  const port = Number(process.env.STUDIO_AUDIT_MONGO_PORT);
  assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
  const { workspace, owner } = scope();
  const registry = 'audit_identity_' + id();
  await mongoose.connect('mongodb://127.0.0.1:' + port + '/' + registry, { directConnection: true, serverSelectionTimeoutMS: 3000 });
  const db = mongoose.connection.getClient().db(workspace.databaseName);
  t.after(async () => {
    await db.dropDatabase();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  const users = db.collection('users');
  const sessions = db.collection('adminsessions');
  const gmail = db.collection('gmailconnections');
  const workspaceKey = String(workspace._id);
  const close = member => mongoose.connection.transaction(session => deleteTenantIdentity(workspace, member, session));
  async function add(member) {
    const email = String(member.accountId) + '@example.test';
    await Account.collection.insertOne({ _id: member.accountId, email });
    await Membership.create(member);
    await users.insertOne({ _id: member.localUserId, role: 'admin', email, studioOwner: member.role === 'owner' });
    await sessions.insertOne({ user: member.localUserId });
    await gmail.insertOne({ userId: member.localUserId });
    await PushDevice.collection.insertOne({ tokenHash: String(id()), workspaceKey, userId: String(member.localUserId) });
  }
  await add(owner);
  await db.collection('studioconfigs').insertOne({ key: 'studio', logoUrl: '/assets/studio-os-mark.svg' });
  await CalendarBinding.create({ _id: 'test', workspaceId: workspace._id });
  assert.equal(await inspectOwnedStudio({ ...workspace, setupStep: 1 }, owner), null);
  await PushDevice.collection.insertOne({ tokenHash: String(id()), workspaceKey: 'legacy', userId: String(owner.localUserId) });

  const member = { ...owner, _id: id(), localUserId: id(), accountId: id(), role: 'staff' };
  await add(member);
  await assert.rejects(close(owner), { status: 409 });
  const duplicate = { ...member, _id: id(), accountId: id(), state: 'removed' };
  await Membership.create(duplicate);
  await assert.rejects(close(member), { status: 409 });
  await Membership.deleteOne({ _id: duplicate._id });
  await users.updateOne({ _id: member.localUserId }, { $set: { studioOwner: true } });
  await assert.rejects(close(member), { status: 409 });
  await users.updateOne({ _id: member.localUserId }, { $set: { studioOwner: false } });
  await db.collection('invoices').insertOne({ createdBy: member.localUserId });
  await assert.rejects(mongoose.connection.transaction(async session => {
    await deleteTenantIdentity(workspace, member, session);
    throw Error('simulated rollback');
  }), /simulated rollback/);
  assert.equal(await users.countDocuments(), 2);
  await Membership.updateOne({ _id: member._id }, { $set: { state: 'removed' } });
  member.state = 'removed';
  await close(member);
  await Membership.deleteOne({ _id: member._id });
  assert.equal(await users.countDocuments(), 1);
  assert.ok(await users.findOne({ _id: owner.localUserId }));
  assert.equal(await sessions.countDocuments(), 1);
  assert.ok(await gmail.findOne({ userId: owner.localUserId }));
  assert.equal(await gmail.countDocuments(), 1);
  assert.equal(await PushDevice.countDocuments({ workspaceKey }), 1);
  assert.equal(await CalendarBinding.countDocuments(), 1);
  assert.equal(await db.collection('invoices').countDocuments(), 1);

  for (const name of ['invoices', 'future_module', 'studioprofileimages', 'workspaceuploadstores', 'recoveryrecords']) {
    const collection = db.collection(name);
    if (name !== 'invoices') await collection.insertOne({ data: 'fixture' });
    assert.match(await inspectOwnedStudio(workspace, owner), /North.*Settings > Data Management > Reset Studio Data/);
    await assert.rejects(close(owner), { status: 409 });
    assert.equal(await collection.countDocuments(), 1);
    await collection.deleteMany({});
  }
  await ResetAsset.create({ workspaceId: workspace._id, revision: 1, descriptor: { example: true } });
  await assert.rejects(close(owner), { status: 409 });
  await ResetAsset.deleteMany({ workspaceId: workspace._id });
  await db.collection('studioconfigs').updateOne({ key: 'studio' }, { $set: { profilePhotoUrl: '/api/studio/profile-images/' + id() } });
  await assert.rejects(close(owner), { status: 409 });
  await db.collection('studioconfigs').updateOne({ key: 'studio' }, { $unset: { profilePhotoUrl: 1 } });
  await add({ ...member, _id: id(), localUserId: id(), accountId: id(), state: 'removed' });
  assert.equal(await inspectOwnedStudio({ ...workspace, lastResetAt: new Date() }, owner), null);
  await close(owner);
  for (const { name } of await db.listCollections().toArray()) assert.equal(await db.collection(name).countDocuments(), 0, name);
  assert.equal(await PushDevice.countDocuments({ workspaceKey }), 0);
  assert.equal(await PushDevice.countDocuments({ workspaceKey: 'legacy' }), 1);
  assert.equal(await CalendarBinding.countDocuments(), 0);
});
