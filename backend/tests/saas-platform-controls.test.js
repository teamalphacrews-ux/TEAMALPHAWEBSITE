const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomUUID, randomBytes } = require('node:crypto');
const { Types: { ObjectId } } = require('mongoose');
const express = require('express');
const { startRegistry } = require('./platformRegistry');

test('Super Admin controls isolate identities, studio entitlements and billing', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'requires a disposable local replica set', timeout: 45000,
}, async t => {
  await startRegistry(t);
  process.env.SAAS_ENABLED = 'true';
  process.env.JWT_SECRET = randomUUID();
  require('../saas/tenantModels').installTenantModels();
  const { Account, Workspace, Membership, Invitation, PlatformSession } = require('../saas/models');
  const { runInWorkspace, workspaceDatabase } = require('../saas/tenantContext');
  const { digest } = require('../saas/socialAuth');
  const { resolveSession } = require('../saas/access');
  const { issueSession } = require('../saas/service');
  const { createPlatformRouter } = require('../saas/platform');
  const { authLimit } = require('../saas/routes');
  const env = { NODE_ENV: 'test', FRONTEND_URL: 'http://127.0.0.1:4173', SAAS_ENABLED: 'true',
    SAAS_PLATFORM_ADMIN_EMAIL: 'operator@example.test' };
  const app = express(), disconnected = [];
  app.set('io', { disconnectAccountSessions: (...args) => disconnected.push(args) });
  app.use(express.json());
  app.use('/api/platform', createPlatformRouter({ env, authLimit }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const token = randomBytes(32).toString('hex'), actorId = digest('google:operator');
  await PlatformSession.create({ _id: digest(token), operator: digest(env.SAAS_PLATFORM_ADMIN_EMAIL), actorId,
    expiresAt: new Date(Date.now() + 60000) });
  async function api(path, body, status = 200, auth = token) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/platform/accounts' + path, {
      method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
      headers: { 'Content-Type': 'application/json', Origin: env.FRONTEND_URL, Authorization: 'Bearer ' + auth },
    });
    const data = await response.json();
    assert.equal(response.status, status, path + ' ' + data.msg);
    assert.doesNotMatch(JSON.stringify(data), /actorId|requestId|credentialVersion|loginCode|oauthSubject|databaseName|sub_test/);
    return data;
  }
  const person = (name, extra = {}) => Account.create({ firstName: name, email: name + '@example.test',
    passwordHash: randomUUID(), ...extra });
  async function studio(owner, extra = {}) {
    const _id = new ObjectId();
    const row = await Workspace.create({ _id, state: 'active', databaseName: workspaceDatabase(_id),
      name: 'Sample', slug: String(_id), ownerAccountId: owner._id, trialEndsAt: new Date(Date.now() + 86400000), ...extra });
    const local = await runInWorkspace(row, () => require('../models/User').create({ email: owner.email,
      firstName: owner.firstName, password: randomUUID(), role: 'admin', studioOwner: true }));
    const member = await Membership.create({ accountId: owner._id, workspaceId: _id, localUserId: local._id, role: 'owner' });
    return { row, signIn: device => issueSession(owner, row, member, { headers: { 'x-studio-device': device.repeat(32) } }) };
  }
  const owner = await person('owner', { loginCode: { hash: 'old' }, recoveryCode: { hash: 'old' }, resetTokenHash: 'old' });
  const other = await person('other'), staff = await person('staff');
  const a = await studio(owner, { subscriptionStatus: 'active', razorpaySubscriptionId: 'sub_test',
    razorpayPlanId: 'plan_test', razorpayPlanAmountPaise: 19900, bonusQueuedMs: 86400000, recordUsage: { projects: 12 } });
  const b = await studio(other);
  await Membership.create({ accountId: staff._id, workspaceId: b.row._id, localUserId: new ObjectId(), role: 'staff' });
  const path = '/' + owner.id, scope = path + '/plan', access = path + '/status';
  const original = await api(path);
  const plan = (snapshot, planId) => ({ workspaceId: snapshot.studios[0].workspaceId, planId,
    revision: snapshot.studios[0].planRevision, requestId: randomUUID() });
  const status = (snapshot, state) => ({ state, revision: snapshot.account.revision, requestId: randomUUID() });
  const firstSession = await a.signIn('a'), secondSession = await b.signIn('a');
  const upgrade = plan(original, 'scale');
  await api(scope, upgrade, 401, firstSession.token);
  await api(access, status(original, 'frozen'), 401, firstSession.token);
  await api(scope, { ...upgrade, planId: 'invalid' }, 400);
  await api(access, status(original, 'disabled'), 400);
  await api(access, { ...status(original, 'active'), revision: {} }, 400);
  await api(scope, { ...upgrade, workspaceId: b.row.id }, 404);
  assert.deepEqual((await api('/' + staff.id)).studios, []);
  await api('/' + staff.id + '/plan', plan(await api('/' + other.id), 'studio'), 404);

  const [up, duplicate] = await Promise.all([api(scope, upgrade), api(scope, upgrade)]);
  assert.deepEqual(up, duplicate);
  assert.equal(up.studios[0].planId, 'scale');
  assert.equal(up.studios[0].billedPlanId, 'starter');
  assert.equal(up.studios[0].planChanges.length, 1);
  assert.equal((await resolveSession(firstSession.token)).workspace.seatLimit, 20);
  await api(scope, { ...upgrade, planId: 'studio' }, 409);
  await api(scope, plan(original, 'studio'), 409);
  const plus = await api(scope, plan(up, 'studio'));
  const after = await Workspace.findById(a.row.id).select('+recordUsage +planChanges').lean();
  assert.equal(after.planChanges[0].actorId, actorId);
  assert.equal(after.seatLimit, 3);
  assert.equal(after.billedPlanId, 'starter');
  assert.equal(after.recordUsage.projects, 12);
  for (const field of ['razorpaySubscriptionId', 'razorpayPlanId', 'razorpayPlanAmountPaise', 'bonusQueuedMs', 'subscriptionStatus'])
    assert.equal(after[field], a.row[field]);
  assert.equal(+after.trialEndsAt, +a.row.trialEndsAt);
  const lower = plan(plus, 'starter');
  await Workspace.updateOne({ _id: a.row._id }, { $set: { checkoutState: 'creating' } });
  assert.match((await api(scope, lower, 409)).msg, /billing/);
  await Workspace.updateOne({ _id: a.row._id }, { $unset: { checkoutState: 1 } });
  const invite = await Invitation.create({ email: 'invite@example.test', workspaceId: a.row._id,
    role: 'staff', tokenHash: randomUUID(), invitedBy: owner._id, expiresAt: new Date(Date.now() + 60000) });
  assert.match((await api(scope, lower, 409)).msg, /seats/);
  await Invitation.updateOne({ _id: invite._id }, { $set: { state: 'cancelled' } });
  await a.signIn('b');
  assert.match((await api(scope, lower, 409)).msg, /devices/);
  assert.equal((await Workspace.findById(a.row.id)).planId, 'studio');

  const freeze = status(plus, 'frozen');
  const frozen = await api(access, freeze);
  assert.deepEqual(await api(access, freeze), frozen);
  assert.equal(frozen.account.state, 'frozen');
  assert.equal((await api('?q=owner')).accounts[0].state, 'frozen');
  assert.deepEqual(disconnected, [[owner.id, 1]]);
  const account = await Account.findById(owner.id).select('+loginCode +recoveryCode +resetTokenHash +statusChanges');
  assert.equal(account.statusChanges[0].actorId, actorId);
  for (const field of ['loginCode', 'recoveryCode', 'resetTokenHash']) assert.equal(account[field], undefined);
  await assert.rejects(resolveSession(firstSession.token), { status: 401 });
  await api(access, status(plus, 'suspended'), 409);
  const suspended = await api(access, status(frozen, 'suspended'));
  assert.equal(suspended.account.state, 'suspended');
  assert.ok(suspended.studios[0].planReason);
  assert.equal(suspended.studios[0].eligible, false);
  await api(scope, plan(suspended, 'starter'), 409);
  await api(access, status(suspended, 'frozen'), 409);
  const restored = await api(access, status(suspended, 'active'));
  assert.equal(restored.account.changes.length, 3);
  assert.equal(restored.account.state, 'active');
  await api(access, freeze, 409);
  await assert.rejects(resolveSession(firstSession.token), { status: 401 });
  // Both old sessions are invalid. A downgrade now fits, without deleting any records.
  const back = await api(scope, plan(restored, 'starter'));
  assert.equal(back.studios[0].planId, 'starter');
  assert.equal((await Workspace.findById(a.row.id)).billedPlanId, undefined);
  assert.equal((await Workspace.findById(a.row.id)).seatLimit, 1);
  await api(scope, plan(original, 'studio'), 409);
  assert.equal((await resolveSession(secondSession.token)).workspace.id, b.row.id);
  assert.equal((await Account.findById(other.id)).credentialVersion, 0);
  assert.equal((await Workspace.findById(b.row.id)).planId, 'starter');
  const trial = await api('/' + other.id);
  const trialChange = await api('/' + other.id + '/plan', plan(trial, 'studio'));
  assert.equal(trialChange.studios[0].billedPlanId, null);
  assert.equal(trialChange.studios[0].trialEndsAt, trial.studios[0].trialEndsAt);
  assert.equal(trialChange.studios[0].subscriptionStatus, 'trialing');
  const extra = await api('/' + other.id + '/days', { workspaceId: b.row.id, days: 3,
    requestId: randomUUID(), revision: trialChange.studios[0].revision });
  assert.equal(extra.studio.planChanges[0].to, 'studio');
  assert.notEqual(extra.studio.planRevision, trialChange.studios[0].planRevision);
  assert.equal((await Workspace.findById(a.row.id)).planId, 'starter');
  const staffPath = '/' + staff.id;
  const staffStatus = await api(staffPath + '/status', status(await api(staffPath), 'suspended'));
  assert.equal(staffStatus.account.state, 'suspended');
  assert.equal((await resolveSession(secondSession.token)).workspace.planId, 'studio');
  for (const protectedUser of [await person('operator'), await person('alias', { oauthProvider: 'google', oauthSubject: 'operator' }),
    await person('disabled', { state: 'disabled' })]) {
    const target = '/' + protectedUser.id, snapshot = await api(target);
    assert.ok(snapshot.account.reason);
    await api(target + '/status', status(snapshot, 'suspended'), 403);
  }
});
