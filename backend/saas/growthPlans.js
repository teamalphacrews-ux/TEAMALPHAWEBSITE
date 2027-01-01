// Only newly provisioned, explicitly opted-in studios use this catalog.
// The rollout flag never changes an existing workspace's rights.
const tiers = Object.freeze({
  free: { seats: 1, enquiries: 60, projects: 20 },
  starter: { seats: 2, enquiries: 100, projects: 30 },
  studio: { seats: 10, enquiries: 300, projects: 100 },
  scale: { seats: 30, enquiries: null, projects: null },
});
const isGrowth = workspace => workspace?.planEdition === 'growth';
const isFree = workspace => isGrowth(workspace) && workspace.planId === 'free' && workspace.subscriptionStatus === 'free';
const offersFree = (env = process.env) => env.SAAS_GROWTH_PLANS === 'true';

function freeSelection(value, env = process.env) {
  if (value === undefined || value === false) return false;
  if (value !== true || !offersFree(env))
    throw Object.assign(new Error('Free registration is unavailable. Check the current plans before continuing.'), { status: 400 });
  return true;
}

function tier(workspace) {
  if (!isGrowth(workspace)) return null;
  if (!Object.hasOwn(tiers, workspace.planId))
    throw Object.assign(new Error('This studio plan is unavailable. Contact support.'), { status: 409 });
  return tiers[workspace.planId];
}

function growthLimits(workspace) {
  const limits = tier(workspace);
  if (!limits) return null;
  const { enquiries, projects } = limits;
  return { enquiries, clients: enquiries, quotations: enquiries, projects, invoices: projects };
}

function catalogFor(workspace, paid) {
  if (!isGrowth(workspace)) return paid;
  const plans = paid.map(plan => {
    const { seats } = tiers[plan.id];
    return { ...plan, seatLimit: seats, deviceLimit: Math.max(seats, plan.deviceLimit) };
  });
  // No downgrade or billing mandate can target Free.
  if (workspace.planId === 'free') plans.unshift({ id: 'free', name: 'Studio X Free', monthlyAmount: 0, seatLimit: 1, deviceLimit: 1 });
  return plans;
}

module.exports = { isGrowth, isFree, offersFree, freeSelection, growthLimits, catalogFor };
