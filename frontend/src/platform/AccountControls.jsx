import { Ban, Snowflake, UserCheck } from 'lucide-react';
import { planAllowance, STUDIO_PLANS, EXPANDED_PLANS, SIGNUP_PLAN_NAMES } from '../saas/signupIntent';

const accessLabels = {
  active: 'Active',
  frozen: 'Frozen',
  suspended: 'Suspended',
  disabled: 'Disabled',
};

const accessChanges = {
  active: {
    label: 'Restore',
    confirm: 'Confirm restore',
    icon: UserCheck,
    effect: 'This person can sign in again with their existing studio roles and permissions.',
  },
  frozen: {
    label: 'Freeze',
    confirm: 'Confirm freeze',
    icon: Snowflake,
    effect: 'This person can sign back in and view their studios. They cannot make changes until you restore access.',
  },
  suspended: {
    label: 'Suspend',
    confirm: 'Confirm suspension',
    icon: Ban,
    effect: 'This person cannot sign in to any of their studios until you restore access.',
  },
};

const allowedActions = {
  active: ['frozen', 'suspended'],
  frozen: ['active', 'suspended'],
  suspended: ['active'],
};

export function AccessBadge({ state, registered = false }) {
  const label = registered && state === 'active' ? 'Registered' : accessLabels[state];
  return (
    <span className="badge">
      <span className={label}>{label}</span>
    </span>
  );
}

export function ChangeHistory({ changes, plans = false, formatDate }) {
  if (!changes?.length) return null;
  const labels = plans ? SIGNUP_PLAN_NAMES : accessLabels;
  return (
    <details>
      <summary>{plans ? 'Recent plan changes' : 'Recent access changes'}</summary>
      {changes.map(({ at, from, to }, i) => (
        <small key={at + i}>
          {formatDate(at, true)} · {labels[from] || from} → {labels[to] || to}
        </small>
      ))}
    </details>
  );
}

export function AccountAccess({ account, begin }) {
  const { state, reason, revision } = account;
  const actions = !reason && revision && allowedActions[state];
  return (
    <>
      <div className="between">
        <b>Account access</b>
        <AccessBadge state={state} />
      </div>
      {state === 'frozen' && <small>Read-only access across all studios.</small>}
      {state === 'suspended' && <small>Sign-in blocked across all studios.</small>}
      {reason && <small>{reason}</small>}
      {actions && (
        <div className="accountActions">
          {actions.map((target) => {
            const { icon: Icon, label } = accessChanges[target];
            return (
              <button
                key={target}
                className={target}
                onClick={() => begin({ kind: 'status', state: target, title: label + ' account' })}
              >
                <Icon size={16} /> {label}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

const paidPlans = studio => studio?.planEdition === 'growth'
  ? EXPANDED_PLANS.filter(plan => plan.id !== 'free') : STUDIO_PLANS;

function PlanChoices({ studio, planId, select, busy }) {
  const { name, seatsReserved, planId: current } = studio;
  return (
    <>
      <h2>{name}</h2>
      <p>
        Currently on <b>{SIGNUP_PLAN_NAMES[current]}</b>
        {Number.isInteger(seatsReserved) && ` · ${seatsReserved} ${seatsReserved === 1 ? 'seat' : 'seats'} reserved`}
      </p>
      <fieldset className="radioGroup planChoices" aria-label="New plan" disabled={busy}>
        {paidPlans(studio).filter((plan) => plan.id !== current).map((plan) => {
          const overLimit = seatsReserved > plan.seatLimit;
          return (
            <label key={plan.id}>
              <span>
                <b>{plan.name}</b>
                <small>{planAllowance(plan)}</small>
                {overLimit && <small>Too many seats reserved for this plan.</small>}
              </span>
              <input
                type="radio"
                name="planId"
                value={plan.id}
                disabled={overLimit}
                checked={planId === plan.id}
                onChange={() => select(plan.id)}
              />
            </label>
          );
        })}
      </fieldset>
      <p aria-live="polite">
        {planId ? (
          <>
            Switch <b>{name}</b> from {SIGNUP_PLAN_NAMES[current]} to <b>{SIGNUP_PLAN_NAMES[planId]}</b>?
          </>
        ) : (
          'Choose a plan for this studio.'
        )}
      </p>
      <small>
        New limits apply to all studio members. Existing records and this month’s usage stay in place.{' '}
        {studio.subscriptionStatus === 'active' && SIGNUP_PLAN_NAMES[studio.billedPlanId] &&
          `Billing stays on ${SIGNUP_PLAN_NAMES[studio.billedPlanId]}. `}
        Razorpay charges, renewal dates and access dates stay the same.
      </small>
    </>
  );
}

export function ConfirmChange({ change, account, select, cancel, save, busy }) {
  const { state, studio, planId } = change;
  const choices = paidPlans(studio);
  const current = choices.find(plan => plan.id === studio?.planId);
  const target = current && choices.find(plan => plan.id === planId && plan.id !== current.id && !(studio.seatsReserved > plan.seatLimit));
  const planAction = !target
    ? 'Confirm plan'
    : target.seatLimit > current.seatLimit
      ? 'Confirm upgrade'
      : 'Confirm downgrade';
  return (
    <>
      {studio ? (
        <PlanChoices studio={studio} planId={planId} select={select} busy={busy} />
      ) : (
        <>
          <b>
            {accessLabels[account.state]} → {accessLabels[state]}
          </b>
          <p>{accessChanges[state].effect}</p>
          <small>This ends their current sessions across all studios. Other members and billing stay the same.</small>
        </>
      )}
      <div className="actions accountConfirm">
        <button type="button" disabled={busy} onClick={cancel}>
          Cancel
        </button>
        <button
          type="button"
          className={state === 'suspended' ? 'confirmSuspend' : 'primary'}
          disabled={busy || (studio && !target)}
          onClick={save}
        >
          {busy ? 'Saving…' : studio ? planAction : accessChanges[state].confirm}
        </button>
      </div>
    </>
  );
}
