const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const models = require('../saas/models');
const service = require('../saas/service');
const router = require('../saas/routes');
const { subscriptionBilling, plans } = require('../saas/plans');

const env = {
  NODE_ENV: 'test', SAAS_ENABLED: 'true', SAAS_RAZORPAY_MODE: 'test',
  RAZORPAY_KEY_ID: 'rzp_test_fixture', RAZORPAY_KEY_SECRET: 'fixture-secret', RAZORPAY_WEBHOOK_SECRET: 'fixture-hook',
  SAAS_STUDIO_MONTHLY_INR: '399', RAZORPAY_STUDIO_PLAN_ID: 'plan_Fixture',
};
const workspaceId = 'a'.repeat(24);
const subscriptionId = 'sub_Fixture';
const checkout = { planId: 'studio', mode: 'test', monthlyAmount: 399 };
const sign = (secret, value) => crypto.createHmac('sha256', secret).update(value).digest('hex');
function receipt(id = subscriptionId) {
  return { razorpay_subscription_id: id, razorpay_payment_id: 'pay_Fixture',
    razorpay_signature: sign(env.RAZORPAY_KEY_SECRET, 'pay_Fixture|' + id) };
}

// Exercise the mounted route handlers (including owner and webhook checks) with
// a resolved workspace session, without a database or an outbound connection.
function fixture(t, selection = checkout) {
  const saved = process.env;
  process.env = { ...saved, ...env };
  const tier = selection.planId.toUpperCase();
  const planId = 'plan_Fixture' + (tier === 'STUDIO' ? '' : tier);
  process.env['RAZORPAY_' + tier + '_PLAN_ID'] = planId;
  process.env['SAAS_' + tier + '_MONTHLY_INR'] = String(selection.monthlyAmount);
  t.after(() => { process.env = saved; });
  const workspace = { _id: workspaceId, name: 'Fixture', planId: 'starter', seatsReserved: 1, subscriptionStatus: 'trialing' };
  const provider = { id: subscriptionId, plan_id: planId, status: 'created', quantity: 1, total_count: 120, notes: { workspaceId } };
  const events = new Map();
  const fetch = t.mock.method(global, 'fetch', async (url, request) => {
    const root = 'https://api.razorpay.com/v1/';
    assert.equal(request.headers.Authorization, 'Basic ' + Buffer.from(env.RAZORPAY_KEY_ID + ':' + env.RAZORPAY_KEY_SECRET).toString('base64'));
    if (url === root + 'plans/' + provider.plan_id) return Response.json({
      id: provider.plan_id, period: 'monthly', interval: 1, item: { currency: 'INR', amount: selection.monthlyAmount * 100 },
    });
    if (request.method === 'POST') {
      assert.equal(url, root + 'subscriptions');
      const body = JSON.parse(request.body);
      assert.equal(body.plan_id, provider.plan_id);
      assert.deepEqual(body.notes, { workspaceId, planId: selection.planId });
      assert.equal(body.total_count, 120);
      assert.equal(body.quantity, 1);
    } else assert.equal(url, root + 'subscriptions/' + subscriptionId);
    return Response.json(provider);
  });
  t.mock.method(service, 'expireInvitations', async () => {});
  for (const model of [models.Account, models.Membership, models.Invitation]) t.mock.method(model, 'find', async () => []);
  t.mock.method(models.Workspace, 'findOne', async filter => {
    assert.deepEqual(filter.$or, [{ pendingSubscriptionId: subscriptionId }, { razorpaySubscriptionId: subscriptionId }]);
    return { ...workspace };
  });
  t.mock.method(models.Workspace, 'findOneAndUpdate', async (filter, update) => {
    assert.equal(filter._id, workspaceId);
    Object.assign(workspace, update.$set);
    return { ...workspace };
  });
  t.mock.method(models.Workspace, 'updateOne', async (filter, update) => {
    assert.equal(filter._id, workspaceId);
    if (filter.billingSyncToken) assert.equal(filter.billingSyncToken, workspace.billingSyncToken);
    Object.assign(workspace, update.$set);
    for (const key of Object.keys(update.$unset || {})) delete workspace[key];
    return { matchedCount: 1 };
  });
  t.mock.method(models.BillingEvent, 'exists', async filter => events.has(filter._id));
  t.mock.method(models.BillingEvent, 'create', async event => events.set(event._id, event.subscriptionId));
  const account = { email: 'owner@example.test' };
  function request(path, body, role = 'owner', headers = {}, rawBody) {
    const route = router.stack.find(layer => layer.route?.path === path).route;
    const saas = { workspace: { ...workspace }, membership: { role }, account };
    return new Promise((resolve, reject) => {
      const res = {
        statusCode: 200, status(value) { this.statusCode = value; return this; },
        json(data) { resolve({ status: this.statusCode, data }); }, sendStatus(status) { resolve({ status }); },
      };
      route.dispatch({ method: body ? 'POST' : 'GET', saas, headers, body, rawBody }, res, reject);
    });
  }
  function webhook(secret) {
    // Deliberately use formatted JSON to ensure the exact bytes are verified.
    const body = { payload: { subscription: { entity: { ...provider, status: 'paused' } } } };
    const bytes = Buffer.from(JSON.stringify(body, null, 2));
    return request('/billing/webhook', body, null, {
      'x-razorpay-signature': sign(secret, bytes), 'x-razorpay-event-id': 'evt_test',
    }, bytes);
  }
  return { workspace, provider, events, fetch, request, webhook, account };
}

test('test pin, separate webhook secret and environment gate subscription checkout', async t => {
  const { request, fetch, webhook } = fixture(t);
  const live = { ...env, RAZORPAY_KEY_ID: 'rzp_live_fixture', SAAS_RAZORPAY_MODE: undefined, NODE_ENV: 'production' };
  assert.equal(subscriptionBilling(live).mode, 'live');
  assert.equal(subscriptionBilling(live).checkoutReady, true);
  for (const NODE_ENV of ['test', 'development']) {
    assert.equal(subscriptionBilling({ ...live, NODE_ENV }).apiReady, false);
  }
  for (const invalid of [
    { RAZORPAY_KEY_ID: 'rzp_live_fixture' }, { SAAS_RAZORPAY_MODE: 'live' }, { SAAS_RAZORPAY_MODE: 'unknown' },
    { RAZORPAY_KEY_ID: 'invalid' }, { RAZORPAY_KEY_SECRET: ' ' }, { RAZORPAY_WEBHOOK_SECRET: '' },
    { RAZORPAY_WEBHOOK_SECRET: env.RAZORPAY_KEY_SECRET }, { NODE_ENV: 'production' },
  ]) {
    Object.assign(process.env, env, invalid);
    assert.equal(plans().some(plan => plan.configured), false);
    assert.equal((await request('/billing/checkout', checkout)).status, 503);
    assert.equal((await webhook(env.RAZORPAY_WEBHOOK_SECRET)).status, 503);
    if (!subscriptionBilling().apiReady) assert.equal((await request('/billing/verify', receipt())).status, 503);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('a deployment using an old price cannot create a new mandate at that price', async t => {
  const { request, fetch, workspace } = fixture(t);
  process.env.SAAS_STUDIO_MONTHLY_INR = '2500';
  const plan = (await request('/workspace')).data.plans.find(p => p.id === 'studio');
  assert.equal(plan.monthlyAmount, 399);
  assert.equal(plan.configured, false);
  for (const monthlyAmount of [399, 2500, undefined]) {
    assert.equal((await request('/billing/checkout', { ...checkout, monthlyAmount })).status, 503);
  }
  assert.equal(workspace.checkoutState, undefined);
  assert.equal(fetch.mock.callCount(), 0);
});

test('pending and active mandates retain their verified price only in the owner view', async t => {
  const { request, workspace, fetch } = fixture(t);
  process.env.RAZORPAY_STUDIO_PLAN_ID = 'plan_Replacement';
  Object.assign(workspace, { checkoutState: 'pending', pendingPlanId: 'studio', pendingSubscriptionId: subscriptionId,
    pendingRazorpayPlanId: env.RAZORPAY_STUDIO_PLAN_ID, pendingRazorpayPlanAmountPaise: 250000 });
  const check = async status => {
    const owner = (await request('/workspace')).data;
    assert.equal(owner.billing.checkout.status, status);
    assert.equal(owner.plans.find(p => p.id === 'studio').monthlyAmount, 2500);
    assert.ok(!JSON.stringify(owner).includes(env.RAZORPAY_STUDIO_PLAN_ID));
    const staff = (await request('/workspace', null, 'staff')).data;
    assert.equal(staff.plans.find(p => p.id === 'studio').monthlyAmount, 399);
    assert.equal(plans().find(p => p.id === 'studio').monthlyAmount, 399);
  };
  await check('pending');
  for (const key of Object.keys(workspace)) if (key.startsWith('pending') || key === 'checkoutState') delete workspace[key];
  Object.assign(workspace, { planId: 'studio', subscriptionStatus: 'active', razorpaySubscriptionId: subscriptionId,
    razorpayPlanId: env.RAZORPAY_STUDIO_PLAN_ID, razorpayPlanAmountPaise: 250000 });
  await check('active');
  assert.equal(fetch.mock.callCount(), 0);
});

test('owners see the billed mandate separately from assigned access without a second checkout', async t => {
  const { request, workspace, fetch } = fixture(t);
  Object.assign(workspace, { planId: 'scale', seatLimit: 20, billedPlanId: 'studio', razorpaySubscriptionId: subscriptionId,
    razorpayPlanId: env.RAZORPAY_STUDIO_PLAN_ID, razorpayPlanAmountPaise: 250000 });
  for (const [status, checkoutStatus] of [['active', 'active'], ['past_due', 'review']]) {
    workspace.subscriptionStatus = status;
    const owner = (await request('/workspace')).data;
    assert.equal(owner.workspace.planId, 'scale');
    assert.equal(owner.seats.limit, 20);
    assert.deepEqual(owner.billing.checkout, { status: checkoutStatus, billedPlanId: 'studio' });
    assert.equal(owner.plans.find(p => p.id === 'studio').monthlyAmount, 2500);
    assert.equal(owner.plans.find(p => p.id === 'scale').monthlyAmount, 699);
    assert.ok(!JSON.stringify(owner).includes(subscriptionId));
    assert.ok(!JSON.stringify(owner).includes(env.RAZORPAY_STUDIO_PLAN_ID));
    const staff = (await request('/workspace', null, 'staff')).data;
    assert.equal(staff.plans.find(p => p.id === 'studio').monthlyAmount, 399);
    assert.ok(!JSON.stringify(staff).includes('billedPlanId'));
    assert.equal((await request('/billing/checkout', checkout)).status, 409);
  }
  workspace.subscriptionStatus = 'cancelled';
  const cancelled = (await request('/workspace')).data;
  assert.equal(cancelled.billing.checkout, undefined);
  assert.equal(cancelled.plans.find(p => p.id === 'studio').monthlyAmount, 399);
  assert.equal(fetch.mock.callCount(), 0);
});

test('non-owners, stale mode, wrong price and mismatched signatures cannot start or activate a plan', async t => {
  const { request, workspace, fetch } = fixture(t);
  for (const role of ['admin', 'staff']) {
    assert.equal((await request('/billing/checkout', checkout, role)).status, 403);
    assert.equal((await request('/billing/verify', receipt(), role)).status, 403);
  }
  assert.equal((await request('/billing/checkout', { ...checkout, mode: 'live' })).status, 409);
  assert.equal((await request('/billing/verify', receipt())).status, 400);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal((await request('/billing/checkout', { ...checkout, monthlyAmount: 1 })).status, 409);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(workspace.checkoutState, undefined);
  workspace.pendingSubscriptionId = subscriptionId;
  assert.equal((await request('/billing/verify', receipt('sub_OtherStudio'))).status, 400);
  assert.equal((await request('/billing/verify', { ...receipt(), razorpay_signature: '0'.repeat(64) })).status, 400);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(workspace.subscriptionStatus, 'trialing');
});

test('checkout guards against a concurrent plan or seat change before creating a mandate', async t => {
  const { request, fetch, workspace } = fixture(t);
  const lease = t.mock.method(models.Workspace, 'findOneAndUpdate', async () => null);
  assert.equal((await request('/billing/checkout', checkout)).status, 409);
  const [filter] = lease.mock.calls[0].arguments;
  assert.equal(filter.planId, workspace.planId);
  assert.deepEqual(filter.seatsReserved, { $lte: 3 });
  assert.ok(fetch.mock.calls.every(call => call.arguments[1].method === 'GET'));
});

test('the owner cannot open checkout when the studio did not save the subscription reference', async t => {
  const { request } = fixture(t);
  t.mock.method(models.Workspace, 'updateOne', async () => ({ matchedCount: 0 }));
  const result = await request('/billing/checkout', checkout);
  assert.equal(result.status, 409);
  assert.equal(result.data.subscriptionId, undefined);
});

test('active, unresolved and incomplete billing records cannot start a second subscription', async t => {
  const { request, fetch, workspace } = fixture(t);
  const trial = { ...workspace };
  for (const [record, status] of [
    [{ subscriptionStatus: 'active' }, 'active'],
    [{ subscriptionStatus: 'active', razorpaySubscriptionId: subscriptionId }, 'active'],
    [{ subscriptionStatus: 'past_due' }, 'review'],
    [{ subscriptionStatus: 'pending' }, 'review'],
    [{ checkoutState: 'creating' }, 'preparing'],
    [{ checkoutState: 'reconcile' }, 'review'],
    [{ checkoutState: 'pending' }, 'review'],
    [{ pendingSubscriptionId: subscriptionId }, 'review'],
  ]) {
    for (const key of Object.keys(workspace)) delete workspace[key];
    Object.assign(workspace, trial, record);
    assert.deepEqual((await request('/workspace')).data.billing.checkout, { status });
    const result = await request('/billing/checkout', checkout);
    assert.equal(result.status, 409);
    assert.equal(result.data.subscriptionId, undefined);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('a test checkout reuses its subscription, verifies the receipt and waits for provider activation', async t => {
  const { request, webhook, provider, events, workspace, fetch } = fixture(t);
  const view = await request('/workspace');
  assert.deepEqual(view.data.billing, { provider: 'razorpay', mode: 'test', configured: true });
  assert.equal(view.data.plans.find(plan => plan.id === 'studio').configured, true);
  const first = await request('/billing/checkout', checkout);
  assert.equal(first.status, 200, first.data.msg);
  assert.equal(first.data.mode, 'test');
  assert.equal(first.data.keyId, env.RAZORPAY_KEY_ID);
  assert.equal(first.data.subscriptionId, subscriptionId);
  assert.equal(first.data.monthlyAmount, checkout.monthlyAmount);
  const pending = (await request('/workspace')).data;
  assert.deepEqual(pending.billing.checkout, { status: 'pending', planId: 'studio' });
  assert.ok(!JSON.stringify(pending).includes(subscriptionId));
  assert.equal((await request('/workspace', null, 'staff')).data.billing.checkout, undefined);
  assert.equal((await request('/billing/checkout', { ...checkout, planId: 'scale' })).status, 409);
  assert.equal(first.data.currency, 'INR');
  for (const secret of [env.RAZORPAY_KEY_SECRET, env.RAZORPAY_WEBHOOK_SECRET]) assert.ok(!JSON.stringify([view, first]).includes(secret));
  assert.deepEqual(await request('/billing/checkout', checkout), first);
  assert.equal(fetch.mock.calls.filter(call => call.arguments[1].method === 'POST').length, 1);
  provider.status = 'authenticated';
  assert.equal((await request('/billing/checkout', checkout)).status, 409);
  assert.equal(fetch.mock.calls.filter(call => call.arguments[1].method === 'POST').length, 1);
  const result = await request('/billing/verify', receipt());
  assert.deepEqual(result.data, { status: 'verified', subscriptionStatus: 'trialing' });
  assert.equal(workspace.pendingSubscriptionId, subscriptionId);
  provider.status = 'active';
  assert.equal((await webhook(env.RAZORPAY_KEY_SECRET)).status, 401);
  assert.equal(workspace.subscriptionStatus, 'trialing');
  assert.equal((await webhook(env.RAZORPAY_WEBHOOK_SECRET)).status, 200);
  assert.equal(events.get('evt_test'), subscriptionId);
  assert.equal(workspace.subscriptionStatus, 'active');
  assert.equal(workspace.pendingSubscriptionId, undefined);
  assert.equal(workspace.razorpaySubscriptionId, subscriptionId);
  const reads = fetch.mock.callCount();
  assert.equal((await webhook(env.RAZORPAY_WEBHOOK_SECRET)).status, 200);
  assert.equal(fetch.mock.callCount(), reads);
  assert.equal((await request('/billing/verify', receipt())).data.subscriptionStatus, 'active');
});

test('an owner can recover a missed callback using only the pending studio subscription', async t => {
  const { request, workspace, provider, fetch, account } = fixture(t);
  const check = (role, overrides) => request('/billing/refresh', {
    planId: 'studio', mode: 'test', subscriptionId: 'sub_Untrusted', ...overrides,
  }, role);
  assert.equal((await check()).status, 409);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal((await request('/billing/checkout', checkout)).status, 200);
  const calls = fetch.mock.callCount();
  for (const role of ['admin', 'staff']) assert.equal((await check(role)).status, 403);
  account.frozen = true;
  assert.equal((await check()).status, 403);
  account.frozen = false;
  assert.equal((await check('owner', { mode: 'live' })).status, 409);
  assert.equal((await check('owner', { planId: 'scale' })).status, 409);
  assert.equal(fetch.mock.callCount(), calls);
  assert.equal((await check()).data.checkoutStatus, 'created');
  provider.status = 'authenticated';
  assert.deepEqual((await check()).data, { status: 'verified', checkoutStatus: 'processing', subscriptionStatus: 'trialing' });
  assert.equal(workspace.pendingSubscriptionId, subscriptionId);
  provider.status = 'active';
  provider.notes.workspaceId = 'b'.repeat(24);
  assert.equal((await check()).status, 403);
  assert.equal(workspace.subscriptionStatus, 'trialing');
  assert.equal(workspace.billingSyncToken, undefined);
  provider.notes.workspaceId = workspaceId;
  assert.deepEqual((await check()).data, { status: 'verified', checkoutStatus: 'active', subscriptionStatus: 'active' });
  assert.equal(workspace.pendingSubscriptionId, undefined);
  assert.equal(workspace.razorpaySubscriptionId, subscriptionId);
  assert.equal(workspace.planId, 'studio');
  assert.equal((await check()).status, 409);
  assert.equal(fetch.mock.calls.filter(call => call.arguments[1].method === 'POST').length, 1);
});

for (const [planId, monthlyAmount, seatLimit] of [['starter', 199, 1], ['studio', 399, 3], ['scale', 699, 20]]) {
  test('verified ' + planId + ' checkout grants the correct seats and processes lifecycle changes', async t => {
    const selection = { planId, mode: 'test', monthlyAmount };
    const { provider, request, workspace, fetch } = fixture(t, selection);
    assert.equal((await request('/billing/checkout', { ...selection, monthlyAmount: 1 })).status, 409);
    const opened = await request('/billing/checkout', selection);
    assert.equal(opened.status, 200);
    assert.equal(opened.data.billingCycles, 120);
    assert.equal(opened.data.monthlyAmount, monthlyAmount);
    provider.status = 'active';
    assert.equal((await request('/billing/verify', receipt())).data.subscriptionStatus, 'active');
    assert.equal(workspace.planId, planId);
    assert.equal(workspace.seatLimit, seatLimit);
    assert.equal(workspace.razorpayPlanAmountPaise, monthlyAmount * 100);
    for (const [status, expected] of [['halted', 'past_due'], ['active', 'active'], ['cancelled', 'cancelled']]) {
      provider.status = status;
      const body = { payload: { subscription: { entity: provider } } };
      const raw = Buffer.from(JSON.stringify(body));
      const headers = { 'x-razorpay-event-id': 'evt_' + status, 'x-razorpay-signature': sign(env.RAZORPAY_WEBHOOK_SECRET, raw) };
      assert.equal((await request('/billing/webhook', body, null, headers, raw)).status, 200);
      assert.equal(workspace.subscriptionStatus, expected);
    }
    assert.equal(fetch.mock.calls.filter(call => call.arguments[1].method === 'POST').length, 1);
  });
}

test('unexpected recurring terms block opening, resuming and activating a checkout', async t => {
  const { provider, request, workspace } = fixture(t);
  provider.quantity = 2;
  assert.equal((await request('/billing/checkout', checkout)).status, 502);
  assert.equal(workspace.checkoutState, 'reconcile');
  assert.equal((await request('/billing/checkout', checkout)).status, 409);
  Object.assign(workspace, { checkoutState: 'pending', pendingPlanId: 'studio', pendingSubscriptionId: subscriptionId });
  provider.quantity = 1;
  provider.total_count = 121;
  assert.equal((await request('/billing/checkout', checkout)).status, 409);
  provider.status = 'active';
  assert.equal((await request('/billing/refresh', checkout)).status, 409);
  assert.equal(workspace.subscriptionStatus, 'trialing');
  provider.total_count = 120;
  provider.has_scheduled_changes = true;
  assert.equal((await request('/billing/verify', receipt())).status, 409);
  assert.equal(workspace.subscriptionStatus, 'trialing');
});

test('a confirmed expired checkout releases its pending reference and keeps the trial', async t => {
  const { request, workspace, provider } = fixture(t);
  assert.equal((await request('/billing/checkout', checkout)).status, 200);
  provider.status = 'expired';
  assert.deepEqual((await request('/billing/refresh', checkout)).data,
    { status: 'verified', checkoutStatus: 'ended', subscriptionStatus: 'trialing' });
  assert.equal(workspace.pendingSubscriptionId, undefined);
  assert.equal(workspace.pendingPlanId, undefined);
  assert.equal(workspace.checkoutState, undefined);
  assert.equal(workspace.planId, 'starter');
  assert.equal((await request('/workspace')).data.billing.checkout, undefined);
});
