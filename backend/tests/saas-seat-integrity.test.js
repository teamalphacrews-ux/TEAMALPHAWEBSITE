const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { once } = require('node:events');

// Opt in with a disposable loopback replica set. All records go into fresh databases.
test('SaaS onboarding, seat changes and subscription webhooks preserve committed state on retries', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && !process.env.STUDIO_AUDIT_MONGO_PORT && 'Requires a disposable local Mongo replica set',
}, async t => {
  const mongoose = require('mongoose');
  const express = require('express');
  Object.assign(process.env, { SAAS_ENABLED: 'true', SAAS_SIGNUP_ENABLED: 'true',
    FRONTEND_URL: 'http://localhost', JWT_SECRET: crypto.randomBytes(32).toString('hex') });
  require('../saas/tenantModels').installTenantModels(mongoose);
  const models = require('../saas/models');
  const routes = require('../saas/routes');
  const { createWorkspaceMiddleware } = require('../saas/access');
  const service = require('../saas/service');
  const app = express();
  app.use(express.json({ verify: (req, _res, bytes) => { req.rawBody = bytes; } }), createWorkspaceMiddleware({ models }));
  app.use('/api/saas', routes);
  if (process.env.STUDIO_AUDIT_MONGOD) {
    await require('./platformRegistry').startRegistry(t);
  } else {
    const port = Number(process.env.STUDIO_AUDIT_MONGO_PORT);
    assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
    const controlDatabase = 'audit_seats_' + crypto.randomBytes(8).toString('hex');
    await mongoose.connect('mongodb://127.0.0.1:' + port + '/' + controlDatabase,
      { directConnection: true, serverSelectionTimeoutMS: 3000 });
  }
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let tenant;
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    if (process.env.STUDIO_AUDIT_MONGOD) return; // startRegistry owns the disposable data directory.
    if (tenant) await mongoose.connection.useDb(tenant, { useCache: true }).dropDatabase();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  const api = async (path, method, body, token) => {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/saas/' + path, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  };
  const signup = await api('signup', 'POST', { firstName: 'Test', lastName: 'Owner', studioName: 'Fixture',
    email: 'owner@example.test', password: 'fixture-password-owner' });
  assert.equal(signup.status, 201, signup.data.msg);
  const token = signup.data.token;
  const workspaceId = signup.data.user.workspace.id;
  tenant = 'studio_' + workspaceId;
  const setup = await api('setup', 'GET', undefined, token);
  assert.equal(setup.status, 200, setup.data.msg);
  for (const step of [1, 2]) {
    const saved = await api('setup', 'PATCH', { step, details: {} }, token);
    assert.equal(saved.status, 200, saved.data.msg);
  }
  const finished = await api('setup/complete', 'POST', { details: {} }, token);
  assert.equal(finished.status, 200, finished.data.msg);
  const seats = async () => (await models.Workspace.findById(workspaceId)).seatsReserved;
  const invite = email => api('invitations', 'POST', { email, role: 'staff' }, token);
  const starter = await models.Workspace.findById(workspaceId);
  assert.equal(starter.planId, 'starter');
  assert.equal(starter.seatLimit, 1);
  assert.equal((await invite('blocked@example.test')).status, 409);
  // Previously provisioned Starter studios stored five seats. Both the displayed
  // limit and the atomic invitation check must use the current one-seat cap.
  await models.Workspace.updateOne({ _id: workspaceId }, { $set: { seatLimit: 5 } });
  assert.equal((await api('workspace', 'GET', undefined, token)).data.seats.limit, 1);
  assert.equal((await invite('legacy@example.test')).status, 409);
  assert.equal(await seats(), 1);

  const subscriptionId = 'sub_Fixture', planId = 'plan_Fixture';
  Object.assign(process.env, { SAAS_STUDIO_MONTHLY_INR: '399', RAZORPAY_STUDIO_PLAN_ID: planId,
    SAAS_RAZORPAY_MODE: 'test', RAZORPAY_KEY_ID: 'rzp_test_fixture', RAZORPAY_KEY_SECRET: 'fixture-only', RAZORPAY_WEBHOOK_SECRET: 'fixture-webhook' });
  const originalFetch = global.fetch;
  let providerStatus = 'created', providerReads = 0, providerCreations = 0;
  t.mock.method(global, 'fetch', (url, options) => {
    if (url.startsWith('http://127.0.0.1:')) return originalFetch(url, options);
    if (options.method === 'POST') {
      assert.equal(url, 'https://api.razorpay.com/v1/subscriptions');
      const payload = JSON.parse(options.body);
      assert.equal(payload.plan_id, planId);
      assert.equal(payload.notes.workspaceId, workspaceId);
      providerCreations++;
      return Response.json({ id: subscriptionId, status: providerStatus, plan_id: planId, quantity: 1, total_count: 120, notes: { workspaceId } });
    }
    assert.equal(options.method, 'GET');
    providerReads++;
    if (url === 'https://api.razorpay.com/v1/subscriptions/' + subscriptionId) {
      return Response.json({ id: subscriptionId, status: providerStatus, plan_id: planId, quantity: 1, total_count: 120, notes: { workspaceId } });
    }
    assert.equal(url, 'https://api.razorpay.com/v1/plans/' + planId);
    return Response.json({ id: planId, period: 'monthly', interval: 1, item: { currency: 'INR', amount: 39900 } });
  });
  const event = (eventId, reportedStatus) => {
    const body = JSON.stringify({ payload: { subscription: { entity: { id: subscriptionId, status: reportedStatus, notes: { workspaceId } } } } });
    return fetch('http://127.0.0.1:' + server.address().port + '/api/saas/billing/webhook', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-razorpay-event-id': eventId,
        'x-razorpay-signature': crypto.createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(body).digest('hex') },
      body,
    });
  };
  await models.Workspace.updateOne({ _id: workspaceId }, { $set: { checkoutState: 'creating' } });
  assert.equal((await event('fixture-first', 'paused')).status, 503);
  assert.equal(await models.BillingEvent.exists({ _id: 'fixture-first' }), null);
  assert.equal(providerReads, 0);
  await models.Workspace.updateOne({ _id: workspaceId }, { $unset: { checkoutState: 1 } });
  const checkout = () => api('billing/checkout', 'POST', { planId: 'studio' }, token);
  assert.equal((await checkout()).data.monthlyAmount, 399);
  let synced = await models.Workspace.findById(workspaceId);
  assert.equal(synced.pendingRazorpayPlanId, planId);
  assert.equal(synced.pendingRazorpayPlanAmountPaise, 39900);
  Object.assign(process.env, { RAZORPAY_STUDIO_PLAN_ID: 'plan_Replacement', SAAS_STUDIO_MONTHLY_INR: '3000' });
  const resumed = await checkout();
  assert.equal(resumed.status, 200);
  assert.equal(resumed.data.monthlyAmount, 399);
  assert.equal(resumed.data.subscriptionId, subscriptionId);
  const refresh = () => api('billing/refresh', 'POST', { planId: 'studio', mode: 'test' }, token);
  providerStatus = 'authenticated';
  assert.equal((await refresh()).data.checkoutStatus, 'processing');
  assert.equal((await models.Workspace.findById(workspaceId)).pendingSubscriptionId, subscriptionId);
  assert.equal(providerCreations, 1);
  providerStatus = 'active';
  assert.equal((await event('fixture-first', 'paused')).status, 200);
  // A status check which resolved the owner's session before the webhook must
  // lose its pending-only lease once the checkout has been promoted.
  const readsAfterWebhook = providerReads;
  await assert.rejects(require('../saas/billing').refreshSubscription(synced, subscriptionId, { pendingOnly: true }), { status: 409 });
  assert.equal(providerReads, readsAfterWebhook);
  synced = await models.Workspace.findById(workspaceId);
  assert.equal(synced.subscriptionStatus, 'active');
  assert.equal(synced.seatLimit, 3);
  assert.equal(synced.razorpayPlanId, planId);
  assert.equal(synced.razorpayPlanAmountPaise, 39900);
  assert.equal(synced.pendingRazorpayPlanId, undefined);
  const reads = providerReads;
  assert.equal((await refresh()).status, 409);
  assert.equal((await event('fixture-first', 'paused')).status, 200);
  assert.equal(providerReads, reads);

  // One seat is held by the owner. Reserve one more, then race for the last.
  const held = await invite('held@example.test');
  assert.equal(held.status, 201, held.data.msg);
  const pair = await Promise.all([invite('one@example.test'), invite('two@example.test')]);
  assert.deepEqual(pair.map(r => r.status).sort(), [201, 409]);
  assert.equal(await seats(), 3);
  const id = pair.find(r => r.status === 201).data.invitation.id;
  const cancel = () => api('invitations/' + id, 'DELETE', undefined, token);
  const release = t.mock.method(models.Workspace, 'updateOne', async () => { throw new Error('Synthetic storage failure'); });
  const failed = await cancel();
  release.mock.restore();
  assert.equal(failed.status, 503);
  assert.equal((await models.Invitation.findById(id)).state, 'pending');
  assert.equal(await seats(), 3);
  assert.equal((await cancel()).status, 200);
  assert.equal((await cancel()).status, 404);
  assert.equal(await seats(), 2);
  assert.equal((await api('invitations/' + held.data.invitation.id, 'DELETE', undefined, token)).status, 200);
  assert.equal(await seats(), 1);
  const stale = await invite('expired@example.test');
  assert.equal(stale.status, 201, stale.data.msg);
  await models.Invitation.updateOne({ _id: stale.data.invitation.id }, { $set: { expiresAt: new Date(0) } });
  await Promise.all([service.expireInvitations(workspaceId), service.expireInvitations(workspaceId)]);
  assert.equal(await seats(), 1);
  const joining = await invite('staff@example.test');
  assert.equal(joining.status, 201, joining.data.msg);
  const inviteToken = new URL(joining.data.acceptUrl).pathname.split('/').at(-1);
  const accept = () => api('invitations/' + inviteToken + '/accept', 'POST', { firstName: 'Test', lastName: 'Staff', password: 'fixture-password-staff' });
  // A pending invitation created before the limits changed cannot exceed today's cap.
  await models.Workspace.updateOne({ _id: workspaceId }, { $set: { planId: 'starter', seatLimit: 5 } });
  assert.equal((await accept()).status, 409);
  assert.equal(await models.Account.exists({ email: 'staff@example.test' }), null);
  assert.equal((await models.Invitation.findById(joining.data.invitation.id)).state, 'pending');
  assert.equal(await seats(), 2);
  await models.Workspace.updateOne({ _id: workspaceId }, { $set: { planId: 'studio', seatLimit: 3 } });
  const join = await accept();
  assert.equal(join.status, 200, join.data.msg);
  assert.equal((await models.Invitation.findById(joining.data.invitation.id)).state, 'accepted');
  assert.equal(await seats(), 2);
  const member = await models.Membership.findOne({ workspaceId, role: 'staff' });
  const removed = await api('members/' + member._id, 'PATCH', { role: 'removed' }, token);
  assert.equal(removed.status, 200, removed.data.msg);
  assert.equal(await seats(), 1);
  assert.equal((await api('workspace', 'GET', undefined, join.data.token)).status, 401);

  providerStatus = 'cancelled';
  assert.equal((await event('fixture-delayed', 'active')).status, 200);
  synced = await models.Workspace.findById(workspaceId);
  assert.equal(synced.subscriptionStatus, 'cancelled');
  assert.equal((await invite('renew@example.test')).status, 402);
  assert.equal(await models.BillingEvent.countDocuments({}), 2);
  const { reconcileWorkspaceSeats } = require('../scripts/reconcileWorkspaceSeats');
  await models.Workspace.updateOne({ _id: workspaceId }, { $set: { seatsReserved: 3 } });
  const dry = await reconcileWorkspaceSeats(workspaceId);
  assert.deepEqual(dry, { previous: 3, expected: 1, members: 1, pending: 0, applied: false });
  assert.equal(await seats(), 3);
  const repaired = await reconcileWorkspaceSeats(workspaceId, { apply: true });
  assert.equal(repaired.applied, true);
  assert.equal(await seats(), 1);
  assert.equal((await reconcileWorkspaceSeats(workspaceId, { apply: true })).applied, false);
});
