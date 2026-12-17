// Only the resolved workspace sets an entitlement. A null workspace denotes the
// standalone deployment, which does not have a Studio X OS subscription.
const requirements = Object.freeze({
  team: 'studio', crew: 'studio', shootDay: 'studio', googleCalendar: 'studio',
  quoteReminders: 'studio', paymentReminders: 'studio',
  financeReports: 'scale', monthlyAnalytics: 'scale', staffPermissions: 'scale',
  aiDrafting: 'scale', activityHistory: 'scale', prioritySupport: 'scale',
});
const ranks = new Map([['starter', 0], ['studio', 1], ['scale', 2]]);
function hasFeature(workspace, key) {
  return Object.hasOwn(requirements, key) && (!workspace || ranks.get(workspace.planId) >= ranks.get(requirements[key]));
}
function assertFeature(workspace, feature) {
  if (hasFeature(workspace, feature)) return;
  const requiredPlan = requirements[feature];
  const name = requiredPlan === 'studio' ? 'Studio X Plus or Pro' : 'Studio X Pro';
  throw Object.assign(new Error('This feature requires ' + name + '.'), {
    code: 'PLAN_UPGRADE_REQUIRED', status: 403, feature, requiredPlan,
  });
}

const recordLimit = workspace => !workspace || workspace.planId === 'scale' ? Infinity : workspace.planId === 'studio' ? 60 : 20;
const templateLimit = workspace => !workspace || workspace.planId === 'scale' ? Infinity : workspace.planId === 'studio' ? 10 : 2;

function entitlements(planId) {
  const workspace = { planId };
  return {
    recordLimit: Number.isFinite(recordLimit(workspace)) ? recordLimit(workspace) : null,
    templateLimit: Number.isFinite(templateLimit(workspace)) ? templateLimit(workspace) : null,
    enabledFeatures: Object.keys(requirements).filter(key => hasFeature(workspace, key)),
  };
}
module.exports = { requirements, hasFeature, assertFeature, recordLimit, templateLimit, entitlements };
