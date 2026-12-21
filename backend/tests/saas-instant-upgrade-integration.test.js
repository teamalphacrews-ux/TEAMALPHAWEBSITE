const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac, randomUUID } = require('node:crypto');
const { startRegistry } = require('./platformRegistry');
const models = require('../saas/models');
const billing = require('../saas/billing');
const router = require('../saas/routes');

const providerOrigin = 'https://api.razorpay.com';
const invoicePath = '/v1/invoices';
const upgradePath = '/billing/upgrade';
const fixtureEnv = {
  NODE_ENV: 'test', SAAS_ENABLED: 'true', SAAS_RAZORPAY_MODE: 'test',
  RAZORPAY_KEY_ID: 'rzp_test_fixture', RAZORPAY_KEY_SECRET: 'fixture-secret',
  RAZORPAY_WEBHOOK_SECRET: 'fixture-hook',
  SAAS_STARTER_MONTHLY_INR: '199', RAZORPAY_STARTER_PLAN_ID: 'plan_Starter',
  SAAS_STUDIO_MONTHLY_INR: '399', RAZORPAY_STUDIO_PLAN_ID: 'plan_Plus',
  SAAS_SCALE_MONTHLY_INR: '699', RAZORPAY_SCALE_PLAN_ID: 'plan_Pro',
};
const nowSeconds = () => Math.floor(Date.now() / 1000);

function dispatch(path, method, { workspace, body, query = {}, headers = {}, rawBody } = {}) {
  const route = router.stack.find(layer => layer.route?.path === path && layer.route.methods[method.toLowerCase()])?.route;
  assert.ok(route, method + ' ' + path);
  const saas = workspace && { workspace, membership: { role: 'owner' }, account: { email: 'owner@example.test' } };
  return new Promise((resolve, reject) => {
    const response = {
      statusCode: 200,
      status(value) { this.statusCode = value; return this; },
      set() { return this; },
      json(data) { resolve({ status: this.statusCode, data }); },
      sendStatus(status) { resolve({ status }); },
    };
    route.dispatch({ method, saas, body, query, headers, rawBody }, response, reject);
  });
}

async function storedWorkspace(name, plan, startsAt, authorization) {
  const workspace = new models.Workspace({
    name, slug: name, databaseName: 'test_instant_' + name,
    ownerAccountId: new models.Workspace()._id, state: 'active',
    trialEndsAt: new Date(0), subscriptionStatus: 'active',
    razorpaySubscriptionId: 'sub_Starter' + name, razorpayPlanId: 'plan_Starter',
    razorpayPlanAmountPaise: 19900, pendingSubscriptionId: 'sub_Future' + name,
    pendingPlanId: plan.id, pendingRazorpayPlanId: plan.providerId, pendingRazorpayPlanAmountPaise: plan.amount,
    pendingUpgrade: { fromSubscriptionId: 'sub_Starter' + name, startsAt, mode: 'test',
      requestId: randomUUID().replace(/-/g, ''), renewalStopped: true, authorization },
    checkoutRequestedAt: new Date(), checkoutState: 'pending',
  });
  await workspace.save();
  return workspace;
}

test('an instant Plus upgrade serializes checkout, verifies first payment and preserves another studio’s Pro renewal', {
  skip: !process.env.STUDIO_AUDIT_MONGOD,
}, async t => {
  const previousEnv = process.env;
  process.env = { ...previousEnv, ...fixtureEnv };
  t.after(() => { process.env = previousEnv; });
  await startRegistry(t);
  const cycleEnd = nowSeconds() + 7 * 86400;
  const plus = { id: 'studio', providerId: 'plan_Plus', amount: 39900 };
  const pro = { id: 'scale', providerId: 'plan_Pro', amount: 69900 };
  const current = await storedWorkspace('First', plus, cycleEnd);
  const other = await storedWorkspace('Second', pro, cycleEnd - 86400, 'received');
  const untouched = await models.Workspace.findById(other._id).lean();
  const old = { id: current.razorpaySubscriptionId, plan_id: 'plan_Starter', notes: { workspaceId: String(current._id), planId: 'starter' },
    status: 'active', quantity: 1, total_count: 120, paid_count: 1, remaining_count: 119, has_scheduled_changes: true,
    current_start: cycleEnd - 30 * 86400, current_end: cycleEnd, charge_at: cycleEnd };
  const future = { id: current.pendingSubscriptionId, plan_id: plus.providerId,
    notes: { workspaceId: String(current._id), planId: plus.id, upgradeRequestId: current.pendingUpgrade.requestId },
    status: 'created', quantity: 1, total_count: 120, paid_count: 0, remaining_count: 120,
    has_scheduled_changes: false, customer_id: null, payment_method: null,
    start_at: cycleEnd, expire_by: cycleEnd - 600 };
  const replacement = { id: 'sub_InstantPlus', status: 'created', start_at: null, customer_id: null,
    payment_method: null, paid_count: 0, remaining_count: 120, has_scheduled_changes: false };
  const invoice = { id: 'inv_InstantPlus', subscription_id: replacement.id, payment_id: 'pay_InstantPlus', status: 'paid',
    currency: 'INR', amount: plus.amount, amount_paid: plus.amount, amount_due: 0 };
  const payment = { id: invoice.payment_id, invoice_id: invoice.id, status: 'captured', captured: true,
    currency: 'INR', amount: plus.amount, amount_refunded: 0, method: 'upi' };
  const calls = [];
  const enteredCreate = Promise.withResolvers();
  const releaseCreate = Promise.withResolvers();
  let firstInvoiceAvailable = false;
  t.mock.method(global, 'fetch', async (value, request) => {
    const url = new URL(value);
    assert.equal(url.origin, providerOrigin);
    assert.equal(request.headers.Authorization, 'Basic ' +
      Buffer.from(fixtureEnv.RAZORPAY_KEY_ID + ':' + fixtureEnv.RAZORPAY_KEY_SECRET).toString('base64'));
    if (request.method === 'GET') {
      if (url.pathname === '/v1/plans/plan_Starter') {
        return Response.json({ id: 'plan_Starter', period: 'monthly', interval: 1, item: { amount: 19900, currency: 'INR' } });
      }
      if (url.pathname === '/v1/plans/' + plus.providerId) {
        return Response.json({ id: plus.providerId, period: 'monthly', interval: 1, item: { amount: plus.amount, currency: 'INR' } });
      }
      if (url.pathname === '/v1/subscriptions/' + old.id) return Response.json(old);
      if (url.pathname === '/v1/subscriptions/' + future.id) return Response.json(future);
      if (url.pathname === '/v1/subscriptions/' + replacement.id) return Response.json(replacement);
      if (url.pathname === invoicePath) {
        assert.equal(url.searchParams.get('subscription_id'), replacement.id);
        return Response.json({ items: firstInvoiceAvailable ? [invoice] : [] });
      }
      if (url.pathname === '/v1/payments/' + payment.id) return Response.json(payment);
    }
    assert.equal(request.method, 'POST');
    const data = JSON.parse(request.body);
    calls.push([url.pathname, data]);
    if (url.pathname === '/v1/subscriptions/' + future.id + '/cancel') {
      assert.deepEqual(data, { cancel_at_cycle_end: false });
      future.status = 'cancelled';
      future.ended_at = nowSeconds();
      return Response.json(future);
    }
    if (url.pathname === '/v1/subscriptions') {
      assert.equal(future.status, 'cancelled');
      assert.equal(Object.hasOwn(data, 'start_at'), false);
      assert.equal(data.plan_id, plus.providerId);
      assert.equal(data.notes.workspaceId, String(current._id));
      assert.equal(data.expire_by, cycleEnd - 600);
      enteredCreate.resolve();
      await releaseCreate.promise;
      return Response.json(Object.assign(replacement, data, { created_at: nowSeconds() }));
    }
    assert.fail('Unexpected provider call ' + request.method + ' ' + url.pathname);
  });

  const review = await dispatch(upgradePath, 'GET', { workspace: current, query: { planId: plus.id, timing: 'now' } });
  assert.equal(review.status, 200, JSON.stringify(review.data));
  assert.equal(review.data.timing, 'now');
  assert.equal(review.data.replaceScheduled, true);
  assert.equal(review.data.monthlyAmount, 399);
  const heldPro = await dispatch(upgradePath, 'GET', { workspace: other, query: { planId: pro.id, timing: 'now' } });
  assert.equal(heldPro.status, 409);
  assert.deepEqual(calls, []);
  const body = { ...review.data, acceptedRenewalChange: true };
  const opening = dispatch(upgradePath, 'POST', { workspace: current, body });
  const reached = await Promise.race([enteredCreate.promise.then(() => 'provider'), opening]);
  assert.equal(reached, 'provider', JSON.stringify(reached));
  try {
    const duplicate = await dispatch(upgradePath, 'POST', { workspace: current, body });
    assert.equal(duplicate.status, 409);
  } finally {
    releaseCreate.resolve();
  }
  const opened = await opening;
  assert.equal(opened.status, 200, JSON.stringify(opened.data));
  assert.equal(opened.data.subscriptionId, replacement.id);
  assert.equal(calls.length, 2);
  let updated = await models.Workspace.findById(current._id);
  assert.equal(updated.planId, 'starter');
  assert.equal(updated.pendingSubscriptionId, replacement.id);

  const paidAt = nowSeconds();
  Object.assign(replacement, { status: 'active', paid_count: 1, remaining_count: 119,
    payment_method: 'upi', start_at: paidAt, current_start: paidAt, current_end: paidAt + 30 * 86400 });
  Object.assign(invoice, { paid_at: paidAt });
  Object.assign(payment, { created_at: paidAt });
  const check = () => billing.refreshSubscription(updated, replacement.id, { pendingOnly: true });
  await assert.rejects(check, { status: 503 });
  assert.equal((await models.Workspace.findById(current._id)).planId, 'starter');

  firstInvoiceAvailable = true;
  async function webhookEvent(event, subscription, id) {
    const body = { event, payload: { subscription: { entity: subscription } } };
    const rawBody = Buffer.from(JSON.stringify(body));
    const signature = createHmac('sha256', fixtureEnv.RAZORPAY_WEBHOOK_SECRET).update(rawBody).digest('hex');
    return dispatch('/billing/webhook', 'POST', { body, rawBody,
      headers: { 'x-razorpay-signature': signature, 'x-razorpay-event-id': id } });
  }
  const webhook = await webhookEvent('subscription.charged', replacement, 'fixture-instant-plus-activation');
  assert.equal(webhook.status, 200, JSON.stringify(webhook.data));
  updated = await models.Workspace.findById(current._id).lean();
  assert.equal(updated.planId, plus.id);
  assert.equal(updated.subscriptionStatus, 'active');
  assert.equal(updated.razorpaySubscriptionId, replacement.id);
  assert.equal(updated.seatLimit, 3);
  assert.equal(updated.pendingUpgrade, undefined);
  assert.equal(updated.billingSyncToken, undefined);
  old.status = 'cancelled';
  assert.equal((await webhookEvent('subscription.cancelled', old, 'fixture-stale-starter-cancellation')).status, 200);
  assert.equal((await webhookEvent('subscription.charged', replacement, 'fixture-instant-plus-activation')).status, 200);
  assert.deepEqual(await models.Workspace.findById(current._id).lean(), updated);
  assert.deepEqual(await models.Workspace.findById(other._id).lean(), untouched);
});
