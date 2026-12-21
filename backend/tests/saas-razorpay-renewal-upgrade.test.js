const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const models = require('../saas/models');
const router = require('../saas/routes');

const env = {
  NODE_ENV: 'test', SAAS_ENABLED: 'true', SAAS_RAZORPAY_MODE: 'test',
  RAZORPAY_KEY_ID: 'rzp_test_fixture', RAZORPAY_KEY_SECRET: 'fixture-secret', RAZORPAY_WEBHOOK_SECRET: 'fixture-hook',
  SAAS_STARTER_MONTHLY_INR: '199', RAZORPAY_STARTER_PLAN_ID: 'plan_Starter',
  SAAS_STUDIO_MONTHLY_INR: '399', RAZORPAY_STUDIO_PLAN_ID: 'plan_Plus',
  SAAS_SCALE_MONTHLY_INR: '699', RAZORPAY_SCALE_PLAN_ID: 'plan_Pro',
};
const sign = (secret, value) => createHmac('sha256', secret).update(value).digest('hex');
const workspaceId = 'a'.repeat(24);
const upgrade = '/billing/upgrade';
const statusPath = upgrade + '/status';

// Use the actual route dispatchers. All database and provider state is local to this test.
function fixture(t) {
  const saved = process.env;
  process.env = { ...saved, ...env };
  t.after(() => { process.env = saved; });
  const now = Math.floor(Date.now() / 1000);
  let clock = now;
  t.mock.method(Date, 'now', () => clock * 1000);
  const startsAt = now + 7 * 86400;
  const terms = { planId: 'studio', mode: 'test', monthlyAmount: 399, startsAt, acceptedRenewalChange: true };
  const workspace = { _id: workspaceId, name: 'Fixture', state: 'active', planId: 'starter', subscriptionStatus: 'active',
    seatsReserved: 1, seatLimit: 1, razorpaySubscriptionId: 'sub_Starter', razorpayPlanId: 'plan_Starter',
    razorpayPlanAmountPaise: 19900 };
  const current = { id: 'sub_Starter', plan_id: 'plan_Starter', status: 'active', quantity: 1, total_count: 120,
    paid_count: 1, remaining_count: 119, has_scheduled_changes: false, notes: { workspaceId, planId: 'starter' },
    start_at: startsAt - 30 * 86400, current_start: startsAt - 30 * 86400, current_end: startsAt, charge_at: startsAt };
  const next = { id: 'sub_Plus', status: 'created', paid_count: 0, remaining_count: 120, has_scheduled_changes: false };
  const instant = { ...next, id: 'sub_InstantPlus', start_at: null, customer_id: null, payment_method: null };
  const invoice = { id: 'inv_Plus', subscription_id: next.id, payment_id: 'pay_Renewal', status: 'paid',
    amount: 39900, amount_paid: 39900, amount_due: 0, currency: 'INR', paid_at: startsAt + 5 };
  const payment = { id: invoice.payment_id, invoice_id: invoice.id, status: 'captured', captured: true,
    currency: 'INR', method: 'upi', amount: invoice.amount, amount_refunded: 0, created_at: startsAt + 5 };
  const provider = { invoices: [], subscriptions: [], fail: null };
  const writes = [], events = new Map(), unexpected = [];
  const root = 'https://api.razorpay.com/v1/';
  const fetch = t.mock.method(global, 'fetch', async (url, request) => {
    const route = url.slice(root.length);
    if (url.startsWith(root) && request.headers.Authorization === 'Basic ' +
      Buffer.from(env.RAZORPAY_KEY_ID + ':' + env.RAZORPAY_KEY_SECRET).toString('base64')) {
      if (request.method === 'GET') {
        const price = { 'plans/plan_Starter': 19900, 'plans/plan_Plus': 39900, 'plans/plan_Pro': 69900 }[route];
        if (price) return Response.json({ id: route.slice(6), period: 'monthly', interval: 1, item: { amount: price, currency: 'INR' } });
        if (route === 'subscriptions/' + current.id) return Response.json(current);
        if (route === 'subscriptions/' + next.id) return Response.json(next);
        if (route === 'subscriptions/' + instant.id) return Response.json(instant);
        if (route === 'payments/' + payment.id) return Response.json(payment);
        if (route.startsWith('subscriptions?') && new URL(url).searchParams.get('plan_id') === 'plan_Plus')
          return Response.json({ entity: 'collection', count: provider.subscriptions.length, items: provider.subscriptions });
        if (route.startsWith('invoices?') && [next.id, instant.id].includes(new URL(url).searchParams.get('subscription_id')))
          return Response.json({ entity: 'collection', count: provider.invoices.length, items: provider.invoices });
      }
      if (request.method === 'POST') {
        const body = JSON.parse(request.body);
        writes.push({ route, body, renewalStopped: workspace.pendingUpgrade?.renewalStopped });
        // A provider may create the mandate even if its response is lost.
        const created = body.notes?.upgradeTiming === 'now' ? instant : next;
        if (route === 'subscriptions') Object.assign(created, body);
        if (route === 'subscriptions/' + next.id + '/cancel') Object.assign(next, { status: 'cancelled' }, provider.concurrentAuthorization);
        if (provider.fail === route) return Response.json({ error: 'unavailable' }, { status: 502 });
        if (route === 'subscriptions/' + current.id + '/cancel') return Response.json(provider.acknowledgement || current);
        if (route === 'subscriptions/' + next.id + '/cancel') return Response.json(next);
        if (route === 'subscriptions') return Response.json(created);
      }
    }
    unexpected.push([request.method, url]);
    return Response.json({}, { status: 500 });
  });
  t.after(() => assert.deepEqual(unexpected, []));
  function apply(filter, change) {
    assert.equal(filter._id, workspaceId);
    if (filter.billingSyncToken && typeof filter.billingSyncToken === 'string')
      assert.equal(filter.billingSyncToken, workspace.billingSyncToken);
    for (const [path, value] of Object.entries(change.$set || {})) {
      const keys = path.split('.'), field = keys.pop();
      const target = keys.reduce((row, key) => row[key] ??= {}, workspace);
      target[field] = structuredClone(value);
    }
    for (const path of Object.keys(change.$unset || {})) {
      const keys = path.split('.'), field = keys.pop();
      const target = keys.reduce((row, key) => row?.[key], workspace);
      if (target) delete target[field];
    }
  }
  t.mock.method(models.Workspace, 'findOneAndUpdate', async (filter, change) => {
    if (change.$set.billingSyncToken && workspace.billingSyncUntil > new Date()) return null;
    apply(filter, change);
    return structuredClone(workspace);
  });
  t.mock.method(models.Workspace, 'updateOne', async (filter, change) => {
    apply(filter, change);
    return { matchedCount: 1, modifiedCount: 1 };
  });
  t.mock.method(models.Workspace, 'findOne', async filter => {
    const id = filter.$or[0].pendingSubscriptionId;
    return [workspace.razorpaySubscriptionId, workspace.pendingSubscriptionId].includes(id) ? structuredClone(workspace) : null;
  });
  t.mock.method(models.Workspace, 'findById', async () => structuredClone(workspace));
  t.mock.method(require('../saas/service'), 'expireInvitations', async () => {});
  for (const model of [models.Account, models.Membership, models.Invitation]) t.mock.method(model, 'find', async () => []);
  t.mock.method(models.BillingEvent, 'exists', async filter => events.has(filter._id));
  t.mock.method(models.BillingEvent, 'create', async event => events.set(event._id, event.subscriptionId));
  const account = { email: 'owner@example.test' };
  function request(path, body, role = 'owner', query = {}, headers = {}, rawBody) {
    const method = body ? 'POST' : 'GET';
    const route = router.stack.find(layer => layer.route?.path === path && layer.route.methods[method.toLowerCase()])?.route;
    assert.ok(route, method + ' ' + path);
    const saas = { workspace: structuredClone(workspace), membership: { role }, account };
    return new Promise((resolve, reject) => {
      const res = {
        statusCode: 200, status(value) { this.statusCode = value; return this; }, set() { return this; },
        json(data) { resolve({ status: this.statusCode, data }); }, sendStatus(status) { resolve({ status }); },
      };
      route.dispatch({ method, saas, headers, query, body, rawBody }, res, reject);
    });
  }
  function webhook(eventId, entity = next, secret = env.RAZORPAY_WEBHOOK_SECRET) {
    const body = { event: 'subscription.' + entity.status, payload: { subscription: { entity } } };
    const raw = Buffer.from(JSON.stringify(body, null, 2));
    return request('/billing/webhook', body, null, {}, {
      'x-razorpay-signature': sign(secret, raw), 'x-razorpay-event-id': eventId,
    }, raw);
  }
  function advanceToRenewal() {
    clock = startsAt + 60;
  }
  function renew() {
    advanceToRenewal();
    Object.assign(next, { status: 'active', payment_method: 'upi', paid_count: 1, remaining_count: 119, current_start: startsAt, current_end: startsAt + 30 * 86400 });
  }
  const receipt = { razorpay_subscription_id: next.id, razorpay_payment_id: 'pay_Auth',
    razorpay_signature: sign(env.RAZORPAY_KEY_SECRET, 'pay_Auth|' + next.id) };
  return { request, webhook, renew, advanceToRenewal, current, next, instant, terms, account, workspace, fetch, writes,
    receipt, events, provider, invoice, payment, now };
}

function assertStarter(workspace) {
  assert.equal(workspace.planId, 'starter');
  assert.equal(workspace.seatLimit, 1);
  assert.equal(workspace.razorpaySubscriptionId, 'sub_Starter');
  assert.equal(workspace.razorpayPlanAmountPaise, 19900);
  assert.equal(workspace.billingSyncToken, undefined);
}

async function success(response) {
  const { status, data } = await response;
  assert.equal(status, 200, data?.msg);
  return data;
}

test('only an owner can review and explicitly confirm the current cycle, price and mode', async t => {
  const { workspace, account, current, request, terms, fetch, writes } = fixture(t);
  const quote = (role, planId = 'studio') => request(upgrade, null, role, { planId });
  for (const role of ['staff', 'admin']) {
    assert.equal((await quote(role)).status, 403);
    assert.equal((await request(upgrade, terms, role)).status, 403);
    assert.equal((await request(statusPath, {}, role)).status, 403);
  }
  account.frozen = true;
  assert.equal((await quote()).status, 403);
  assert.equal((await request(upgrade, terms)).status, 403);
  assert.equal((await request(statusPath, {})).status, 403);
  account.frozen = false;
  assert.equal((await quote('owner', 'starter')).status, 400);
  assert.equal(fetch.mock.callCount(), 0);
  const before = structuredClone(workspace);
  const preview = await success(quote());
  assert.equal(preview.currentPlanId, 'starter');
  assert.equal(preview.planId, 'studio');
  assert.equal(preview.startsAt, current.current_end);
  assert.ok(preview.expiresAt < preview.startsAt);
  assert.equal(preview.monthlyAmount, 399);
  assert.equal(preview.currency, 'INR');
  assert.equal(preview.mode, 'test');
  assert.doesNotMatch(JSON.stringify(preview), /sub_Starter|fixture-secret|plan_Plus/);
  for (const acceptedRenewalChange of [false, 'true', undefined])
    assert.equal((await request(upgrade, { ...terms, acceptedRenewalChange })).status, 400);
  for (const stale of [{ monthlyAmount: 1 }, { mode: 'live' }, { startsAt: terms.startsAt + 1 }])
    assert.equal((await request(upgrade, { ...terms, ...stale })).status, 409);
  current.current_end++;
  assert.equal((await request(upgrade, terms)).status, 409);
  assert.deepEqual(workspace, before);
  assert.deepEqual(writes, []);
});

test('a mismatched mandate, near renewal or existing change cannot replace the current subscription', async t => {
  const { current, workspace, request, terms, writes } = fixture(t);
  for (const patch of [{ notes: { workspaceId: 'b'.repeat(24) } }, { plan_id: 'plan_Pro' },
    { current_end: Math.floor(Date.now() / 1000) + 60 }, { paid_count: 0 }, { remaining_count: 0 },
    { has_scheduled_changes: true }, { quantity: 2 }, { status: 'paused' }]) {
    const original = { ...current };
    Object.assign(current, patch);
    assert.equal((await request(upgrade, terms)).status, 409);
    Object.assign(current, original);
  }
  for (const patch of [{ billedPlanId: 'studio' }, { checkoutState: 'reconcile' }, { pendingSubscriptionId: 'sub_Existing' }]) {
    Object.assign(workspace, patch);
    assert.equal((await request(upgrade, terms)).status, 409);
    for (const key of Object.keys(patch)) delete workspace[key];
  }
  assertStarter(workspace);
  assert.deepEqual(writes, []);
});

test('cycle-end cancellation is acknowledged before one future mandate, with no upfront charge or duplicate', async t => {
  const { request, current, next, workspace, terms, writes } = fixture(t);
  const first = request(upgrade, terms);
  assert.equal((await request(upgrade, terms)).status, 409);
  const opened = await success(first);
  assert.equal(opened.subscriptionId, next.id);
  assert.equal(opened.monthlyAmount, 399);
  assert.equal(opened.keyId, env.RAZORPAY_KEY_ID);
  assert.deepEqual(writes.map(item => item.route), ['subscriptions/' + current.id + '/cancel', 'subscriptions']);
  assert.deepEqual(writes[0].body, { cancel_at_cycle_end: true });
  assert.equal(writes[1].renewalStopped, true);
  const { body } = writes[1];
  assert.equal(body.plan_id, 'plan_Plus');
  assert.equal(body.start_at, current.current_end);
  assert.equal(body.expire_by, opened.expiresAt);
  assert.equal(body.expire_by, current.current_end - 600);
  assert.ok(body.expire_by < body.start_at && body.expire_by * 1000 > Date.now());
  assert.equal(body.quantity, 1);
  assert.equal(body.total_count, 120);
  assert.equal(body.addons, undefined);
  assert.equal(body.amount, undefined);
  assert.equal(body.notes.workspaceId, workspaceId);
  assert.ok(body.notes.upgradeRequestId);
  assert.equal(body.notes.upgradeRequestId, workspace.pendingUpgrade.requestId);
  assert.equal(workspace.pendingUpgrade.fromSubscriptionId, current.id);
  assert.equal(workspace.pendingUpgrade.startsAt, current.current_end);
  assert.equal(workspace.pendingRazorpayPlanAmountPaise, 39900);
  assert.equal(workspace.pendingPlanId, 'studio');
  assert.equal(workspace.pendingSubscriptionId, next.id);
  assert.equal(workspace.subscriptionStatus, 'active');
  assert.deepEqual(await success(request(upgrade, terms)), opened);
  assert.equal((await request('/billing/checkout', terms)).status, 409);
  assert.equal(writes.length, 2);
  assertStarter(workspace);
});

test('only owners see the pending change, without provider IDs or internal request references', async t => {
  const { request, workspace, terms } = fixture(t);
  assert.equal((await success(request('/workspace'))).billing.upgradeEligible, true);
  await success(request(upgrade, terms));
  const owner = await success(request('/workspace'));
  assert.deepEqual(owner.billing.upgrade, {
    planId: 'studio', startsAt: terms.startsAt, renewalStopped: true, status: 'pending', instantReplacementAvailable: true,
  });
  assert.equal(owner.billing.upgradeEligible, undefined);
  assert.ok(!JSON.stringify(owner).includes(workspace.pendingUpgrade.requestId));
  assert.doesNotMatch(JSON.stringify(owner), /sub_Starter|sub_Plus|plan_Plus/);
  for (const role of ['staff', 'admin']) {
    const view = await success(request('/workspace', null, role));
    assert.equal(view.billing.upgradeEligible, undefined);
    assert.equal(view.billing.upgrade, undefined);
  }
});

test('an unconfirmed cancellation blocks creating a new mandate, including on retry', async t => {
  const { request, current, workspace, terms, provider, writes } = fixture(t);
  provider.fail = 'subscriptions/' + current.id + '/cancel';
  assert.equal((await request(upgrade, terms)).status, 409);
  assert.equal(workspace.checkoutState, 'reconcile');
  assert.equal(workspace.pendingUpgrade.renewalStopped, false);
  assert.equal(workspace.pendingSubscriptionId, undefined);
  provider.fail = null;
  assert.equal((await request(upgrade, terms)).status, 409);
  assert.equal((await request(statusPath, {})).status, 409);
  assert.deepEqual(writes.map(item => item.route), ['subscriptions/' + current.id + '/cancel']);
  assertStarter(workspace);
});

test('a successful HTTP response with a different cycle end cannot authorize a replacement', async t => {
  const { request, current, workspace, terms, provider, writes } = fixture(t);
  provider.acknowledgement = { ...current, current_end: current.current_end + 3600 };
  assert.equal((await request(upgrade, terms)).status, 409);
  assert.equal(workspace.pendingUpgrade.renewalStopped, false);
  assert.equal(workspace.pendingSubscriptionId, undefined);
  assert.deepEqual(writes.map(item => item.route), ['subscriptions/' + current.id + '/cancel']);
  assertStarter(workspace);
});

test('a lost creation response is recovered only by the original request without another provider write', async t => {
  const { request, workspace, terms, provider, next, writes } = fixture(t);
  provider.fail = 'subscriptions';
  assert.equal((await request(upgrade, terms)).status, 409);
  assert.equal(workspace.pendingUpgrade.renewalStopped, true);
  assert.equal(workspace.pendingSubscriptionId, undefined);
  assert.equal(workspace.checkoutState, 'reconcile');
  provider.fail = null;
  assert.equal((await request(upgrade, terms)).status, 409);
  provider.subscriptions = [{ ...next, id: 'sub_Foreign', notes: { ...next.notes, upgradeRequestId: 'other' } }];
  assert.equal((await request(statusPath, {})).status, 409);
  assert.equal(workspace.pendingSubscriptionId, undefined);
  provider.subscriptions.push(next);
  assert.equal((await success(request(statusPath, {}))).checkoutStatus, 'created');
  assert.equal(workspace.pendingSubscriptionId, next.id);
  assert.equal((await success(request(upgrade, terms))).subscriptionId, next.id);
  assert.equal(writes.length, 2);
  assertStarter(workspace);
});

test('a signed callback and authorization webhook cannot grant a future plan, even if the payload claims activation', async t => {
  const { request, next, workspace, terms, receipt, webhook, writes, events } = fixture(t);
  await success(request(upgrade, terms));
  Object.assign(next, { status: 'authenticated', payment_method: 'upi' });
  assert.equal((await request('/billing/verify', { ...receipt, razorpay_signature: '0'.repeat(64) })).status, 400);
  assert.equal((await webhook('evt_auth', next, 'wrong-secret')).status, 401);
  assert.equal(events.size, 0);
  await success(request('/billing/verify', receipt));
  assert.equal(workspace.pendingUpgrade.authorization, 'received');
  assertStarter(workspace);
  await success(webhook('evt_auth', { ...next, status: 'active', paid_count: 1 }));
  assert.equal(events.get('evt_auth'), next.id);
  assert.equal(workspace.subscriptionStatus, 'active');
  assert.equal(workspace.pendingSubscriptionId, next.id);
  assert.equal((await request(upgrade, terms)).status, 409);
  Object.assign(next, { status: 'active', paid_count: 1 });
  assert.equal((await success(request(statusPath, {}))).checkoutStatus, 'processing');
  assert.equal(writes.length, 2);
  assertStarter(workspace);
});

test('a different mandate request, start time or payment method cannot be verified', async t => {
  const { request, next, workspace, terms, receipt } = fixture(t);
  await success(request(upgrade, terms));
  Object.assign(next, { status: 'authenticated', payment_method: 'upi' });
  for (const patch of [{ notes: { ...next.notes, upgradeRequestId: 'different' } }, { payment_method: 'card' },
    { start_at: terms.startsAt + 1 }, { expire_by: terms.startsAt - 1 }, { quantity: 2 }]) {
    const previous = { ...next };
    Object.assign(next, patch);
    assert.equal((await request('/billing/verify', receipt)).status, 409);
    assert.equal(workspace.pendingUpgrade.authorization, undefined);
    assertStarter(workspace);
    Object.assign(next, previous);
  }
});

test('an expired authorization preserves the paid period and clears once the current mandate ends', async t => {
  const { request, current, next, workspace, terms, webhook, advanceToRenewal } = fixture(t);
  await success(request(upgrade, terms));
  next.status = 'expired';
  await success(webhook('evt_expired'));
  assert.equal(workspace.pendingUpgrade.authorization, 'ended');
  assert.equal(workspace.subscriptionStatus, 'active');
  assert.equal((await request(upgrade, terms)).status, 409);
  advanceToRenewal();
  current.status = 'cancelled';
  await success(webhook('evt_cycle_end', current));
  assert.equal(workspace.subscriptionStatus, 'cancelled');
  assert.equal(workspace.pendingUpgrade, undefined);
  assert.equal(workspace.pendingSubscriptionId, undefined);
  assertStarter(workspace);
});

test('only a settled UPI renewal for the right subscription can replace an ended mandate', async t => {
  const { request, current, next, workspace, terms, webhook, renew, provider, invoice, payment, writes, events, fetch } = fixture(t);
  await success(request(upgrade, terms));
  renew();
  provider.invoices = [invoice];
  const retry = () => webhook('evt_renew');
  assert.equal((await retry()).status, 503, 'the previous subscription is still active');
  current.status = 'cancelled';
  for (const invalid of [[], [{ ...invoice, amount_paid: 100 }], [{ ...invoice, currency: 'USD' }],
    [{ ...invoice, amount: 100 }], [{ ...invoice, paid_at: terms.startsAt - 1 }],
    [{ ...invoice, amount_due: 1 }], [{ ...invoice, status: 'issued' }], [{ ...invoice, subscription_id: 'sub_Other' }]]) {
    provider.invoices = invalid;
    assert.equal((await retry()).status, 503);
    assertStarter(workspace);
  }
  provider.invoices = [invoice];
  for (const change of [{ amount: 100 }, { amount_refunded: 1 }, { status: 'authorized' }, { captured: false },
    { currency: 'USD' }, { method: 'card' }, { invoice_id: 'inv_Other' }]) {
    const original = { ...payment };
    Object.assign(payment, change);
    assert.equal((await retry()).status, 409);
    assertStarter(workspace);
    Object.assign(payment, original);
  }
  assert.equal(events.has('evt_renew'), false);
  await success(retry());
  assert.equal(events.get('evt_renew'), next.id);
  assert.equal(workspace.planId, 'studio');
  assert.equal(workspace.seatLimit, 3);
  assert.equal(workspace.subscriptionStatus, 'active');
  assert.equal(workspace.razorpayPlanAmountPaise, 39900);
  assert.equal(workspace.razorpaySubscriptionId, next.id);
  assert.equal(workspace.razorpayPlanId, 'plan_Plus');
  for (const key of ['pendingUpgrade', 'pendingPlanId', 'pendingSubscriptionId', 'pendingRazorpayPlanId',
    'pendingRazorpayPlanAmountPaise', 'checkoutState', 'billingSyncToken']) assert.equal(workspace[key], undefined);
  const calls = fetch.mock.callCount();
  await success(retry());
  assert.equal(fetch.mock.callCount(), calls);
  await success(webhook('evt_old_cancelled', current));
  assert.equal(workspace.subscriptionStatus, 'active');
  assert.equal(workspace.razorpaySubscriptionId, next.id);
  assert.equal(writes.length, 2);
});

test('the immediate checkout charges the full first plan payment and promotes access before the old cycle end', async t => {
  const { request, workspace, current, instant, terms, writes, provider, invoice, payment, webhook, now } = fixture(t);
  const immediate = { ...terms, timing: 'now' };
  assert.equal((await request(upgrade, null, 'staff', immediate)).status, 403);
  assert.equal((await request(upgrade, { ...terms, timing: 'yesterday' })).status, 400);
  assert.equal((await request(upgrade, { ...immediate, replaceScheduled: true })).status, 409);
  const quote = await success(request(upgrade, null, 'owner', immediate));
  assert.equal(quote.timing, 'now');
  assert.equal(quote.monthlyAmount, 399);
  assert.equal(quote.startsAt, current.current_end);
  assert.equal(quote.expiresAt, current.current_end - 600);
  assert.equal(writes.length, 0);
  const opened = await success(request(upgrade, immediate));
  assert.equal(opened.subscriptionId, instant.id);
  assert.equal(opened.timing, 'now');
  assert.deepEqual(writes.map(item => item.route), ['subscriptions/' + current.id + '/cancel', 'subscriptions']);
  assert.deepEqual(writes[0].body, { cancel_at_cycle_end: true });
  assert.equal(writes[1].renewalStopped, true);
  assert.equal(writes[1].body.start_at, undefined);
  assert.equal(writes[1].body.addons, undefined);
  assert.equal(writes[1].body.expire_by, quote.expiresAt);
  assert.equal(writes[1].body.notes.upgradeTiming, 'now');
  assert.deepEqual(await success(request(upgrade, immediate)), opened);
  assert.equal((await request(upgrade, terms)).status, 409);
  assert.equal((await success(request('/workspace'))).billing.upgrade.timing, 'now');

  Object.assign(instant, { status: 'authenticated', payment_method: 'upi', customer_id: 'cust_Plus' });
  assert.equal((await success(request(statusPath, {}))).checkoutStatus, 'processing');
  assertStarter(workspace);
  Object.assign(instant, { status: 'active', paid_count: 1, start_at: now });
  Object.assign(invoice, { subscription_id: instant.id, paid_at: now });
  Object.assign(payment, { created_at: now });
  assert.equal((await request(statusPath, {})).status, 503);
  provider.invoices = [{ ...invoice, amount_paid: 500, amount: 500 }];
  assert.equal((await request(statusPath, {})).status, 503);
  provider.invoices = [invoice];
  for (const patch of [{ created_at: now - 60 }, { invoice_id: 'inv_Wrong' }, { invoice_id: null },
    { amount: 500 }, { amount_refunded: 50 }]) {
    const original = { ...payment };
    Object.assign(payment, patch);
    assert.equal((await request(statusPath, {})).status, 409);
    assertStarter(workspace);
    Object.assign(payment, original);
  }
  current.current_end += 86400;
  assert.equal((await request(statusPath, {})).status, 503);
  current.current_end -= 86400;
  await success(webhook('evt_instant_capture', instant));
  assert.equal(workspace.planId, 'studio');
  assert.equal(workspace.razorpaySubscriptionId, instant.id);
  assert.equal(workspace.seatLimit, 3);
  assert.equal(workspace.pendingUpgrade, undefined);
  assert.equal(writes.length, 2);
});

test('an unpaid scheduled Plus checkout needs separate consent and one exact cancellation to become immediate', async t => {
  const { request, workspace, next, instant, current, terms, writes } = fixture(t);
  await success(request(upgrade, terms));
  const immediate = { ...terms, timing: 'now' };
  const quote = await success(request(upgrade, null, 'owner', immediate));
  assert.equal(quote.replaceScheduled, true);
  assert.equal((await request(upgrade, immediate)).status, 409);
  assert.equal(writes.length, 2);
  assert.equal((await success(request(upgrade, { ...immediate, replaceScheduled: true }))).subscriptionId, instant.id);
  assert.deepEqual(writes.map(({ route, body }) => [route, body.cancel_at_cycle_end]), [
    ['subscriptions/' + current.id + '/cancel', true], ['subscriptions', undefined],
    ['subscriptions/' + next.id + '/cancel', false], ['subscriptions', undefined],
  ]);
  assert.equal(next.status, 'cancelled');
  assert.equal(workspace.pendingSubscriptionId, instant.id);
  assert.equal(workspace.pendingUpgrade.renewalStopped, true);
  assert.equal(workspace.pendingUpgrade.replacingScheduled, undefined);
  assertStarter(workspace);
});

test('an already authorized scheduled checkout is blocked from conversion', async t => {
  const { request, next, terms, writes, provider, workspace } = fixture(t);
  await success(request(upgrade, terms));
  const immediate = { ...terms, timing: 'now', replaceScheduled: true };
  assert.equal((await request(upgrade, { ...immediate, planId: 'scale', monthlyAmount: 699 })).status, 409);
  next.customer_id = 'cust_Approved';
  assert.equal((await request(upgrade, immediate)).status, 409);
  assert.equal(writes.length, 2);
  delete next.customer_id;
  provider.concurrentAuthorization = { customer_id: 'cust_ConcurrentlyApproved', payment_method: 'upi' };
  assert.equal((await request(upgrade, immediate)).status, 409);
  assert.equal(workspace.pendingSubscriptionId, next.id);
  assert.equal(workspace.checkoutState, 'reconcile');
  assert.equal((await success(request(statusPath, {}))).checkoutStatus, 'ended');
  assert.equal((await request(upgrade, immediate)).status, 409);
  assert.equal(writes.length, 3);
  assertStarter(workspace);
});

test('a canceled unpaid scheduled checkout recovers from a lost cancellation response without repeating cancellation', async t => {
  const { request, next, instant, terms, writes, provider, workspace } = fixture(t);
  await success(request(upgrade, terms));
  const immediate = { ...terms, timing: 'now', replaceScheduled: true };
  provider.fail = 'subscriptions/' + next.id + '/cancel';
  assert.equal((await request(upgrade, immediate)).status, 409);
  assert.equal(workspace.checkoutState, 'reconcile');
  assert.equal(workspace.pendingSubscriptionId, next.id);
  assert.equal(workspace.pendingUpgrade.replacingScheduled, true);
  assert.equal((await request(upgrade, immediate)).status, 409);
  assert.equal(writes.length, 3);
  provider.fail = null;
  assert.equal((await success(request(statusPath, {}))).checkoutStatus, 'processing');
  assert.equal((await request(upgrade, terms)).status, 409);
  const quote = await success(request(upgrade, null, 'owner', immediate));
  assert.equal(quote.replaceScheduled, true);
  assert.equal((await success(request(upgrade, immediate))).subscriptionId, instant.id);
  assert.equal(writes.length, 4);
  assertStarter(workspace);
});
