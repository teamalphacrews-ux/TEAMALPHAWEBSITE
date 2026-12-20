const crypto = require('node:crypto');
const { failure } = require('./access');
const billing = require('./billing');
const models = require('./models');
const { plans, subscriptionBilling } = require('./plans');

const ended = new Set(['cancelled', 'completed', 'expired']);
const minimumLeadSeconds = 30 * 60;
const authorizationBufferSeconds = 10 * 60;
const nowSeconds = () => Math.floor(Date.now() / 1000);
const providerId = value => typeof value === 'string' && /^sub_[A-Za-z0-9]+$/.test(value);

function upgradeEligible(workspace, env = process.env) {
  if (workspace.state !== 'active' || workspace.subscriptionStatus !== 'active' ||
      !['starter', 'studio'].includes(workspace.planId) || workspace.billedPlanId ||
      !providerId(workspace.razorpaySubscriptionId) || workspace.pendingSubscriptionId || workspace.pendingPlanId ||
      workspace.pendingUpgrade || workspace.checkoutState) return false;
  return plans(env).some(plan => plan.configured && isHigher(workspace.planId, plan.id));
}

function isHigher(current, next) {
  return (current === 'starter' && ['studio', 'scale'].includes(next)) ||
    (current === 'studio' && next === 'scale');
}

function upgradeView(workspace) {
  const change = workspace.pendingUpgrade;
  if (!change) return undefined;
  let status = 'review';
  if (workspace.checkoutState === 'creating' && workspace.billingSyncUntil > new Date()) status = 'preparing';
  if (workspace.checkoutState === 'pending' && change.authorization !== 'ended') {
    status = change.authorization === 'received' ? 'authorized' : 'pending';
  }
  return { planId: workspace.pendingPlanId, startsAt: change.startsAt, status, renewalStopped: change.renewalStopped === true };
}

async function currentMandate(workspace, env) {
  const id = workspace.razorpaySubscriptionId;
  if (!providerId(id)) throw failure(409, 'This studio has no current Razorpay subscription.');
  const current = await billing.razorpay('subscriptions/' + id, { env });
  const originalPlan = workspace.razorpayPlanId || env['RAZORPAY_' + workspace.planId.toUpperCase() + '_PLAN_ID'];
  if (!billing.matchesSubscription(current, id, originalPlan, workspace._id))
    throw failure(409, 'The current Razorpay subscription could not be matched to this studio.');
  return current;
}

function validCurrentCycle(current) {
  const now = nowSeconds();
  return current.status === 'active' && current.quantity === 1 && current.paid_count > 0 &&
    !current.has_scheduled_changes && current.remaining_count > 0 &&
    Number.isSafeInteger(current.current_end) && current.current_end > now + minimumLeadSeconds;
}

function details(workspace, plan, startsAt, mode) {
  return { planId: plan.id, currentPlanId: workspace.planId, monthlyAmount: plan.monthlyAmount,
    currency: 'INR', mode, startsAt, expiresAt: startsAt - authorizationBufferSeconds };
}

function requireMatchingPending(workspace, planId, mode) {
  const upgrade = workspace.pendingUpgrade;
  if (workspace.pendingPlanId !== planId || upgrade.mode !== mode || !upgrade.renewalStopped ||
      upgrade.fromSubscriptionId !== workspace.razorpaySubscriptionId || !providerId(workspace.pendingSubscriptionId) ||
      workspace.checkoutState !== 'pending' || upgrade.authorization ||
      upgrade.startsAt - authorizationBufferSeconds <= nowSeconds()) {
    throw failure(409, 'An upgrade is already in progress. Check its status before continuing.');
  }
}

async function upgradeQuote(workspace, planId, env = process.env) {
  const { mode, checkoutReady } = subscriptionBilling(env);
  if (!checkoutReady) throw failure(503, 'Razorpay subscription checkout is not configured.');
  if (!isHigher(workspace.planId, planId)) throw failure(400, 'Choose an available higher plan.');
  if (workspace.pendingUpgrade) {
    requireMatchingPending(workspace, planId, mode);
    const plan = await billing.approvedPlan(planId, env, billing.pendingPlanApproval(workspace));
    return details(workspace, plan, workspace.pendingUpgrade.startsAt, mode);
  }
  if (!upgradeEligible(workspace, env))
    throw failure(409, 'This subscription is unavailable for an automatic upgrade. Contact support.');
  const [plan, current] = await Promise.all([billing.approvedPlan(planId, env), currentMandate(workspace, env)]);
  if (!validCurrentCycle(current))
    throw failure(409, 'The current paid cycle cannot be scheduled for an upgrade. Contact support or check again after renewal.');
  return details(workspace, plan, current.current_end, mode);
}

function assertApprovedQuote(candidate, accepted) {
  if (accepted.acceptedRenewalChange !== true || candidate.startsAt !== accepted.startsAt ||
      candidate.mode !== accepted.mode || candidate.monthlyAmount !== accepted.monthlyAmount) {
    throw failure(409, 'Review and confirm the renewal date and new monthly price before opening checkout.');
  }
}

function matchesReplacement(workspace, subscription, plan) {
  const upgrade = workspace.pendingUpgrade;
  return providerId(subscription.id) &&
    billing.matchesSubscription(subscription, workspace.pendingSubscriptionId || subscription.id, plan.providerId, workspace._id) &&
    subscription.notes?.upgradeRequestId === upgrade.requestId &&
    subscription.start_at === upgrade.startsAt && subscription.expire_by === upgrade.startsAt - authorizationBufferSeconds &&
    billing.matchesCheckoutTerms(subscription);
}

async function startUpgrade(workspace, account, accepted = {}, env = process.env) {
  if (account.frozen) throw failure(403, 'This account has read-only access.');
  if (accepted.acceptedRenewalChange !== true) throw failure(400, 'Confirm how your current plan will renew.');
  return billing.withBillingLease(workspace, async (latest, leaseToken) => {
    const candidate = await upgradeQuote(latest, accepted.planId, env);
    assertApprovedQuote(candidate, accepted);
    const lease = { _id: latest._id, billingSyncToken: leaseToken };
    let subscription;
    if (!latest.pendingUpgrade) {
      const plan = await billing.approvedPlan(candidate.planId, env);
      const change = { startsAt: candidate.startsAt, fromSubscriptionId: latest.razorpaySubscriptionId,
        mode: candidate.mode, requestId: crypto.randomBytes(16).toString('hex'), renewalStopped: false };
      const reservation = await models.Workspace.findOneAndUpdate({
        ...lease, state: 'active', subscriptionStatus: 'active', planId: latest.planId,
        billedPlanId: null, razorpaySubscriptionId: change.fromSubscriptionId,
        pendingSubscriptionId: { $exists: false }, pendingPlanId: { $exists: false }, pendingUpgrade: { $exists: false },
        checkoutState: { $exists: false },
      }, { $set: { pendingUpgrade: change, pendingPlanId: plan.id, pendingRazorpayPlanId: plan.providerId,
        pendingRazorpayPlanAmountPaise: plan.monthlyAmount * 100, checkoutState: 'creating', checkoutRequestedAt: new Date() } },
      { returnDocument: 'after' });
      if (!reservation) throw failure(409, 'The studio subscription changed. Review the plan again.');
      try {
        // Razorpay accepts cancellation at cycle end on the existing mandate. Store its
        // explicit acknowledgement before creating a separate future UPI mandate.
        const previous = await billing.razorpay('subscriptions/' + change.fromSubscriptionId + '/cancel',
          { method: 'POST', env, body: { cancel_at_cycle_end: true } });
        if (!billing.matchesSubscription(previous, change.fromSubscriptionId,
          latest.razorpayPlanId || env['RAZORPAY_' + latest.planId.toUpperCase() + '_PLAN_ID'], latest._id) ||
          previous.status !== 'active' || previous.current_end !== change.startsAt) {
          throw failure(502, 'Razorpay did not confirm the end of the current renewal. Check the subscription status.');
        }
        const acknowledged = await models.Workspace.updateOne(lease, { $set: { 'pendingUpgrade.renewalStopped': true } });
        if (!acknowledged.matchedCount || candidate.expiresAt <= nowSeconds())
          throw failure(409, 'The authorization window changed. Check the subscription status.');
        subscription = await billing.razorpay('subscriptions', { method: 'POST', env, body: {
          plan_id: plan.providerId, quantity: 1, total_count: billing.billingCycles, customer_notify: 1,
          start_at: candidate.startsAt, expire_by: candidate.expiresAt,
          notes: { workspaceId: String(latest._id), planId: plan.id, upgradeRequestId: change.requestId },
        } });
        if (!matchesReplacement(reservation, subscription, plan) || subscription.status !== 'created')
          throw failure(502, 'Razorpay returned different upgrade terms. Check the subscription status.');
        const saved = await models.Workspace.updateOne(lease, { $set: {
          pendingSubscriptionId: subscription.id, checkoutState: 'pending',
        } });
        if (!saved.matchedCount) throw failure(409, 'Check the subscription status before opening checkout again.');
      } catch {
        // A timed-out mutation can still have reached Razorpay. Future requests
        // may discover the same mandate, but never repeat either mutation.
        await models.Workspace.updateOne(lease, { $set: { checkoutState: 'reconcile' } }).catch(() => {});
        throw failure(409, 'Razorpay needs to confirm the upgrade. Check its status before trying again.');
      }
    } else {
      const plan = await billing.approvedPlan(candidate.planId, env, billing.pendingPlanApproval(latest));
      subscription = await billing.razorpay('subscriptions/' + latest.pendingSubscriptionId, { env });
      if (!matchesReplacement(latest, subscription, plan) || subscription.status !== 'created')
        throw failure(409, 'The upgrade checkout has changed. Check its status before continuing.');
    }

    return { ...candidate, subscriptionId: subscription.id, keyId: env.RAZORPAY_KEY_ID,
      studioName: latest.name, email: account.email, billingCycles: billing.billingCycles };
  });
}

async function recoverReplacement(workspace, env) {
  return billing.withBillingLease(workspace, async (latest, leaseToken) => {
    if (latest.pendingSubscriptionId) return latest.pendingSubscriptionId;
    const change = latest.pendingUpgrade;
    if (!change?.renewalStopped || latest.razorpaySubscriptionId !== change.fromSubscriptionId ||
        change.mode !== subscriptionBilling(env).mode) {
      throw failure(409, 'The previous renewal requires review. Contact support before making another payment.');
    }
    const plan = await billing.approvedPlan(latest.pendingPlanId, env, {
      providerId: latest.pendingRazorpayPlanId, amountPaise: latest.pendingRazorpayPlanAmountPaise,
    });
    const query = new URLSearchParams({
      plan_id: plan.providerId, from: String(Math.floor(new Date(latest.checkoutRequestedAt).getTime() / 1000) - 60), count: '100',
    });
    const result = await billing.razorpay('subscriptions?' + query, { env });
    const matches = result.items?.filter(item => matchesReplacement(latest, item, plan)) || [];
    if (matches.length !== 1)
      throw failure(409, 'The upgrade mandate could not be confirmed. Contact support before making another payment.');
    const saved = await models.Workspace.updateOne({ _id: latest._id, billingSyncToken: leaseToken },
      { $set: { pendingSubscriptionId: matches[0].id, checkoutState: 'pending' } });
    if (!saved.matchedCount) throw failure(409, 'The upgrade changed. Check its status again shortly.');
    return matches[0].id;
  });
}

async function upgradeStatus(workspace, account, env = process.env) {
  if (account.frozen) throw failure(403, 'This account has read-only access.');
  if (!workspace.pendingUpgrade) throw failure(409, 'There is no renewal upgrade to check.');
  const subscriptionId = workspace.pendingSubscriptionId || await recoverReplacement(workspace, env);
  return billing.refreshSubscription(workspace, subscriptionId, { env, pendingOnly: true });
}

async function reconcileUpgrade(workspace, replacement, plan, env) {
  const upgrade = workspace.pendingUpgrade;
  if (!upgrade.renewalStopped || upgrade.mode !== subscriptionBilling(env).mode ||
      upgrade.fromSubscriptionId !== workspace.razorpaySubscriptionId ||
      !matchesReplacement(workspace, replacement, plan)) {
    throw failure(409, 'The scheduled Razorpay upgrade could not be matched. Contact support.');
  }
  if (ended.has(replacement.status)) {
    if (nowSeconds() >= upgrade.startsAt && ended.has((await currentMandate(workspace, env)).status))
      return { checkoutStatus: 'ended', update: { $set: { subscriptionStatus: 'cancelled' }, $unset: billing.pendingUpgradeFields } };
    return { checkoutStatus: 'ended', update: { $set: { 'pendingUpgrade.authorization': 'ended' } } };
  }
  if (replacement.status === 'created') {
    const stillOpen = !upgrade.authorization && upgrade.startsAt - authorizationBufferSeconds > nowSeconds();
    return { checkoutStatus: stillOpen ? 'created' : 'processing' };
  }
  if (replacement.payment_method !== 'upi')
    throw failure(409, 'The replacement mandate is not a confirmed UPI mandate. Contact support.');
  const pending = { checkoutStatus: 'processing', update: { $set: { 'pendingUpgrade.authorization': 'received' } } };
  if (replacement.status !== 'active' || !Number.isSafeInteger(replacement.paid_count) || replacement.paid_count < 1 ||
      nowSeconds() < upgrade.startsAt) return pending;
  if (!ended.has((await currentMandate(workspace, env)).status))
    throw failure(503, 'The previous billing cycle is still closing. Check the upgrade status shortly.');
  const result = await billing.razorpay('invoices?' + new URLSearchParams({
    subscription_id: replacement.id, count: '10',
  }), { env });
  const expectedAmount = plan.monthlyAmount * 100;
  const invoice = result.items?.find(item => item.subscription_id === replacement.id && item.status === 'paid' &&
    item.currency === 'INR' && item.amount_paid === expectedAmount && item.amount_due === 0 &&
    (item.amount == null || item.amount === expectedAmount) &&
    (item.paid_at == null || (Number.isSafeInteger(item.paid_at) && item.paid_at >= upgrade.startsAt)) &&
    typeof item.payment_id === 'string' && /^pay_[A-Za-z0-9]+$/.test(item.payment_id));
  if (!invoice) {
    throw failure(503, 'The first renewal charge is still being verified. Check the upgrade status shortly.');
  }
  const payment = await billing.razorpay('payments/' + invoice.payment_id, { env });
  if (payment.id !== invoice.payment_id || payment.status !== 'captured' || payment.captured !== true ||
      payment.method !== 'upi' || payment.currency !== 'INR' || payment.amount !== expectedAmount ||
      payment.amount_refunded !== 0 || (payment.invoice_id && payment.invoice_id !== invoice.id)) {
    throw failure(409, 'The first renewal payment requires review. Contact support.');
  }
  if (plan.seatLimit < workspace.seatsReserved) throw failure(409, 'This studio exceeds the new plan’s seat limit.');
  return { checkoutStatus: 'active', update: {
    $set: { razorpaySubscriptionId: replacement.id, razorpayPlanId: plan.providerId,
      razorpayPlanAmountPaise: plan.monthlyAmount * 100, subscriptionStatus: 'active', planId: plan.id, seatLimit: plan.seatLimit },
    $unset: billing.pendingUpgradeFields,
  } };
}

module.exports = { upgradeEligible, upgradeView, upgradeQuote, startUpgrade, upgradeStatus, reconcileUpgrade };
