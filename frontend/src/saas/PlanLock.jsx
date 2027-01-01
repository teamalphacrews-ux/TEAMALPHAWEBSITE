import { PlanEmblem, PlanName } from './PlanEmblem';
import { useEffect, useState } from 'react';
import { LockKeyhole } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { OperationsModal } from '../admin/components/operations/OperationsUI';
import { useAuth } from '../context/AuthContext';
import { PLAN_UPGRADE_EVENT, planFeatures, requestUpgrade, upgradePlan, templateLimit, recordLimit } from './planAccess';
import { STUDIO_PLANS } from './signupIntent';
import { planPrice } from './workspaceValues';
import './planAccess.css';

export function PlanBadge({ feature, workspace, used, module }) {
  const tier = upgradePlan(workspace, feature, used, module);
  return <PlanEmblem planId={tier}><LockKeyhole aria-hidden="true" size={12} strokeWidth={2.25} /></PlanEmblem>;
}

export function PlanLock({ feature, children, className = '', detail }) {
  const { user } = useAuth();
  return <button type="button" className={'studio-button small sx-plan-lock ' + className}
    onClick={() => requestUpgrade(feature, detail)}>
    {children ?? planFeatures[feature]?.[1]} <PlanBadge feature={feature} workspace={user?.workspace} used={detail?.used} module={detail?.module} />
  </button>;
}

export function LockedPage({ feature }) {
  const [, title, benefit] = planFeatures[feature];
  return <section className="studio-card studio-empty">
    <h1>{title}</h1><p>{benefit}</p><PlanLock feature={feature}>View plan</PlanLock>
  </section>;
}

function upgradeCopy({ feature, module, resetsAt, timeZone }, planId, planEdition) {
  if (planFeatures[feature]) return planFeatures[feature].slice(1);
  const next = { planId, planEdition };
  if (feature === 'records') {
    const date = resetsAt && new Date(resetsAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone });
    const limit = recordLimit(next, module);
    return ['Monthly limit reached', 'You can keep working on existing ' + (module || 'records') +
      '. Your allowance resets ' + (date ? 'on ' + date : 'on the first of next month') +
      '. Upgrade for ' + (Number.isFinite(limit) ? limit + (planEdition === 'growth' ? ' new ' + (module || 'records') + ' each month.' : ' new records per module each month.') : 'unlimited records.')];
  }
  const kind = feature === 'quoteTemplates' ? 'quote' : 'production';
  const limit = templateLimit(next);
  return ['Template limit reached', 'Keep your existing templates and upgrade for ' +
    (Number.isFinite(limit) ? 'up to ' + limit : 'unlimited') + ' ' + kind + ' templates.'];
}

export function UpgradeDialog({ user }) {
  const [detail, setDetail] = useState(null);
  const navigate = useNavigate();
  const workspace = user?.workspace;
  useEffect(() => {
    if (!workspace) return;
    const show = event => setDetail(event.detail);
    window.addEventListener(PLAN_UPGRADE_EVENT, show);
    return () => window.removeEventListener(PLAN_UPGRADE_EVENT, show);
  }, [workspace]);
  if (!detail || !workspace) return null;
  const plan = STUDIO_PLANS.find(item => item.id === upgradePlan(workspace, detail.feature, detail.used, detail.module));
  const [title, benefit] = upgradeCopy(detail, plan.id, workspace.planEdition);
  const owner = (user.workspaceRole || workspace.role) === 'owner';
  const close = () => setDetail(null);
  return <OperationsModal title={title} description={benefit} onClose={close}
    footer={<><button type="button" className="studio-button" onClick={close}>{owner ? 'Maybe later' : 'Close'}</button>
      {owner && <button type="button" className="studio-button primary" onClick={() => {
        close();
        navigate('/admin/subscription?plan=' + plan.id);
      }}>Compare plans</button>}</>}>
    <div className="sx-upgrade-price"><strong><PlanName planId={plan.id} name={plan.name} /></strong><span>{planPrice(plan)} / month</span></div>
    {!owner && <p>Ask your studio owner about upgrading your plan.</p>}
  </OperationsModal>;
}
