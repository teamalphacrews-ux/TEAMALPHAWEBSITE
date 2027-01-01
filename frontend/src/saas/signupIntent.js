import { planPrice } from './workspaceValues.js';

export const SIGNUP_PLAN_KEY = 'studio-x-os-signup-plan';
// The product tour works without the API. Keep the same plan IDs as the billing catalog.
export const STUDIO_PLANS = Object.freeze([
  { id: 'starter', name: 'Studio X Starter', monthlyAmount: 199, seatLimit: 1, deviceLimit: 1, currency: 'INR' },
  { id: 'studio', name: 'Studio X Plus', monthlyAmount: 399, seatLimit: 3, deviceLimit: 6, currency: 'INR' },
  { id: 'scale', name: 'Studio X Pro', monthlyAmount: 699, seatLimit: 20, deviceLimit: 30, currency: 'INR' },
]);
// The new edition is displayed only after the registration service confirms
// availability, or for a studio already enrolled. Keep offline pricing unchanged.
const free = { id: 'free', name: 'Studio X Free', monthlyAmount: 0, seatLimit: 1, deviceLimit: 1, currency: 'INR' };
const seats = { starter: 2, studio: 10, scale: 30 };
export const EXPANDED_PLANS = Object.freeze([free, ...STUDIO_PLANS.map(plan => ({
  ...plan, seatLimit: seats[plan.id], deviceLimit: Math.max(seats[plan.id], plan.deviceLimit),
}))]);
export const SIGNUP_PLAN_NAMES = Object.freeze(Object.fromEntries(EXPANDED_PLANS.map(({ id, name }) => [id, name])));

export function planAllowance({ seatLimit, deviceLimit }) {
  return `${seatLimit} ${seatLimit === 1 ? 'user' : 'users'} · ${deviceLimit} ${deviceLimit === 1 ? 'device' : 'devices'}`;
}

export function signupPlanSummary(id) {
  if (id === 'free') return '₹0 · No expiry · ' + planAllowance(free);
  const plan = STUDIO_PLANS.find(item => item.id === id);
  return plan ? `${planPrice(plan)}/month · ${planAllowance(plan)}` : '';
}

const INTENT_MAX_AGE = 24 * 60 * 60 * 1000;

export const signupPlanId = value => typeof value === 'string' && Object.hasOwn(SIGNUP_PLAN_NAMES, value) ? value : null;

export function readSignupPlan(search = '', saved = null, now = Date.now()) {
  const params = new URLSearchParams(search);
  if (params.has('plan')) return signupPlanId(params.get('plan')) || 'starter';
  try {
    const intent = JSON.parse(saved);
    if (intent?.plan !== 'free' && signupPlanId(intent?.plan) && Number.isFinite(intent.createdAt)
      && intent.createdAt <= now && now - intent.createdAt <= INTENT_MAX_AGE) return intent.plan;
  } catch { /* An unavailable or expired preference starts at Starter. */ }
  return 'starter';
}

export function signupHref(plan) {
  return '/signup?plan=' + (signupPlanId(plan) || 'starter');
}

export function retainSignupPlan(storage, plan, now = Date.now()) {
  if (!signupPlanId(plan) || plan === 'free') return;
  try { storage.setItem(SIGNUP_PLAN_KEY, JSON.stringify({ plan, createdAt: now })); }
  catch { /* The URL still preserves the choice when browser storage is blocked. */ }
}
