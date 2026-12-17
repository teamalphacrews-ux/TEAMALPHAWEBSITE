const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const { summary, grant, bonusTransition } = require('../saas/platformAccess');
const { accessStatus } = require('../saas/plans');
const { refreshSubscription } = require('../saas/billing');
const { Account, Workspace, Membership } = require('../saas/models');

const day = 86_400_000;
test('complimentary time expires exactly and never overrides a suspension or missed payment', () => {
  const now = Date.now();
  const studio = { state: 'active', trialEndsAt: new Date(0), bonusUntil: new Date(now + day) };
  for (const subscriptionStatus of ['cancelled', 'expired', 'trialing']) {
    const offered = { ...studio, subscriptionStatus };
    assert.equal(accessStatus(offered, now), 'trialing');
    assert.equal(accessStatus(offered, now + day), 'read_only');
    assert.equal(accessStatus({ ...offered, state: 'suspended' }, now), 'suspended');
  }
  for (const subscriptionStatus of ['past_due', 'pending']) {
    assert.equal(accessStatus({ ...studio, subscriptionStatus }, now), 'read_only');
  }
});

test('paying early banks only unused bonus time, never a second trial', () => {
  const now = Date.now();
  const studio = { subscriptionStatus: 'trialing', trialEndsAt: new Date(now + day), bonusUntil: new Date(now + 4 * day) };
  assert.deepEqual(bonusTransition(studio, 'active', now), { bonusQueuedMs: 3 * day, bonusUntil: null });
  assert.equal(bonusTransition(studio, 'active', now + 2.5 * day).bonusQueuedMs, 1.5 * day);
  assert.equal(bonusTransition(studio, 'active', now + 5 * day).bonusQueuedMs, 0);
  const paid = { subscriptionStatus: 'active', bonusQueuedMs: 3 * day };
  assert.deepEqual(bonusTransition(paid, 'past_due', now), {});
  const end = bonusTransition(paid, 'cancelled', now);
  assert.deepEqual(end, { bonusUntil: new Date(now + 3 * day), bonusQueuedMs: 0 });
  assert.deepEqual(bonusTransition({ ...paid, ...end }, 'cancelled', now + day), {});
});

test('invalid access requests fail before accessing the registry', async () => {
  const params = { accountId: 'a'.repeat(24), workspaceId: 'b'.repeat(24), actorId: 'tester',
    revision: 'd'.repeat(64), days: 1, requestId: randomUUID() };
  for (const days of [0, -1, 366, NaN, 1.5, '5', null, undefined]) {
    await assert.rejects(grant({ ...params, days }), { status: 400 });
  }
  for (const field of ['requestId', 'revision', 'accountId', 'workspaceId', 'actorId']) {
    await assert.rejects(grant({ ...params, [field]: '' }), { status: 400 });
  }
});

test('only active owners receive days once and only for their selected studio', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Requires a disposable loopback replica set',
}, async t => {
  await require('./platformRegistry').startRegistry(t);
  const account = async name => String((await Account.create({
    firstName: name, email: name + '@example.test', passwordHash: 'fixture',
  }))._id);
  const accountId = await account('first'), other = await account('second');
  const studio = async (name, ownerAccountId, extras = {}) => {
    const created = await Workspace.create({ name, slug: name, databaseName: 'studio_' + name,
      ownerAccountId, state: 'active', trialEndsAt: new Date(Date.now() + 2 * day), ...extras });
    await Membership.create({ accountId: ownerAccountId, workspaceId: created._id, state: 'active',
      role: 'owner', localUserId: new mongoose.Types.ObjectId() });
    return String(created._id);
  };
  const workspaceId = await studio('one', accountId), second = await studio('two', other);
  await Membership.create({ accountId, workspaceId: second, state: 'active', role: 'staff', localUserId: new mongoose.Types.ObjectId() });
  const blocked = await studio('blocked', accountId, { state: 'suspended' });
  const paid = await studio('paid', accountId, { subscriptionStatus: 'active', razorpaySubscriptionId: 'sub_Fake', razorpayPlanId: 'plan_Fake' });
  const find = async id => (await summary(accountId)).find(s => s.workspaceId === id);
  const request = async id => ({ accountId, workspaceId: id, actorId: 'operator',
    requestId: randomUUID(), days: 7, revision: (await find(id)).revision });
  const data = await request(workspaceId);
  assert.equal((await summary(accountId)).length, 3);
  await assert.rejects(grant({ ...data, workspaceId: second }), { status: 404 });
  await assert.rejects(grant(await request(blocked)), { status: 409 });
  assert.equal((await find(blocked)).eligible, false);
  const [approved, retried] = await Promise.all([grant(data), grant(data)]);
  assert.deepEqual(approved, retried);
  assert.equal(approved.grants.length, 1);
  assert.equal(+approved.bonusUntil - +approved.trialEndsAt, 7 * day);
  assert.equal(approved.subscriptionStatus, 'trialing');
  assert.equal((await Workspace.findById(second)).bonusUntil, undefined);
  assert.equal((await Workspace.findById(workspaceId)).bonusGrants, undefined);
  const audit = await Workspace.findById(workspaceId).select('+bonusGrants');
  assert.equal(audit.bonusGrants[0].actorId, 'operator');
  await assert.rejects(grant({ ...data, days: 10 }), { status: 409 });
  await assert.rejects(grant({ ...data, requestId: randomUUID() }), { status: 409 });
  const next = await request(workspaceId);
  const competing = await Promise.allSettled([grant(next), grant({ ...next, requestId: randomUUID() })]);
  assert.equal(competing.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal((await find(workspaceId)).grants.length, 2);
  await Workspace.updateOne({ _id: workspaceId }, { $set: { checkoutState: 'creating' } });
  await assert.rejects(grant(await request(workspaceId)), { status: 409 });

  const banked = await grant(await request(paid));
  assert.equal(banked.queuedDays, 7);
  assert.equal(banked.bonusUntil, null);
  assert.equal(banked.subscriptionStatus, 'active');
  const env = { RAZORPAY_KEY_ID: 'rzp_test_fixture', RAZORPAY_KEY_SECRET: 'fixture-only' };
  let state = 'paused';
  t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(options.method, 'GET');
    if (url.endsWith('/plans/plan_Fake')) {
      return Response.json({ id: 'plan_Fake', period: 'monthly', interval: 1, item: { currency: 'INR', amount: 50000 } });
    }
    assert.ok(url.endsWith('/subscriptions/sub_Fake'));
    return Response.json({ id: 'sub_Fake', status: state, plan_id: 'plan_Fake', notes: { workspaceId: paid } });
  });
  const reconcile = () => refreshSubscription({ _id: paid }, 'sub_Fake', { env });
  await reconcile();
  assert.equal((await find(paid)).eligible, false);
  assert.equal((await find(paid)).queuedDays, 7);
  state = 'cancelled';
  const start = Date.now();
  await reconcile();
  const ended = await find(paid);
  assert.equal(ended.queuedDays, 0);
  assert.ok(+ended.bonusUntil >= start + 7 * day && +ended.bonusUntil <= Date.now() + 7 * day);
  await reconcile();
  assert.equal(+(await find(paid)).bonusUntil, +ended.bonusUntil);
  const extended = await grant(await request(paid));
  assert.equal(+extended.bonusUntil - +ended.bonusUntil, 7 * day);
  assert.equal(extended.subscriptionStatus, 'cancelled');
  const original = await Workspace.findById(paid);
  assert.equal(original.razorpaySubscriptionId, 'sub_Fake');
  assert.equal(original.razorpayPlanId, 'plan_Fake');
  assert.equal(original.seatLimit, 1);
});
