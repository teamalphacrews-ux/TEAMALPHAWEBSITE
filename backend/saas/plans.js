const TRIAL_DAYS = 14;
function subscriptionBilling(env = process.env) {
  // Existing deployments infer the mode from the key. Pinning test mode must
  // never fall through to live credentials, even when resuming a checkout.
  const keyMode = /^rzp_(test|live)_[A-Za-z0-9]+$/.exec(env.RAZORPAY_KEY_ID || '')?.[1];
  const mode = env.SAAS_RAZORPAY_MODE || keyMode;
  const apiReady = Boolean(keyMode && keyMode === mode && env.RAZORPAY_KEY_SECRET?.trim() &&
    !(mode === 'live' && ['development', 'test'].includes(env.NODE_ENV)) &&
    !(mode === 'test' && env.NODE_ENV === 'production'));
  const checkoutReady = Boolean(apiReady && env.RAZORPAY_WEBHOOK_SECRET?.trim() &&
    env.RAZORPAY_WEBHOOK_SECRET !== env.RAZORPAY_KEY_SECRET);
  return { mode: apiReady ? mode : null, apiReady, checkoutReady };
}
function plans(env = process.env) {
  const { checkoutReady } = subscriptionBilling(env);
  return [
    { id: 'starter', name: 'Starter', seatLimit: 5, features: ['Client enquiries and projects', 'Quotes, invoices and smart links', 'Calendar and production tracking'] },
    { id: 'studio', name: 'Studio', seatLimit: 15, features: ['Everything in Starter', 'Up to 15 team members', 'More room for a growing studio'] },
    { id: 'scale', name: 'Scale', seatLimit: 50, features: ['Everything in Studio', 'Up to 50 team members', 'For studios with several teams'] },
  ].map(plan => {
    const amount = Number(env[`SAAS_${plan.id.toUpperCase()}_MONTHLY_INR`]);
    const planId = env[`RAZORPAY_${plan.id.toUpperCase()}_PLAN_ID`];
    const validPrice = amount > 0 && Number.isSafeInteger(amount) && Number.isSafeInteger(amount * 100);
    return { ...plan, currency: 'INR', monthlyAmount: validPrice ? amount : null,
      configured: validPrice && /^plan_[A-Za-z0-9]+$/.test(planId || '') && checkoutReady,
    };
  });
}
const bonusStatuses = ['trialing', 'cancelled', 'expired'];
function accessStatus(workspace, now = Date.now()) {
  if (workspace.state !== 'active') return 'suspended';
  if (workspace.subscriptionStatus === 'active') return 'active';
  if (workspace.subscriptionStatus === 'trialing' && new Date(workspace.trialEndsAt).getTime() > now) return 'trialing';
  if (bonusStatuses.includes(workspace.subscriptionStatus) && new Date(workspace.bonusUntil).getTime() > now) return 'trialing';
  return 'read_only';
}
// Same entitlement check at the atomic seat reservation boundary.
function accessFilter(now = new Date()) {
  return [{ subscriptionStatus: 'active' }, { subscriptionStatus: 'trialing', trialEndsAt: { $gt: now } },
    { subscriptionStatus: { $in: bonusStatuses }, bonusUntil: { $gt: now } }];
}
module.exports = { plans, TRIAL_DAYS, accessStatus, subscriptionBilling, accessFilter };
