// Read-only test merchant check. No workspace, subscription, or database writes.
const { plans, subscriptionBilling } = require('../saas/plans');
const { approvedPlan } = require('../saas/billing');

async function checkTestPlans(env = process.env, report = console.log) {
  if (!['development', 'test'].includes(env.NODE_ENV) || env.SAAS_RAZORPAY_MODE !== 'test') {
    throw new Error('Select a development or test backend and explicitly pin SAAS_RAZORPAY_MODE=test.');
  }
  const billing = subscriptionBilling(env);
  if (billing.mode !== 'test' || !billing.apiReady) {
    throw new Error('A Razorpay test API key and secret are required.');
  }
  const catalog = plans(env);
  const ids = catalog.map(plan => env['RAZORPAY_' + plan.id.toUpperCase() + '_PLAN_ID']);
  if (new Set(ids).size !== catalog.length || ids.some(id => !/^plan_[A-Za-z0-9]+$/.test(id || ''))) {
    throw new Error('Configure a distinct test plan ID for each tier.');
  }
  let failed = false;
  for (const plan of catalog) {
    try {
      const verified = await approvedPlan(plan.id, env);
      report(verified.name + ' verified at ₹' + verified.monthlyAmount + ' per month.');
    } catch (error) {
      // Provider and transport errors may contain confidential details.
      failed = true;
      report(plan.name + (error.status === 503
        ? ' failed the monthly INR price or frequency check.'
        : ' could not be fetched. Check the test account, credentials, plan ID and connection.'));
    }
  }
  if (failed) throw new Error('Resolve the plan checks before opening checkout.');
  if (!billing.checkoutReady || env.SAAS_ENABLED !== 'true') {
    throw new Error('Enable SaaS and set a distinct test webhook secret before opening checkout.');
  }
  report('Test plan configuration verified. Checkout and webhook delivery still require a separate test.');
}

if (require.main === module) {
  checkTestPlans().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { checkTestPlans };
