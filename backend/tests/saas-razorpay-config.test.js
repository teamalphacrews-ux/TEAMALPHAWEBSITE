const test = require('node:test');
const assert = require('node:assert/strict');
const { checkTestPlans } = require('../scripts/checkRazorpaySubscriptions');

const env = {
  NODE_ENV: 'test', SAAS_ENABLED: 'true', SAAS_RAZORPAY_MODE: 'test',
  RAZORPAY_KEY_ID: 'rzp_test_fixture', RAZORPAY_KEY_SECRET: 'fixture-secret', RAZORPAY_WEBHOOK_SECRET: 'fixture-hook',
  RAZORPAY_STARTER_PLAN_ID: 'plan_A', SAAS_STARTER_MONTHLY_INR: '199',
  RAZORPAY_STUDIO_PLAN_ID: 'plan_B', SAAS_STUDIO_MONTHLY_INR: '399',
  RAZORPAY_SCALE_PLAN_ID: 'plan_C', SAAS_SCALE_MONTHLY_INR: '699',
};

test('subscription preflight rejects production, mixed modes and incomplete plan mappings before any request', async t => {
  const fetch = t.mock.method(global, 'fetch', () => { throw new Error('Unexpected call'); });
  for (const invalid of [
    { NODE_ENV: 'production' }, { NODE_ENV: '' }, { SAAS_RAZORPAY_MODE: '' },
    { RAZORPAY_KEY_ID: 'rzp_live_fixture' }, { RAZORPAY_KEY_SECRET: '' },
    { RAZORPAY_STUDIO_PLAN_ID: '' }, { RAZORPAY_STUDIO_PLAN_ID: 'plan_A' },
  ]) await assert.rejects(checkTestPlans({ ...env, ...invalid }, () => {}));
  assert.equal(fetch.mock.callCount(), 0);
});

test('test merchant preflight only reads the three plans and verifies INR, amount and interval', async t => {
  const log = [];
  let overrides = {};
  const request = t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.match(url, /^https:\/\/api\.razorpay\.com\/v1\/plans\/plan_[ABC]$/);
    const id = url.split('/').pop();
    const amount = { plan_A: 19900, plan_B: 39900, plan_C: 69900 }[id];
    return Response.json({ id, period: 'monthly', interval: 1, item: { amount, currency: 'INR' },
      ...(id === 'plan_B' ? overrides : {}) });
  });
  const run = (change = {}) => checkTestPlans({ ...env, ...change }, line => log.push(line));
  await run();
  assert.equal(request.mock.callCount(), 3);
  assert.deepEqual(log.slice(0, 3), ['Studio X Starter verified at ₹199 per month.',
    'Studio X Plus verified at ₹399 per month.', 'Studio X Pro verified at ₹699 per month.']);
  for (const invalid of [{ SAAS_ENABLED: 'false' }, { RAZORPAY_WEBHOOK_SECRET: env.RAZORPAY_KEY_SECRET },
    { SAAS_STUDIO_MONTHLY_INR: '400' }]) await assert.rejects(run(invalid));
  for (overrides of [{ period: 'yearly' }, { interval: 2 }, { id: 'plan_C' },
    { item: { amount: 399, currency: 'INR' } }, { item: { amount: 39900, currency: 'USD' } }]) {
    await assert.rejects(run(), /Resolve the plan/);
  }
  request.mock.mockImplementation(() => { throw new Error('fixture-secret'); });
  await assert.rejects(run(), /Resolve the plan/);
  assert.doesNotMatch(log.join(' '), /plan_|rzp_|fixture/);
});
