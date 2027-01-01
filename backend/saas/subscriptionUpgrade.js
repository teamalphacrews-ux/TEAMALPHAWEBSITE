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
  const view = { planId: workspace.pendingPlanId, startsAt: change.startsAt, status, renewalStopped: change.renewalStopped === true };
  if (change.timing === 'now') view.timing = 'now';
  if (!change.timing && status === 'pending' && canResume(workspace, workspace.pendingPlanId, change.mode) &&
      change.startsAt > nowSeconds() + minimumLeadSeconds) view.instantReplacementAvailable = true;
  return view;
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

function details(workspace, plan, startsAt, mode, timing) {
  const result = { planId: plan.id, currentPlanId: workspace.planId, monthlyAmount: plan.monthlyAmount,
    currency: 'INR', mode, startsAt, expiresAt: startsAt - authorizationBufferSeconds };
  if (timing === 'now') result.timing = 'now';
  return result;
}

function canResume(workspace, planId, mode) {
  const upgrade = workspace.pendingUpgrade;
  return workspace.state === 'active' && workspace.subscriptionStatus === 'active' &&
    !workspace.billedPlanId && workspace.pendingPlanId === planId && upgrade.mode === mode &&
    upgrade.renewalStopped && upgrade.fromSubscriptionId === workspace.razorpaySubscriptionId &&
    providerId(workspace.pendingSubscriptionId) && workspace.checkoutState === 'pending' && !upgrade.authorization &&
    upgrade.startsAt - authorizationBufferSeconds > nowSeconds();
}

function unapproved(subscription, status) {
  return subscription.status === status && subscription.paid_count === 0 &&
    subscription.customer_id == null && subscription.payment_method == null;
}

async function reviewUpgrade(workspace, planId, env, timing) {
  const { mode, checkoutReady } = subscriptionBilling(env);
  if (timing !== undefined && timing !== 'now') throw failure(400, 'Choose a valid upgrade timing.');
  if (!checkoutReady) throw failure(503, 'Razorpay subscription checkout is not configured.');
  if (!isHigher(workspace.planId, planId)) throw failure(400, 'Choose an available higher plan.');
  if (workspace.pendingUpgrade) {
    const change = workspace.pendingUpgrade;
    if (!canResume(workspace, planId, mode) || (change.timing && change.timing !== timing) ||
        (change.replacingScheduled && timing !== 'now'))
      throw failure(409, 'An upgrade is already in progress. Check its status before continuing.');
    const plan = await billing.approvedPlan(planId, env, billing.pendingPlanApproval(workspace), { workspace });
    const candidate = details(workspace, plan, change.startsAt, mode, timing);
    if (timing === 'now' && !change.timing) {
      const [scheduled, current] = await Promise.all([
        billing.razorpay('subscriptions/' + workspace.pendingSubscriptionId, { env }), currentMandate(workspace, env),
      ]);
      const expectedStatus = change.replacingScheduled ? 'cancelled' : 'created';
      if (!matchesReplacement(workspace, scheduled, plan) || scheduled.notes.planId !== plan.id ||
          !unapproved(scheduled, expectedStatus) || current.status !== 'active' ||
          current.quantity !== 1 || !Number.isSafeInteger(current.paid_count) || current.paid_count < 1 ||
          current.current_end !== change.startsAt || change.startsAt <= nowSeconds() + minimumLeadSeconds) {
        throw failure(409, 'The scheduled upgrade cannot be replaced. Check its status before continuing.');
      }
      candidate.replaceScheduled = true;
    }
    return { candidate, plan };
  }
  if (!upgradeEligible(workspace, env))
    throw failure(409, 'This subscription is unavailable for an automatic upgrade. Contact support.');
  const [plan, current] = await Promise.all([billing.approvedPlan(planId, env, {}, { workspace }), currentMandate(workspace, env)]);
  if (!validCurrentCycle(current))
    throw failure(409, 'This paid cycle cannot be upgraded. Check again after renewal or contact support.');
  return { candidate: details(workspace, plan, current.current_end, mode, timing), plan };
}

async function upgradeQuote(workspace, planId, env = process.env, timing) {
  return (await reviewUpgrade(workspace, planId, env, timing)).candidate;
}

function assertApprovedQuote(candidate, accepted) {
  if (accepted.acceptedRenewalChange !== true || candidate.startsAt !== accepted.startsAt ||
      candidate.mode !== accepted.mode || candidate.monthlyAmount !== accepted.monthlyAmount ||
      (candidate.replaceScheduled === true) !== (accepted.replaceScheduled === true)) {
    throw failure(409, 'Review and confirm the upgrade and new monthly price before opening checkout.');
  }
}

function matchesReplacement(workspace, subscription, plan) {
  const upgrade = workspace.pendingUpgrade;
  const matchingStart = upgrade.timing === 'now'
    ? subscription.notes?.upgradeTiming === 'now' && subscription.notes.planId === plan.id &&
      (subscription.status !== 'created' || subscription.start_at == null)
    : subscription.start_at === upgrade.startsAt;
  return providerId(subscription.id) &&
    billing.matchesSubscription(subscription, workspace.pendingSubscriptionId || subscription.id, plan.providerId, workspace._id) &&
    subscription.notes?.upgradeRequestId === upgrade.requestId &&
    matchingStart && subscription.expire_by === upgrade.startsAt - authorizationBufferSeconds &&
    billing.matchesCheckoutTerms(subscription);
}

async function createReplacement(latest, lease, candidate, plan, env) {
  const scheduledId = candidate.replaceScheduled ? latest.pendingSubscriptionId : undefined;
  let reservationFilter = {
    ...lease, state: 'active', subscriptionStatus: 'active', planId: latest.planId,
    billedPlanId: null, razorpaySubscriptionId: latest.razorpaySubscriptionId,
    pendingSubscriptionId: { $exists: false }, pendingPlanId: { $exists: false }, pendingUpgrade: { $exists: false },
    checkoutState: { $exists: false },
  };
  if (scheduledId) {
    reservationFilter = { ...reservationFilter, pendingSubscriptionId: scheduledId, pendingPlanId: plan.id,
      'pendingUpgrade.requestId': latest.pendingUpgrade.requestId, checkoutState: 'pending' };
    delete reservationFilter.pendingUpgrade;
    // Keep the exact scheduled mandate recorded until its cancellation is confirmed.
    const held = await models.Workspace.updateOne(reservationFilter,
      { $set: { checkoutState: 'creating', 'pendingUpgrade.replacingScheduled': true } });
    if (!held.matchedCount) throw failure(409, 'The scheduled upgrade changed. Review the plan again.');
    reservationFilter.checkoutState = 'creating';
  }
  try {
    if (scheduledId && !latest.pendingUpgrade.replacingScheduled) {
      const previous = await billing.razorpay('subscriptions/' + scheduledId + '/cancel',
        { method: 'POST', env, body: { cancel_at_cycle_end: false } });
      if (!matchesReplacement(latest, previous, plan) || !unapproved(previous, 'cancelled'))
        throw failure(502, 'Razorpay did not confirm cancellation of the unapproved scheduled upgrade.');
    }

    const change = { startsAt: candidate.startsAt, fromSubscriptionId: latest.razorpaySubscriptionId,
      mode: candidate.mode, requestId: crypto.randomBytes(16).toString('hex'), renewalStopped: !!scheduledId };
    if (candidate.timing) change.timing = candidate.timing;
    const reservation = await models.Workspace.findOneAndUpdate(reservationFilter, {
      $set: { pendingUpgrade: change, pendingPlanId: plan.id, pendingRazorpayPlanId: plan.providerId,
        pendingRazorpayPlanAmountPaise: plan.monthlyAmount * 100, checkoutState: 'creating', checkoutRequestedAt: new Date() },
      $unset: { pendingSubscriptionId: 1 },
    }, { returnDocument: 'after' });
    if (!reservation) throw failure(409, 'The studio subscription changed. Review the plan again.');

    if (!scheduledId) {
      const previous = await billing.razorpay('subscriptions/' + change.fromSubscriptionId + '/cancel',
        { method: 'POST', env, body: { cancel_at_cycle_end: true } });
      if (!billing.matchesSubscription(previous, change.fromSubscriptionId,
        latest.razorpayPlanId || env['RAZORPAY_' + latest.planId.toUpperCase() + '_PLAN_ID'], latest._id) ||
        previous.status !== 'active' || previous.current_end !== change.startsAt) {
        throw failure(502, 'Razorpay did not confirm the end of the current renewal. Check the subscription status.');
      }
      const acknowledged = await models.Workspace.updateOne(lease, { $set: { 'pendingUpgrade.renewalStopped': true } });
      if (!acknowledged.matchedCount) throw failure(409, 'Check the subscription status before opening checkout again.');
    }
    if (candidate.expiresAt <= nowSeconds())
      throw failure(409, 'The authorization window changed. Check the subscription status.');
    const notes = { workspaceId: String(latest._id), planId: plan.id, upgradeRequestId: change.requestId };
    const body = { plan_id: plan.providerId, quantity: 1, total_count: billing.billingCycles, customer_notify: 1,
      expire_by: candidate.expiresAt, notes };
    if (candidate.timing === 'now') notes.upgradeTiming = 'now';
    else body.start_at = candidate.startsAt;
    const subscription = await billing.razorpay('subscriptions', { method: 'POST', env, body });
    if (!matchesReplacement(reservation, subscription, plan) ||
        (candidate.timing === 'now' ? !unapproved(subscription, 'created') : subscription.status !== 'created'))
      throw failure(502, 'Razorpay returned different upgrade terms. Check the subscription status.');
    const saved = await models.Workspace.updateOne(lease, { $set: {
      pendingSubscriptionId: subscription.id, checkoutState: 'pending',
    } });
    if (!saved.matchedCount) throw failure(409, 'Check the subscription status before opening checkout again.');
    return subscription;
  } catch {
    // A timed-out mutation can still have reached Razorpay. Reconcile its recorded
    // identity with the provider before allowing any other checkout.
    await models.Workspace.updateOne({ ...lease, checkoutState: 'creating' },
      { $set: { checkoutState: 'reconcile' } }).catch(() => {});
    throw failure(409, 'Razorpay needs to confirm the upgrade. Check its status before trying again.');
  }
}

async function startUpgrade(workspace, account, accepted = {}, env = process.env) {
  if (account.frozen) throw failure(403, 'This account has read-only access.');
  if (accepted.acceptedRenewalChange !== true) throw failure(400, 'Confirm how your current plan will renew.');
  return billing.withBillingLease(workspace, async (latest, leaseToken) => {
    const { candidate, plan } = await reviewUpgrade(latest, accepted.planId, env, accepted.timing);
    assertApprovedQuote(candidate, accepted);
    const lease = { _id: latest._id, billingSyncToken: leaseToken };
    let subscription;
    if (!latest.pendingUpgrade || candidate.replaceScheduled) {
      subscription = await createReplacement(latest, lease, candidate, plan, env);
    } else {
      subscription = await billing.razorpay('subscriptions/' + latest.pendingSubscriptionId, { env });
      if (!matchesReplacement(latest, subscription, plan) ||
          (candidate.timing === 'now' ? !unapproved(subscription, 'created') : subscription.status !== 'created'))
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
    }, { workspace: latest });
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
  const instant = upgrade.timing === 'now';
  if (!upgrade.renewalStopped || upgrade.mode !== subscriptionBilling(env).mode ||
      upgrade.fromSubscriptionId !== workspace.razorpaySubscriptionId ||
      !matchesReplacement(workspace, replacement, plan)) {
    throw failure(409, 'The Razorpay upgrade could not be matched. Contact support.');
  }
  if (ended.has(replacement.status)) {
    if (nowSeconds() >= upgrade.startsAt && ended.has((await currentMandate(workspace, env)).status))
      return { checkoutStatus: 'ended', update: { $set: { subscriptionStatus: 'cancelled' }, $unset: billing.pendingUpgradeFields } };
    if (upgrade.replacingScheduled && !upgrade.authorization && unapproved(replacement, 'cancelled') &&
        upgrade.startsAt > nowSeconds() + minimumLeadSeconds) {
      // The old ID is still reserved, so no POST creating the immediate mandate
      // could have run. Resume only after this read confirms the old cancellation.
      return { checkoutStatus: 'processing', update: { $set: { checkoutState: 'pending' } } };
    }
    return { checkoutStatus: 'ended', update: { $set: { 'pendingUpgrade.authorization': 'ended' } } };
  }
  if (replacement.status === 'created') {
    const stillOpen = workspace.checkoutState === 'pending' && !upgrade.authorization &&
      upgrade.startsAt - authorizationBufferSeconds > nowSeconds() && (!instant || unapproved(replacement, 'created'));
    return { checkoutStatus: stillOpen ? 'created' : 'processing' };
  }
  if (replacement.payment_method !== 'upi')
    throw failure(409, 'The replacement mandate is not a confirmed UPI mandate. Contact support.');
  const pending = { checkoutStatus: 'processing', update: { $set: { 'pendingUpgrade.authorization': 'received' } } };
  if (replacement.status !== 'active' || !Number.isSafeInteger(replacement.paid_count) || replacement.paid_count < 1 ||
      (!instant && nowSeconds() < upgrade.startsAt)) return pending;
  const previous = await currentMandate(workspace, env);
  const originalCycleOpen = instant && previous.status === 'active' && previous.current_end === upgrade.startsAt &&
    nowSeconds() < upgrade.startsAt;
  if (!ended.has(previous.status) && !originalCycleOpen)
    throw failure(503, 'The previous billing cycle is still closing. Check the upgrade status shortly.');
  const result = await billing.razorpay('invoices?' + new URLSearchParams({
    subscription_id: replacement.id, count: '10',
  }), { env });
  const expectedAmount = plan.monthlyAmount * 100;
  const firstPaymentFrom = instant ? Math.floor(new Date(workspace.checkoutRequestedAt).getTime() / 1000) : upgrade.startsAt;
  const invoice = result.items?.find(item => item.subscription_id === replacement.id && item.status === 'paid' &&
    item.currency === 'INR' && item.amount_paid === expectedAmount && item.amount_due === 0 &&
    (item.amount == null || item.amount === expectedAmount) &&
    ((!instant && item.paid_at == null) || (Number.isSafeInteger(item.paid_at) && item.paid_at >= firstPaymentFrom)) &&
    (!instant || (typeof item.id === 'string' && /^inv_[A-Za-z0-9]+$/.test(item.id))) &&
    typeof item.payment_id === 'string' && /^pay_[A-Za-z0-9]+$/.test(item.payment_id));
  if (!invoice) {
    throw failure(503, 'The first upgrade payment is still being verified. Check the upgrade status shortly.');
  }
  const payment = await billing.razorpay('payments/' + invoice.payment_id, { env });
  const linkedPayment = payment.invoice_id === invoice.id || (payment.invoice_id == null &&
    typeof invoice.order_id === 'string' && /^order_[A-Za-z0-9]+$/.test(invoice.order_id) && payment.order_id === invoice.order_id);
  if (payment.id !== invoice.payment_id || payment.status !== 'captured' || payment.captured !== true ||
      payment.method !== 'upi' || payment.currency !== 'INR' || payment.amount !== expectedAmount ||
      payment.amount_refunded !== 0 || (payment.invoice_id && payment.invoice_id !== invoice.id) ||
      (instant && (!linkedPayment || !Number.isSafeInteger(payment.created_at) || payment.created_at < firstPaymentFrom ||
        payment.created_at > upgrade.startsAt - authorizationBufferSeconds || payment.created_at > invoice.paid_at))) {
    throw failure(409, 'The first upgrade payment requires review. Contact support.');
  }
  if (plan.seatLimit < workspace.seatsReserved) throw failure(409, 'This studio exceeds the new plan’s seat limit.');
  return { checkoutStatus: 'active', update: {
    $set: { razorpaySubscriptionId: replacement.id, razorpayPlanId: plan.providerId,
      razorpayPlanAmountPaise: plan.monthlyAmount * 100, subscriptionStatus: 'active', planId: plan.id, seatLimit: plan.seatLimit },
    $unset: billing.pendingUpgradeFields,
  } };
}

module.exports = { upgradeEligible, upgradeView, upgradeQuote, startUpgrade, upgradeStatus, reconcileUpgrade };
