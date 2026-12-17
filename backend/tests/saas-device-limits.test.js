const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { Types: { ObjectId } } = require('mongoose');
const { planLimits } = require('../saas/plans');

test('stale workspace fields cannot advertise or reserve seats above the current plan', () => {
  assert.deepEqual(planLimits({ planId: 'starter', seatLimit: 5 }), { seatLimit: 1, deviceLimit: 1 });
  assert.deepEqual(planLimits({ planId: 'studio', seatLimit: 15 }), { seatLimit: 3, deviceLimit: 6 });
  assert.deepEqual(planLimits({ planId: 'scale', seatLimit: 50 }), { seatLimit: 20, deviceLimit: 30 });
  assert.throws(() => planLimits({ planId: 'other' }), { status: 409 });
});

test('concurrent device slots are shared by the studio, isolated from other studios and reclaimable', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'requires a disposable local replica set',
}, async t => {
  await require('./platformRegistry').startRegistry(t);
  process.env.SAAS_ENABLED = 'true';
  process.env.JWT_SECRET = randomUUID();
  require('../saas/tenantModels').installTenantModels();
  const models = require('../saas/models');
  const { workspaceDatabase, runInWorkspace } = require('../saas/tenantContext');
  const { createWorkspaceMiddleware } = require('../saas/access');
  const service = require('../saas/service');
  const User = require('../models/User');
  const Session = require('../models/AdminSession');
  const express = require('express');
  const app = express();
  app.use(express.json(), createWorkspaceMiddleware({ models }));
  app.use('/api/studio/security', require('../routes/studioSecurityRoutes'));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const api = (token, method, path) => fetch('http://127.0.0.1:' + server.address().port + '/api/studio/security/' + path,
    { method, headers: { Authorization: 'Bearer ' + token } });

  async function studio(planId) {
    const id = new ObjectId();
    return models.Workspace.create({ _id: id, state: 'active', name: 'Test', slug: String(id), planId,
      ownerAccountId: new ObjectId(), databaseName: workspaceDatabase(id), trialEndsAt: new Date(Date.now() + 86400000) });
  }
  async function member(workspace, role = 'owner') {
    const id = role === 'owner' ? workspace.ownerAccountId : new ObjectId();
    const email = id + '@example.test';
    const account = await models.Account.create({ _id: id, firstName: 'Test', email, passwordHash: randomUUID() });
    const user = await runInWorkspace(workspace, () => User.create({ email, firstName: 'Test', password: randomUUID(), role: 'admin', studioOwner: role === 'owner' }));
    const membership = await models.Membership.create({ workspaceId: workspace._id, accountId: id, localUserId: user._id, role });
    const login = device => service.issueSession(account, workspace, membership, { headers: { 'x-studio-device': device } });
    return { login, user, account };
  }
  const device = i => i.toString(16).padStart(32, '0');
  const full = { status: 409, message: /device/ };
  const a = await studio('starter'), b = await studio('starter');
  const one = await member(a), two = await member(b);
  const first = await one.login(device(1));
  const second = await two.login(device(1));
  await assert.rejects(one.login(device(2)), full);
  await assert.rejects(one.login('malformed'), full);
  await assert.rejects(one.login(), full);
  const replacement = await one.login(device(1));
  assert.equal((await api(first.token, 'GET', 'sessions')).status, 401);
  assert.equal((await api(second.token, 'GET', 'sessions')).status, 200);
  assert.equal((await api(replacement.token, 'POST', 'logout')).status, 200);
  const race = await Promise.allSettled([one.login(device(2)), one.login(device(3))]);
  assert.equal(race.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(race.find(r => r.status === 'rejected').reason.status, 409);
  const ageCurrent = changes => runInWorkspace(a, () => Session.updateMany({ revokedAt: null }, { $set: changes }));
  await ageCurrent({ lastSeenAt: new Date(Date.now() - 2 * 3600000) });
  await one.login(device(4));
  await ageCurrent({ expiresAt: new Date(Date.now() - 1) });
  await one.login(device(5));
  await models.Account.updateOne({ _id: one.account._id }, { $inc: { credentialVersion: 1 } });
  one.account.credentialVersion++;
  await one.login(device(6));
  await runInWorkspace(a, () => User.updateOne({ _id: one.user._id }, { $inc: { sessionVersion: 1 } }));
  await one.login(device(7));
  await assert.rejects(two.login(device(2)), full);
  const plus = await studio('studio');
  const owner = await member(plus), staff = await member(plus, 'staff');
  for (let i = 0; i < 5; i++) await owner.login(device(i));
  await staff.login(device(5));
  await assert.rejects(staff.login(device(6)), full);
  await assert.rejects(owner.login(device(6)), full);
  // Always use the latest server plan, even if the request has a stale workspace.
  await models.Workspace.updateOne({ _id: plus._id }, { $set: { planId: 'scale', seatLimit: 20 } });
  for (let i = 6; i < 30; i++) await staff.login(device(i));
  await assert.rejects(owner.login(device(30)), full);
});
