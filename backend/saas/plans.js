const { entitlements } = require('./entitlements');
const { catalogFor, isFree } = require('./growthPlans');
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
// IDs are stored on workspaces and subscriptions. The public names can change independently.
const catalog = [
  { id: 'starter', name: 'Studio X Starter', monthlyAmount: 199, seatLimit: 1, deviceLimit: 1 },
  { id: 'studio', name: 'Studio X Plus', monthlyAmount: 399, seatLimit: 3, deviceLimit: 6 },
  { id: 'scale', name: 'Studio X Pro', monthlyAmount: 699, seatLimit: 20, deviceLimit: 30 },
];

// Older workspaces may still have the previous, larger limits stored.
function planLimits(workspace) {
  const plan = catalogFor(workspace, catalog).find(item => item.id === workspace.planId);
  if (!plan) throw Object.assign(new Error('This studio plan is unavailable. Contact support.'), { status: 409 });
  return { seatLimit: Math.min(workspace.seatLimit ?? plan.seatLimit, plan.seatLimit), deviceLimit: plan.deviceLimit };
}

function configuredAmount(id, env = process.env) {
  const amount = Number(env[`SAAS_${id.toUpperCase()}_MONTHLY_INR`]);
  return amount > 0 && Number.isSafeInteger(amount) && Number.isSafeInteger(amount * 100) ? amount : null;
}

function plans(env = process.env, workspace = null) {
  const { checkoutReady } = subscriptionBilling(env);
  return catalogFor(workspace, catalog).map(plan => {
    const planId = env[`RAZORPAY_${plan.id.toUpperCase()}_PLAN_ID`];
    return {
      ...plan, ...entitlements(plan.id, workspace?.planEdition), currency: 'INR',
      features: ['Enquiries and projects', 'Quotes, invoices and smart links', 'Calendar and production tracking'],
      configured: plan.id !== 'free' && checkoutReady && configuredAmount(plan.id, env) === plan.monthlyAmount && /^plan_[A-Za-z0-9]+$/.test(planId || ''),
    };
  });
}

// The owner must see the amount attached to an existing mandate, even after a price change.
function ownerPlans(workspace, checkout, env = process.env) {
  const result = plans(env, workspace);
  const pending = checkout?.status === 'pending';
  if (!pending && checkout?.status !== 'active' && !checkout?.billedPlanId) return result;
  const planId = pending ? workspace.pendingPlanId : (workspace.billedPlanId ?? workspace.planId);
  const plan = result.find(item => item.id === planId);
  if (!plan || plan.id === 'free') return result;
  const paise = pending ? workspace.pendingRazorpayPlanAmountPaise : workspace.razorpayPlanAmountPaise;
  const providerId = pending ? workspace.pendingRazorpayPlanId : workspace.razorpayPlanId;
  if (providerId && Number.isSafeInteger(paise) && paise > 0 && paise % 100 === 0) {
    plan.monthlyAmount = paise / 100;
    if (pending) plan.configured = subscriptionBilling(env).checkoutReady;
  }
  return result;
}
const bonusStatuses = ['trialing', 'cancelled', 'expired'];
function accessStatus(workspace, now = Date.now()) {
  if (workspace.state !== 'active') return 'suspended';
  if (isFree(workspace)) return 'active';
  if (workspace.subscriptionStatus === 'active') return 'active';
  if (workspace.subscriptionStatus === 'trialing' && new Date(workspace.trialEndsAt).getTime() > now) return 'trialing';
  if (bonusStatuses.includes(workspace.subscriptionStatus) && new Date(workspace.bonusUntil).getTime() > now) return 'trialing';
  return 'read_only';
}
// Same entitlement check at the atomic seat reservation boundary.
function accessFilter(now = new Date()) {
  return [{ planEdition: 'growth', planId: 'free', subscriptionStatus: 'free' }, { subscriptionStatus: 'active' }, { subscriptionStatus: 'trialing', trialEndsAt: { $gt: now } },
    { subscriptionStatus: { $in: bonusStatuses }, bonusUntil: { $gt: now } }];
}
module.exports = { plans, planLimits, ownerPlans, configuredAmount, TRIAL_DAYS, accessStatus, subscriptionBilling, accessFilter };
