// The public website also runs without the API. Tests check this offline
// catalog against the server policy, which authorizes every workspace request.
export const planFeatures = Object.freeze({
  team: ['studio', 'Team collaboration', 'Invite team members to work in your studio.'],
  crew: ['studio', 'Crew management', 'Assign photographers and crew to your projects.'],
  shootDay: ['studio', 'Shoot day', 'Bring the schedule, locations and crew together on shoot day.'],
  googleCalendar: ['studio', 'Google Calendar sync', 'Sync your studio schedule with Google Calendar.'],
  quoteReminders: ['studio', 'Quote follow-ups', 'Schedule automatic email follow-ups for open quotes.'],
  paymentReminders: ['studio', 'Payment reminders', 'Send scheduled reminders for outstanding invoices.'],
  financeReports: ['scale', 'Advanced finance reports', 'Review financial trends across your studio.'],
  monthlyAnalytics: ['scale', 'Monthly performance', 'Compare studio performance month by month.'],
  staffPermissions: ['scale', 'Custom staff permissions', 'Choose which modules each team member can access.'],
  aiDrafting: ['scale', 'AI-assisted drafting', 'Draft messages with a connected AI account.'],
  activityHistory: ['scale', 'Activity history', 'Review earlier activity across your studio.'],
  prioritySupport: ['scale', 'Priority support', 'Give your tickets priority within their level of urgency.'],
});

export const capabilityRank = id => ['starter', 'studio', 'scale'].indexOf(id);
export function hasFeature(workspace, key) {
  return Object.hasOwn(planFeatures, key) && (!workspace || capabilityRank(workspace.planId) >= capabilityRank(planFeatures[key][0]));
}
export function recordLimit(workspace, module = 'enquiries') {
  if (!workspace || workspace.planId === 'scale') return Infinity;
  if (workspace.planEdition === 'growth') {
    const [enquiries, projects] = { free: [60, 20], starter: [100, 30], studio: [300, 100] }[workspace.planId] || [0, 0];
    return ['projects', 'invoices'].includes(module) ? projects : enquiries;
  }
  return workspace.planId === 'studio' ? 60 : 20;
}
export const moduleLimit = (usage, module) => Object.hasOwn(usage?.limits || {}, module) ? usage.limits[module] : usage?.limit;
export const canInvite = workspace => hasFeature(workspace, 'team') ||
  (workspace?.planEdition === 'growth' && workspace.planId === 'starter');
export const templateLimit = workspace => !workspace || workspace.planId === 'scale' ? Infinity : workspace.planId === 'studio' ? 10 : 2;
export function upgradePlan(workspace, key, used, module) {
  if (workspace?.planEdition === 'growth') {
    if (key === 'team' && workspace.planId === 'free') return 'starter';
    if (key === 'records') return ['starter', 'studio', 'scale'].find(planId =>
      capabilityRank(planId) > capabilityRank(workspace.planId) &&
      (used ?? 0) < recordLimit({ planId, planEdition: 'growth' }, module)) || 'scale';
  }
  // A studio downgraded from Pro may already exceed the Plus allowance.
  const plus = { planId: 'studio' };
  if (key === 'records' && used >= recordLimit(plus)) return 'scale';
  if (['quoteTemplates', 'productionTemplates'].includes(key) && used >= templateLimit(plus)) return 'scale';
  return planFeatures[key]?.[0] || (workspace?.planId === 'studio' ? 'scale' : 'studio');
}
export const PLAN_UPGRADE_EVENT = 'studio:plan-upgrade';
export function requestUpgrade(feature, detail = {}) {
  window.dispatchEvent(new CustomEvent(PLAN_UPGRADE_EVENT, { detail: { ...detail, feature } }));
}
export function pathFeature(path) {
  const page = path?.split(/[?#]/)[0].replace(/\/+$/, '').toLowerCase();
  return ({ '/admin/crew': 'crew', '/admin/shoot-day': 'shootDay', '/admin/activity-log': 'activityHistory' })[page];
}
