import { recordLimit, templateLimit } from './planAccess';

const benefits = {
  free: ['Client Smart Links', 'Manual messaging'],
  starter: ['Client Smart Links and branding', 'Tasks, calendar and basic finance'],
  studio: ['Starter features, team access and crew', 'Shoot day and Google Calendar sync', 'Quote and payment reminder settings'],
  scale: ['Plus features and custom staff access', 'Finance reports and monthly analytics', 'Activity history, AI drafting and priority support'],
};

export function PlanHighlights({ planId, limits }) {
  if (!Object.hasOwn(benefits, planId)) return null;
  const records = recordLimit({ planId });
  const templates = templateLimit({ planId });
  return <ul className="sx-plan-highlights">
    {limits?.enquiries != null ? <>
      <li><strong>{limits.enquiries} enquiries, contacts and quotes each per month</strong></li>
      <li>{limits.projects} projects and {limits.invoices} invoices per month</li>
    </> : <li><strong>{Number.isFinite(records) ? records + ' new records per module each month' : 'Unlimited records in every module'}</strong></li>}
    <li>{Number.isFinite(templates) ? templates + ' quote and ' + templates + ' production templates' : 'Unlimited quote and production templates'}</li>
    {benefits[planId].map(text => <li key={text}>{text}</li>)}
  </ul>;
}
