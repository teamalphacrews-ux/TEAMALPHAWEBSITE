// Product IDs are stable even if the catalogue is sorted differently or a price changes.
const higherPlans = { starter: ['studio', 'scale'], studio: ['scale'] };
export const upgradeNames = { studio: 'Plus', scale: 'Pro' };

export function upgradeTarget(workspace, billing, target, unpaid) {
  if (workspace?.subscriptionStatus !== 'active' || !Object.hasOwn(higherPlans, workspace.planId) ||
      !higherPlans[workspace.planId].includes(target?.id) || !target.configured ||
      target.currency !== 'INR' || !Number.isSafeInteger(target.monthlyAmount) || target.monthlyAmount <= 0 ||
      billing?.provider !== 'razorpay' || !billing.configured || !['test', 'live'].includes(billing.mode) ||
      (billing.checkout && billing.checkout.status !== 'active') ||
      (billing.checkout?.billedPlanId && billing.checkout.billedPlanId !== workspace.planId)) return false;
  const change = billing.upgrade;
  if (!change) return billing.upgradeEligible === true;
  // Pending alone does not establish that a mandate is unpaid.
  return change.status === 'pending' && change.renewalStopped === true && change.planId === target.id &&
    unpaid?.planId === target.id && unpaid.startsAt === change.startsAt && change.startsAt * 1000 > Date.now();
}

export function renewalDate(seconds) {
  if (!Number.isSafeInteger(seconds) || seconds <= 0) return '';
  const date = new Date(seconds * 1000);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
  }) + ' IST';
}

export function validUpgradeQuote(quote, workspace, billing, target, now = Date.now()) {
  return quote?.currentPlanId === workspace.planId && quote.planId === target.id &&
    quote.monthlyAmount === target.monthlyAmount && quote.currency === 'INR' && quote.mode === billing.mode &&
    Boolean(renewalDate(quote.startsAt)) && quote.startsAt * 1000 > now &&
    (!billing.upgrade || billing.upgrade.startsAt === quote.startsAt) &&
    (quote.expiresAt === undefined || (Number.isSafeInteger(quote.expiresAt) &&
      quote.expiresAt < quote.startsAt && quote.expiresAt * 1000 > now));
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
