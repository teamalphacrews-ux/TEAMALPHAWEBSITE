// Product IDs are stable even if the catalogue is sorted differently or a price changes.
const higherPlans = { starter: ['studio', 'scale'], studio: ['scale'] };
export const upgradeNames = { studio: 'Plus', scale: 'Pro' };

export function upgradeTarget(workspace, billing, target, unpaid, timing) {
  if (workspace?.subscriptionStatus !== 'active' || !Object.hasOwn(higherPlans, workspace.planId) ||
      !higherPlans[workspace.planId].includes(target?.id) || !target.configured ||
      target.currency !== 'INR' || !Number.isSafeInteger(target.monthlyAmount) || target.monthlyAmount <= 0 ||
      billing?.provider !== 'razorpay' || !billing.configured || !['test', 'live'].includes(billing.mode) ||
      (billing.checkout && billing.checkout.status !== 'active') ||
      (billing.checkout?.billedPlanId && billing.checkout.billedPlanId !== workspace.planId)) return false;
  const change = billing.upgrade;
  if (!change) return timing === 'now' && billing.upgradeEligible === true;
  if (change.status !== 'pending' || change.renewalStopped !== true || change.planId !== target.id ||
      !Number.isSafeInteger(change.startsAt) || change.startsAt * 1000 <= Date.now()) return false;
  if (timing === 'now' && change.timing === undefined) return change.instantReplacementAvailable === true;
  // Pending alone does not establish that a mandate is unpaid.
  return change.timing === timing && unpaid?.planId === target.id &&
    unpaid.timing === timing && unpaid.startsAt === change.startsAt;
}

export function renewalDate(seconds) {
  if (!Number.isSafeInteger(seconds) || seconds <= 0) return '';
  const date = new Date(seconds * 1000);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
  }) + ' IST';
}

export function validUpgradeQuote(quote, workspace, billing, target, timing, now = Date.now()) {
  const replacing = timing === 'now' && billing.upgrade?.instantReplacementAvailable === true &&
    billing.upgrade.timing === undefined;
  return quote?.currentPlanId === workspace.planId && quote.planId === target.id &&
    quote.monthlyAmount === target.monthlyAmount && quote.currency === 'INR' && quote.mode === billing.mode &&
    quote.timing === timing &&
    (replacing ? quote.replaceScheduled === true : quote.replaceScheduled === undefined || quote.replaceScheduled === false) &&
    Boolean(renewalDate(quote.startsAt)) && quote.startsAt * 1000 > now &&
    (!billing.upgrade || billing.upgrade.startsAt === quote.startsAt) &&
    (Number.isSafeInteger(quote.expiresAt) && quote.expiresAt < quote.startsAt && quote.expiresAt * 1000 > now ||
      timing === undefined && quote.expiresAt === undefined);
}

// Limit Standard Checkout to the single UPI block for mandate authorization.
export function upiCheckoutConfig() {
  return { display: {
    blocks: { upiOnly: { name: 'UPI AutoPay', instruments: [{ method: 'upi' }] } },
    sequence: ['block.upiOnly'], preferences: { show_default_blocks: false },
  } };
}

export function upgradeStatusText(change, name) {
  const date = renewalDate(change.startsAt);
  const renewal = change.renewalStopped ? 'Your current plan will not renew automatically.' : '';
  if (change.timing === 'now' && change.status === 'authorized') {
    return { title: name + ' payment processing', text: 'Your upgrade starts as soon as Razorpay confirms your first monthly payment.' };
  }
  if (change.timing === 'now' && change.status === 'pending') {
    return { title: name + ' payment pending', text: 'Complete the first monthly payment to activate your new plan. ' + renewal };
  }
  if (change.status === 'authorized' && date) {
    return { title: name + ' upgrade scheduled', text: 'UPI AutoPay is authorized. Your plan changes after Razorpay confirms the first monthly payment, scheduled for ' + date + '.' };
  }
  if (change.status === 'preparing') {
    return { title: 'Preparing your upgrade', text: 'Check the status again shortly. ' + renewal };
  }
  if (change.status === 'pending' && date) {
    return { title: name + ' authorization pending', text: 'Scheduled for ' + date + '. Check the status before resuming UPI AutoPay. ' + renewal };
  }
  return { title: 'Upgrade needs review', text: 'Check the status or contact support before making another payment. ' + renewal };
}
