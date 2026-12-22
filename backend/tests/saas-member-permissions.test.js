const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const express = require('express');
const mongoose = require('mongoose');
const id = () => new mongoose.Types.ObjectId();

test('only active Pro owners can edit scoped module access, with atomic tenant session revocation', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Requires a disposable local Mongo replica set',
}, async t => {
  await require('./platformRegistry').startRegistry(t);
  Object.assign(process.env, { SAAS_ENABLED: 'true', JWT_SECRET: randomUUID() });
  require('../saas/tenantModels').installTenantModels();
  const { runInWorkspace, workspaceDatabase } = require('../saas/tenantContext');
  const { Account, Membership, Workspace } = require('../saas/models');
  const { issueSession } = require('../saas/service');
  const User = require('../models/User');
  const app = express();
  app.use(express.json(), require('../saas/access').createWorkspaceMiddleware());
  app.use('/api/saas', require('../saas/routes'));
  app.use('/api', require('../routes/contactRoutes'));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  async function api(token, path, status = 200, body) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
      method: body === undefined ? 'GET' : 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, status, data.msg || data.error);
    if (status === 200 && path.endsWith('/permissions')) assert.equal(response.headers.get('cache-control'), 'no-store');
    return data;
  }
  async function studio() {
    const _id = id();
    return Workspace.create({ _id, databaseName: workspaceDatabase(_id), name: 'Studio', slug: String(_id),
      ownerAccountId: id(), state: 'active', subscriptionStatus: 'active', trialEndsAt: new Date(0), planId: 'scale' });
  }
  async function join(workspace, role, localUserId = id()) {
    const accountId = role === 'owner' ? workspace.ownerAccountId : id();
    const email = accountId + '@example.test';
    const account = await Account.create({ _id: accountId, firstName: 'Test', email, passwordHash: randomUUID() });
    await runInWorkspace(workspace, () => User.create({ _id: localUserId, role: 'admin', firstName: 'Test',
      email, password: randomUUID(), studioOwner: role === 'owner' }));
    const member = await Membership.create({ workspaceId: workspace._id, accountId, localUserId, role });
    const login = () => issueSession(account, workspace, member, { headers: {} });
    return { login, member, path: 'saas/members/' + member._id + '/permissions', token: (await login()).token };
  }
  const north = await studio(), south = await studio();
  const owner = await join(north, 'owner'), staff = await join(north, 'staff'), admin = await join(north, 'admin');
  const other = await join(south, 'staff', staff.member.localUserId);
  const second = await staff.login();
  const disconnected = [];
  const sockets = [owner, staff, admin].map(({ member }) => ({
    user: { id: String(member.localUserId) }, disconnect: () => disconnected.push(member.role),
  }));
  app.set('io', { sockets: { sockets } });
  const permissions = await api(owner.token, staff.path);
  assert.equal(permissions.moduleAccess, null);
  assert.ok(permissions.modules.includes('contacts'));
  assert.ok(permissions.modules.includes('teamChat'));
  assert.ok(!permissions.modules.includes('team'));
  const change = { moduleAccess: ['contacts', 'calendar', 'teamChat'] };
  for (const actor of [staff, admin]) {
    await api(actor.token, staff.path, 403);
    await api(actor.token, staff.path, 403, change);
  }
  for (const target of [owner, other]) {
    await api(owner.token, target.path, 404);
    await api(owner.token, target.path, 404, change);
  }
  for (const input of [{}, { ...change, role: 'owner' }, { ...change, workspaceId: south._id },
    { moduleAccess: ['contacts', 'contacts'] }, { moduleAccess: 'calendar' }, { moduleAccess: ['team'] },
    { moduleAccess: ['unknown'] }]) await api(owner.token, staff.path, 400, input);

  const database = mongoose.connection.getClient().db(north.databaseName);
  // Reject revocations in this disposable database and verify the whole change rolls back.
  await database.command({ collMod: 'adminsessions', validator: { revokedAt: { $exists: false } } });
  await api(owner.token, staff.path, 503, change);
  await database.command({ collMod: 'adminsessions', validator: {} });
  assert.equal((await api(owner.token, staff.path)).moduleAccess, null);
  assert.deepEqual(disconnected, []);
  await api(staff.token, 'studio-projects');
  assert.deepEqual((await api(owner.token, staff.path, 200, change)).moduleAccess, change.moduleAccess);
  assert.deepEqual(disconnected, ['staff']);
  for (const { token } of [staff, second]) await api(token, 'contacts', 401);
  assert.equal(await database.collection('adminsessions').countDocuments({
    user: staff.member.localUserId, revokedAt: { $type: 'date' },
  }), 2);
  await api(other.token, 'studio-projects');
  const restricted = await staff.login();
  assert.deepEqual(restricted.user.moduleAccess, change.moduleAccess);
  await api(restricted.token, 'contacts');
  await api(restricted.token, 'studio-projects', 403);
  await api(owner.token, staff.path, 200, { moduleAccess: ['teamChat', 'calendar', 'contacts'] });
  await api(restricted.token, 'contacts'); // an idempotent retry preserves the current session
  assert.deepEqual(disconnected, ['staff']);

  const plan = values => Workspace.updateOne({ _id: north._id }, { $set: values });
  for (const planId of ['studio', 'starter']) {
    await plan({ planId });
    await api(owner.token, staff.path, 403);
    await api(owner.token, staff.path, 403, { moduleAccess: null });
    await api(restricted.token, 'studio-projects', 403);
  }
  await plan({ planId: 'scale', subscriptionStatus: 'expired' });
  await api(owner.token, staff.path, 402, { moduleAccess: null });
  await plan({ subscriptionStatus: 'active' });
  await api(owner.token, staff.path, 200, { moduleAccess: null });
  await api(restricted.token, 'contacts', 401);
  await api((await staff.login()).token, 'studio-projects');
  await api(owner.token, admin.path, 200, { moduleAccess: [] });
  await api((await admin.login()).token, 'contacts', 403);
  await database.collection('users').updateOne({ _id: admin.member.localUserId }, { $set: { accountDisabled: true } });
  await api(owner.token, admin.path, 404, change);
  await Membership.updateOne({ _id: staff.member._id }, { $set: { state: 'removed' } });
  await api(owner.token, staff.path, 404, change);
});
