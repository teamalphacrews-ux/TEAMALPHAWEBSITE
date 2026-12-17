import { SIGNUP_PLAN_NAMES, signupPlanId } from './signupIntent';
import './planEmblem.css';

const prefix = 'Studio X ';

export function PlanEmblem({ planId, children }) {
  const name = SIGNUP_PLAN_NAMES[signupPlanId(planId)];
  if (!name?.startsWith(prefix)) return null;
  return <span className="sx-plan-emblem" data-tier={planId}>{children}{name.slice(prefix.length)}</span>;
}

// Keep the full, selectable plan name, including any custom billing labels.
export function PlanName({ planId, name }) {
  const canonical = SIGNUP_PLAN_NAMES[signupPlanId(planId)];
  if (!canonical?.startsWith(prefix) || (name != null && name !== canonical)) return name ?? planId ?? null;
  return <>{prefix}<PlanEmblem planId={planId} /></>;
}
