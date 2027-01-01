import { PlanName } from './PlanEmblem';
import { PlanLock } from './PlanLock';
import { canInvite } from './planAccess';
import { PlanHighlights } from './PlanHighlights';
import { MonthlyUsage } from './MonthlyUsage';
import OwnerFeedback from './OwnerFeedback';
import ClientDomain from './ClientDomain';
import { TeamDesk, TeamProfile } from './TeamDesk';
import { signedInMember } from './teamDirectory';
import { MemberPermissions } from './MemberPermissions';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, Building2, Check, Copy, CreditCard, MailPlus, RefreshCw, ShieldCheck, Trash2, UsersRound } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { isWorkspaceAccountFrozen } from '../utils/workspaceActions';
import { WorkspaceDialog, WorkspaceEmpty, WorkspaceError, WorkspaceHeader } from '../admin/components/operations/WorkspaceUI';
import { loadRazorpayCheckout, planPrice, roleLabel, saasRequest, safeDate, statusLabel, trialDaysLeft, workspaceId } from './api';
import { planAllowance } from './signupIntent';
import { renewalDate, upgradeNames, upgradeStatusText, upgradeTarget, upiCheckoutConfig, validUpgradeQuote } from './renewalUpgrade';
import { createWorkspacePreview } from './previewData';
import { PRODUCT_HELP_LINKS } from './productLinks';
import './saas.css';
import './studioTeamDesk.css';
import { IS_COMMERCIAL_DEPLOYMENT } from './release';
import StudioProductBrand from '../components/StudioProductBrand';

const tabs = [{ id: 'overview', label: 'Studio workspace', compactLabel: 'Workspace', icon: Building2 }, { id: 'team', label: 'Team & invitations', compactLabel: 'Team', icon: UsersRound }, { id: 'subscription', label: 'Plan & subscription', compactLabel: 'Plan', icon: CreditCard }];
const memberName = member => [member.firstName, member.lastName].filter(Boolean).join(' ') || member.email;
const emptyInvite = () => ({ email: '', role: 'staff' });

export default function WorkspacePage({ initialTab = 'overview' }) {
  const { user, token, updateUser } = useAuth();
  const [params, setParams] = useSearchParams();
  const previewMode = import.meta.env.DEV && user?.isPreview === true && !user?.workspace && params.get('preview') === 'saas';
  const [previewData] = useState(createWorkspacePreview);
  const [liveData, setData] = useState(null), [loading, setLoading] = useState(Boolean(user?.workspace)), [error, setError] = useState('');
  const [awaitingActivation, setAwaitingActivation] = useState(false);
  const [upgradeReview, setUpgradeReview] = useState(null);
  const [unpaidUpgrade, setUnpaidUpgrade] = useState(null);
  const [busy, setBusy] = useState(''), [dialog, setDialog] = useState(null), [inviteForm, setInviteForm] = useState(emptyInvite), [formError, setFormError] = useState(''), [createdInvite, setCreatedInvite] = useState(null);
  const invitationLink = createdInvite?.url;
  const mounted = useRef(true), checkout = useRef(null), actionLock = useRef(false);
  const showUpgradeResult = useRef(false);
  const currentTab = tabs.some(tab => tab.id === params.get('tab')) ? params.get('tab') : initialTab;
  const data = previewMode ? previewData : liveData;
  const activeWorkspace = previewMode ? previewData.workspace : user?.workspace;
  const load = useCallback(signal => {
    if (previewMode || !activeWorkspace) return;
    return saasRequest('/workspace', { signal, expectedToken: token }).then(result => {
      if (!result.workspace || workspaceId(result.workspace) !== workspaceId(activeWorkspace) || !Array.isArray(result.members)) throw new Error('Your studio details could not be confirmed. Please retry.');
      if (!signal?.aborted && mounted.current) {
        setData(result);
        setUnpaidUpgrade(null);
        if (result.workspace.planId && result.workspace.planId !== activeWorkspace.planId &&
            workspaceId(result.workspace) === workspaceId(activeWorkspace))
          updateUser({ workspace: { ...activeWorkspace, ...result.workspace } }, token);
        if (result.billing?.upgrade || result.billing?.checkout?.status !== 'pending') setAwaitingActivation(false);
        setError('');
        return result;
      }
    }).catch(failure => { if (failure.name !== 'AbortError' && mounted.current) setError(failure.message); })
      .finally(() => { if (!signal?.aborted && mounted.current) setLoading(false); });
  }, [activeWorkspace, previewMode, token, updateUser]);
  useEffect(() => { mounted.current = true; const controller = new AbortController(); load(controller.signal); return () => { mounted.current = false; controller.abort(); checkout.current?.close?.(); }; }, [load]);
  const selectTab = tab => setParams(previous => { const next = new URLSearchParams(previous); next.set('tab', tab); return next; }, { replace: true });
  const navigateTabs = event => {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const index = tabs.findIndex(tab => tab.id === currentTab);
    const next = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs[tabs.length - 1] : tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    selectTab(next.id);
    requestAnimationFrame(() => document.getElementById('saas-tab-' + next.id)?.focus());
  };
  const closeDialog = () => { if (!actionLock.current) { setDialog(null); setFormError(''); } };
  const openInvite = () => { setInviteForm(emptyInvite()); setFormError(''); setCreatedInvite(null); setDialog({ type: 'invite' }); };

  const invite = async event => {
    event.preventDefault(); if (previewMode || actionLock.current || !canManage) return;
    actionLock.current = true; setBusy('invite'); setFormError('');
    try {
      const result = await saasRequest('/invitations', { method: 'POST', body: { email: inviteForm.email.trim().toLowerCase(), role: inviteForm.role } });
      if (typeof result.acceptUrl !== 'string' || !result.invitation) throw new Error('The invitation link could not be confirmed. Please refresh before retrying.');
      if (!mounted.current) return;
      setCreatedInvite({ id: workspaceId(result.invitation), url: result.acceptUrl }); setDialog(null); setInviteForm(emptyInvite()); toast.success('Invitation link created'); await load();
    } catch (failure) { if (mounted.current) setFormError(failure.message); }
    finally { actionLock.current = false; if (mounted.current) setBusy(''); }
  };
  const changeAccess = async () => {
    if (previewMode || actionLock.current || !canManage || !dialog) return;
    actionLock.current = true; setBusy('member'); setFormError('');
    try {
      if (dialog.type === 'revoke') await saasRequest('/invitations/' + encodeURIComponent(workspaceId(dialog.invitation)), { method: 'DELETE' });
      else await saasRequest('/members/' + encodeURIComponent(workspaceId(dialog.member)), { method: 'PATCH', body: { role: dialog.role } });
      if (!mounted.current) return;
      if (dialog.type === 'revoke' && workspaceId(dialog.invitation) === createdInvite?.id) setCreatedInvite(null);
      setDialog(null); toast.success(dialog.type === 'revoke' ? 'Invitation revoked' : dialog.role === 'removed' ? 'Studio access removed' : 'Member role updated'); await load();
    } catch (failure) { if (mounted.current) setFormError(failure.message); }
    finally { actionLock.current = false; if (mounted.current) setBusy(''); }
  };
  const copyInvitation = async () => {
    try { await navigator.clipboard.writeText(invitationLink); toast.success('Invitation link copied'); }
    catch { toast.error('Copy is unavailable. Select the link and copy it manually.'); }
  };
  const workspace = data?.workspace;
  const owner = data?.role === 'owner';
  const canManage = owner && !isWorkspaceAccountFrozen(user);
  const selectedPlan = currentTab === 'subscription' ? params.get('plan') : null;
  useEffect(() => {
    if (loading || !selectedPlan || !data?.plans?.some(item => item.id === selectedPlan)) return;
    const frame = requestAnimationFrame(() => document.getElementById('compare-' + selectedPlan)?.scrollIntoView({ block: 'center' }));
    return () => cancelAnimationFrame(frame);
  }, [loading, data, selectedPlan]);
  const billingMode = data?.billing?.mode;
  const testBilling = billingMode === 'test';
  const checkoutInfo = data?.billing?.checkout;
  const upgrade = owner && data?.billing?.upgrade;
  const billingOwner = canManage && !previewMode && !user?.isPreview && Boolean(token);
  const viewingBilling = currentTab === 'subscription' && billingOwner;
  const upgradeHere = () => mounted.current && localStorage.getItem('token') === token;
  const canUpgrade = (item, timing) => viewingBilling && !loading && !awaitingActivation &&
    Boolean(workspaceId(workspace)) && workspaceId(workspace) === workspaceId(activeWorkspace) &&
    upgradeTarget(workspace, data?.billing, item, unpaidUpgrade, timing);
  const canCheckUpgrade = viewingBilling && Boolean(upgrade);
  const activePlan = workspace?.subscriptionStatus === 'active';
  const savedPlan = checkoutInfo?.status === 'pending' && data?.plans?.find(item => item.id === checkoutInfo.planId);
  const pendingPlan = !awaitingActivation && savedPlan;
  const canCheckStatus = viewingBilling && !upgrade && savedPlan && (testBilling || billingMode === 'live');
  // The plan buttons can be several screens below the outcome on a phone.
  useEffect(() => {
    if (busy || !showUpgradeResult.current) return;
    showUpgradeResult.current = false;
    if (!viewingBilling) return;
    const target = error ? '.studio-error' : upgrade ? '.saas-upgrade-status' : '.saas-subscription-summary';
    const feedback = document.querySelector('.saas-workspace-page ' + target);
    feedback?.scrollIntoView({ block: 'center' });
    if (!error && upgrade) feedback?.focus({ preventScroll: true });
  }, [busy, error, upgrade, viewingBilling]);
  const reviewUpgrade = async (item, timing) => {
    if (!canUpgrade(item, timing) || actionLock.current || !upgradeHere()) return;
    actionLock.current = true; setBusy('quote:' + item.id); setError('');
    try {
      const query = '/billing/upgrade?planId=' + encodeURIComponent(item.id) + (timing === 'now' ? '&timing=now' : '');
      const quote = await saasRequest(query, { expectedToken: token });
      if (!upgradeHere()) return;
      if (!validUpgradeQuote(quote, workspace, data.billing, item, timing)) throw new Error('The upgrade terms changed. Refresh your plan and review them again.');
      setUpgradeReview({ quote, target: item, studioId: workspaceId(workspace), token });
    } catch (failure) {
      if (upgradeHere()) {
        if (failure.status === 409) await load();
        showUpgradeResult.current = true;
        setError(failure.message);
      }
    } finally {
      actionLock.current = false;
      if (mounted.current) setBusy('');
    }
  };
  const checkUpgrade = async () => {
    if (!canCheckUpgrade || loading || actionLock.current || !upgradeHere()) return;
    showUpgradeResult.current = true;
    actionLock.current = true; setBusy('upgrade-status'); setError(''); setUnpaidUpgrade(null);
    try {
      const result = await saasRequest('/billing/upgrade/status', { method: 'POST', expectedToken: token, body: {} });
      if (!upgradeHere()) return;
      if (result.status !== 'verified') throw new Error('The upgrade could not be confirmed. Check its status again shortly.');
      const latest = await load();
      if (!upgradeHere() || !latest) return;
      const next = latest.billing?.upgrade;
      // Only a fresh, unpaid provider checkout for this exact upgrade may resume.
      if (result.checkoutStatus === 'created' && next?.status === 'pending' &&
          next.planId === upgrade.planId && next.startsAt === upgrade.startsAt && next.timing === upgrade.timing &&
          latest.billing.mode === billingMode) {
        setUnpaidUpgrade({ planId: next.planId, startsAt: next.startsAt, timing: next.timing });
      }
    } catch (failure) {
      if (upgradeHere()) {
        const latest = await load();
        if (!latest || latest.billing?.upgrade) setError(failure.message);
      }
    } finally {
      actionLock.current = false;
      if (mounted.current) setBusy('');
    }
  };
  const refresh = async () => {
    if (previewMode || loading || actionLock.current) return;
    if (canCheckUpgrade) return checkUpgrade();
    if (!canCheckStatus) { setLoading(true); return load(); }
    actionLock.current = true;
    setBusy('check-status');
    setError('');
    try {
      const result = await saasRequest('/billing/refresh', {
        method: 'POST', expectedToken: token, body: { mode: billingMode, planId: savedPlan.id },
      });
      if (!mounted.current) return;
      if (result.status !== 'verified' || !['active', 'ended', 'created', 'processing'].includes(result.checkoutStatus) ||
          (result.checkoutStatus === 'active' && result.subscriptionStatus !== 'active')) {
        throw new Error('Your checkout status could not be confirmed. Please try again.');
      }
      if (result.checkoutStatus === 'active') toast.success(testBilling ? 'Test subscription active' : 'Subscription active');
      else if (result.checkoutStatus === 'ended') toast('This checkout has ended. Choose a plan to start again.');
      else if (result.checkoutStatus === 'created' && !awaitingActivation) toast('Checkout is incomplete. Resume it to continue.');
      else {
        setAwaitingActivation(true);
        toast('Razorpay is still processing your subscription. Check again shortly.');
      }
      await load();
    } catch (failure) {
      // A webhook may have finished between displaying the checkout and checking it.
      if (mounted.current && failure.status === 409) {
        const latest = await load();
        if (!latest || !mounted.current) return;
        if (latest.workspace.subscriptionStatus === 'active') {
          toast.success(latest.billing?.mode === 'test' ? 'Test subscription active' : 'Subscription active');
          return;
        }
      }
      if (mounted.current) setError(failure.message);
    } finally {
      actionLock.current = false;
      if (mounted.current) setBusy('');
    }
  };
  const requiresSupport = Boolean(upgrade) || awaitingActivation || !['free', 'trial', 'trialing', 'cancelled', 'expired'].includes(workspace?.subscriptionStatus) ||
    Boolean(checkoutInfo && !pendingPlan);
  const canSubscribe = plan => billingOwner && !loading && !requiresSupport &&
    (!pendingPlan || pendingPlan.id === plan.id) && data.billing?.configured && (testBilling || billingMode === 'live') &&
    plan.configured && Boolean(planPrice(plan));
  const subscribe = async (plan, review = null) => {
    if (actionLock.current) return;
    const instant = review?.quote.timing === 'now';
    if (review) {
      if (!canUpgrade(plan, review.quote.timing) || !upgradeHere() ||
          review.token !== token || review.studioId !== workspaceId(workspace)) return;
      showUpgradeResult.current = true;
      setUpgradeReview(null);
    } else if (!canSubscribe(plan)) return;
    actionLock.current = true; setBusy('checkout:' + plan.id); setError('');
    const finish = () => { actionLock.current = false; if (mounted.current) setBusy(''); };
    let upgradeSubmitted = false;
    try {
      const Razorpay = await loadRazorpayCheckout();
      if (!mounted.current) { finish(); return; }
      if (review) {
        if (!upgradeHere() || !validUpgradeQuote(review.quote, workspace, data.billing, plan, review.quote.timing)) {
          throw new Error('This upgrade quote expired. Review the plan again before continuing.');
        }
        setUnpaidUpgrade(null);
        setAwaitingActivation(true);
        upgradeSubmitted = true;
      }
      const subscription = await saasRequest(review ? '/billing/upgrade' : '/billing/checkout', { method: 'POST', expectedToken: token, body: {
        planId: plan.id, mode: billingMode, monthlyAmount: plan.monthlyAmount,
        ...(review ? { startsAt: review.quote.startsAt, acceptedRenewalChange: true } : {}),
        ...(instant ? { timing: 'now' } : {}),
        ...(review?.quote.replaceScheduled === true ? { replaceScheduled: true } : {}),
      } });
      if (subscription.mode !== billingMode || typeof subscription.keyId !== 'string' ||
          /^rzp_(test|live)_[A-Za-z0-9]+$/.exec(subscription.keyId)?.[1] !== billingMode ||
          typeof subscription.subscriptionId !== 'string' || !/^sub_[A-Za-z0-9]+$/.test(subscription.subscriptionId) ||
          subscription.currency !== 'INR' || subscription.billingCycles !== 120 ||
          subscription.monthlyAmount !== plan.monthlyAmount ||
          (review && (subscription.startsAt !== review.quote.startsAt || subscription.planId !== plan.id ||
            subscription.currentPlanId !== workspace.planId || subscription.timing !== review.quote.timing ||
            (instant && subscription.expiresAt !== review.quote.expiresAt) ||
            (subscription.replaceScheduled === true) !== (review.quote.replaceScheduled === true) ||
            !validUpgradeQuote(review.quote, workspace, data.billing, plan, review.quote.timing) ||
            !upgradeHere()))) {
        throw new Error('The checkout details changed. Refresh your plan before continuing.');
      }
      if (!mounted.current) { finish(); return; }
      let verifying = false;
      const payment = new Razorpay({
        key: subscription.keyId, subscription_id: subscription.subscriptionId, name: 'Studio X OS',
        description: (testBilling ? 'Test mode · ' : '') + plan.name +
          (instant ? ' · ' + planPrice(plan) + ' today and monthly' : ' subscription'),
        ...(review ? { config: upiCheckoutConfig() } : {}),
        prefill: { name: memberName(user), email: user.email || '' }, theme: { color: '#272e23' },
        handler: async response => {
          if (!mounted.current || verifying || checkout.current !== payment || (review && !upgradeHere())) return;
          verifying = true;
          setAwaitingActivation(true);
          try {
            if (response?.razorpay_subscription_id !== subscription.subscriptionId) throw new Error('The checkout does not match your subscription. Refresh your plan before continuing.');
            const result = await saasRequest('/billing/verify', { method: 'POST', expectedToken: token, body: { razorpay_subscription_id: response.razorpay_subscription_id, razorpay_payment_id: response.razorpay_payment_id, razorpay_signature: response.razorpay_signature } });
            if (result.status !== 'verified') throw new Error('The payment has not been confirmed yet. Refresh your subscription status shortly.');
            if (mounted.current && (!review || upgradeHere())) {
              if (instant) {
                const latest = await load();
                if (!upgradeHere()) return;
                if (latest?.workspace.planId === plan.id && latest.workspace.subscriptionStatus === 'active' && !latest.billing?.upgrade) {
                  toast.success(plan.name + ' is active');
                } else {
                  toast('Payment confirmation is in progress. Check your upgrade status shortly.');
                }
              } else {
                if (review) toast('UPI checkout verified. Check your upgrade status for the next step.');
                else if (result.subscriptionStatus === 'active') toast.success(testBilling ? 'Test subscription active' : 'Subscription active');
                else toast('Checkout verified. You can check activation shortly.');
                await load();
              }
            }
          } catch (failure) {
            if (review && upgradeHere()) await load();
            if (mounted.current && (!review || upgradeHere())) setError(review
              ? (instant ? 'Payment could not be confirmed.' : 'UPI authorization could not be confirmed.') + ' Check the upgrade status before continuing.'
              : failure.message);
          }
          finally { checkout.current = null; finish(); }
        },
        modal: { ondismiss: async () => {
          if (verifying || checkout.current !== payment) return;
          checkout.current = null;
          if (mounted.current && (!review || upgradeHere())) await load();
          finish();
        } },
      });
      payment.on('payment.failed', response => {
        if (mounted.current && checkout.current === payment && !verifying)
          setError(review && !instant ? 'UPI authorization failed. Check the upgrade status before continuing.' :
            response?.error?.description || 'Your payment was not completed. Please retry from the checkout.');
      });
      checkout.current = payment; payment.open();
    } catch (failure) {
      checkout.current = null;
      if (review && !upgradeHere()) { showUpgradeResult.current = false; finish(); return; }
      if (mounted.current && (upgradeSubmitted || failure.status === 409)) await load();
      if (mounted.current) setError(upgradeSubmitted
        ? 'Upgrade checkout could not be confirmed. Your automatic renewal may have stopped. Check your plan status or contact support before continuing.'
        : failure.message);
      finish();
    }
  };

  if (!activeWorkspace) return <div className="saas-workspace-page"><WorkspaceHeader eyebrow="Studio X OS for teams" title="Your studio, ready to grow." description="Manage separate studio workspaces, people and subscriptions in one place." /><section className="studio-card saas-legacy-state"><span className="saas-workspace-emblem"><StudioProductBrand compact /></span><h2>Your current studio remains available.</h2><p>This account uses your existing Studio X OS. New multi-studio accounts are available when SaaS registration is configured. Your existing clients and projects stay in your current studio.</p><div><Link className="studio-button primary" to="/admin">Open your overview<ArrowRight size={15} /></Link><Link className="studio-button" to="/signup">Create a separate studio<ArrowUpRight size={15} /></Link></div></section></div>;
  const members = data?.members || [], invitations = data?.invitations || [], plans = data?.plans || [];
  const featuresOf = item => Array.isArray(item?.features) ? item.features : [];
  const included = featuresOf(plans[0]).filter(feature => plans.every(item => featuresOf(item).includes(feature)));
  const plan = plans.find(item => item.id === workspace?.planId);
  const higherPlan = plans.some(item => canUpgrade(item, 'now'));
  const changePlan = upgrade && plans.find(item => item.id === upgrade.planId);
  const upgradeNotice = upgrade && upgradeStatusText(upgrade, changePlan?.name || 'Plan');
  const resuming = changePlan && canUpgrade(changePlan, upgrade.timing);
  const replacement = changePlan && upgrade.timing === undefined && canUpgrade(changePlan, 'now');
  const reviewing = upgradeReview && canUpgrade(upgradeReview.target, upgradeReview.quote.timing) && upgradeReview.token === token &&
    upgradeReview.studioId === workspaceId(workspace);
  const instantReview = reviewing && upgradeReview.quote.timing === 'now';
  const resumeInstantReview = instantReview && upgrade?.timing === 'now';
  const reviewPlanName = reviewing && upgradeNames[upgradeReview.target.id];
  const billedPlan = owner && plans.find(item => item.id === checkoutInfo?.billedPlanId && item.id !== workspace?.planId);
  const daysLeft = trialDaysLeft(workspace?.trialEndsAt);
  const isTrial = ['trialing', 'trial'].includes(workspace?.subscriptionStatus);
  const trialEnded = isTrial && daysLeft === 0;
  const bonusDays = trialDaysLeft(workspace?.bonusUntil);
  const hasBonus = bonusDays > 0 && (isTrial || ['cancelled', 'expired'].includes(workspace?.subscriptionStatus));
  const accessNote = hasBonus
    ? `Complimentary access until ${safeDate(workspace.bonusUntil)}.`
    : workspace?.queuedDays > 0
      ? `${workspace.queuedDays} bonus ${workspace.queuedDays === 1 ? 'day starts' : 'days start'} when the paid subscription ends. Renewal dates stay the same.`
      : '';
  const remainingDays = hasBonus ? bonusDays : isTrial ? daysLeft : null;
  const trialDate = safeDate(workspace?.trialEndsAt);
  const subscriptionLabel = hasBonus && (!isTrial || trialEnded) ? 'Complimentary access' : statusLabel(trialEnded ? 'expired' : workspace?.subscriptionStatus);
  const subscriptionDetail = isTrial && !trialEnded
    ? `${daysLeft ?? '—'} days left in your trial · Ends ${trialDate}`
    : trialEnded ? `Trial ended on ${trialDate}` : statusLabel(workspace?.subscriptionStatus);
  const seatLimit = Number(data?.seats?.limit) || 0, seatsUsed = Number(data?.seats?.used) || 0;
  const seatsTaken = seatsUsed + (Number(data?.seats?.reserved) || 0);
  const seatUsage = seatsTaken + ' of ' + (seatLimit || '—') + (seatLimit === 1 ? ' seat taken' : ' seats taken');
  const teamView = IS_COMMERCIAL_DEPLOYMENT && currentTab === 'team';
  const showProfile = teamView && workspace;
  const self = teamView ? signedInMember(members, user, data?.role) : null;
  const inviteAction = owner && workspace && !canInvite(workspace)
    ? <PlanLock feature="team">Invite a member</PlanLock>
    : <button type="button" className="studio-button primary" onClick={openInvite} disabled={previewMode || !canManage || Boolean(busy) || seatsTaken >= seatLimit}><MailPlus size={16} />Invite a member</button>;
  return <div className={'saas-workspace-page' + (teamView ? ' sx-team-desk' : '')}>
    {!showProfile && <WorkspaceHeader title="Studio workspace" description="Manage your workspace, team access and subscription.">
      {!canCheckStatus && !canCheckUpgrade && <button type="button" className="studio-button" onClick={refresh} disabled={previewMode || loading || Boolean(busy)}>Refresh<RefreshCw size={15} /></button>}
    </WorkspaceHeader>}
    {previewMode && <aside className="saas-preview-notice" role="note"><ShieldCheck size={20} aria-hidden="true" /><div><strong>SaaS design preview</strong><p>Sample studio, team and trial data. Explore the tabs below. Accounts, invitations and payments are disabled.</p></div><Link className="studio-button small" to="/admin">Back to overview<ArrowRight size={14} /></Link></aside>}
    {params.get('start') === 'free' && !previewMode && <aside className="saas-preview-notice" role="note">
      <Building2 size={20} aria-hidden="true" /><div><strong>{workspace?.planId === 'free' ? 'You’re on Studio X Free.' : 'Free is for new studios.'}</strong>
        <p>To start a separate studio, open the studio picker and choose Create another studio. Select Free if offered. Your current plan stays the same.</p></div>
    </aside>}
    <WorkspaceError error={error} retry={refresh} />
    {loading && !data ? <WorkspaceEmpty loading /> : !workspace ? <WorkspaceEmpty headingLevel={2} title="Studio details are unavailable" description="Reconnect to load your workspace and team." /> : <>
      <div className={showProfile ? 'team-panel team-heading' : undefined}>
        {showProfile && <TeamProfile person={self || user} studio={workspace.name} />}
        <div className="saas-workspace-tabs" role="tablist" aria-label="Workspace management" onKeyDown={navigateTabs}>
          {tabs.map(tab => (
            <button key={tab.id} id={'saas-tab-' + tab.id} role="tab" type="button" aria-label={tab.label}
              tabIndex={currentTab === tab.id ? 0 : -1} aria-selected={currentTab === tab.id}
              aria-controls={'saas-panel-' + tab.id} onClick={() => selectTab(tab.id)}>
              <tab.icon size={16} aria-hidden="true" />
              <span className="saas-tab-full-label">{tab.label}</span>
              <span className="saas-tab-compact-label" aria-hidden="true">{tab.compactLabel}</span>
            </button>
          ))}
        </div>
      </div>
      <section role="tabpanel" aria-labelledby={'saas-tab-' + currentTab} id={'saas-panel-' + currentTab} className="saas-tab-content">
        {accessNote && currentTab !== 'team' && <p className="saas-help">{accessNote}</p>}
        {currentTab === 'overview' && <>
          <section className="studio-card saas-workspace-hero">
            <span className="saas-workspace-emblem"><Building2 size={26} strokeWidth={1.5} aria-hidden="true" /></span>
            <div><h2>{workspace.name}</h2><p>{roleLabel(data.role)}<span aria-hidden="true"> · </span><span className="saas-workspace-slug">{workspace.slug}</span></p></div>
            <span className={'saas-state ' + (isTrial && !trialEnded ? 'is-trial' : '')}>{subscriptionLabel}</span>
          </section>
          <div className="saas-summary-grid"><article className="studio-card saas-summary"><span>Your plan</span><strong><PlanName planId={workspace.planId} name={plan?.name || workspace.planId || 'Not selected'} /></strong><small>{subscriptionLabel}</small></article><article className="studio-card saas-summary"><span>Studio seats</span><strong>{seatsTaken}<em> / {seatLimit || '—'}</em></strong><small>{plan?.deviceLimit ? planAllowance(plan) : 'Seats in use'}</small></article><article className="studio-card saas-summary"><span>{hasBonus ? 'Access remaining' : isTrial ? 'Trial remaining' : 'Team members'}</span><strong>{remainingDays ?? members.length}<em>{remainingDays !== null ? ' days' : ''}</em></strong><small>{remainingDays !== null ? 'Until ' + safeDate(hasBonus ? workspace.bonusUntil : workspace.trialEndsAt) : 'Working together in this studio'}</small></article></div>
          <div className="saas-overview-grid"><section className="studio-card saas-content-card"><span className="saas-section-icon"><UsersRound size={21} /></span><h3>Bring your people together.</h3><p>Invite the people behind your projects and give each person their own sign-in.</p><div className="saas-avatar-stack" aria-label={members.length + ' studio members'}>{members.slice(0, 5).map(member => <span key={workspaceId(member)} title={memberName(member)}>{(member.firstName?.[0] || member.email?.[0] || '?').toUpperCase()}</span>)}</div><button type="button" className="studio-button" onClick={() => selectTab('team')}>Manage studio team<ArrowRight size={15} /></button></section><section className="studio-card saas-content-card"><span className="saas-section-icon"><ShieldCheck size={21} /></span><h3>A workspace of your own.</h3><p>Your branding, clients, documents and connected tools belong to this studio. Switch studios from the sidebar to open a different workspace.</p><Link className="studio-button" to="/admin/settings">Open studio settings<ArrowRight size={15} /></Link></section></div>
          {IS_COMMERCIAL_DEPLOYMENT && owner && user?.studioOwner && !user.isPreview && token &&
            workspaceId(workspace) === workspaceId(activeWorkspace) &&
            <>
              <ClientDomain key={'domain-' + workspaceId(workspace)} studioId={workspaceId(workspace)} token={token} frozen={!canManage} />
              <OwnerFeedback key={workspaceId(workspace)} studioId={workspaceId(workspace)} token={token} frozen={!canManage} />
            </>}
        </>}
        {currentTab === 'team' && <>
          {invitationLink && owner && <section className="studio-card saas-created-invite" role="status"><div><Check size={19} /><h2>Your invitation is ready.</h2></div>
            <p>Share this private link with the invited person. They’ll use their own Studio X OS password to join. This link is only shown when the invitation is created.</p>
            <label className="studio-field">Private invitation link<input readOnly className="studio-input" value={invitationLink} onFocus={event => event.target.select()} /></label>
            <button className="studio-button" type="button" onClick={copyInvitation}><Copy size={15} />Copy invitation link</button>
          </section>}
          {teamView ? <TeamDesk key={workspaceId(workspace)} data={data} self={self} canManage={canManage}
            preview={previewMode} busy={Boolean(busy)} refreshing={previewMode || loading || Boolean(busy)} refresh={refresh}
            seatLimit={seatLimit} seatsTaken={seatsTaken} seatUsage={seatUsage} openInvite={openInvite}
            onReview={next => { setFormError(''); setDialog(next); }} /> : <>
          <section className="studio-card saas-content-card">
            <div className="saas-section-heading">
              <div><h2>Your studio team</h2><p>Individual access for every person in your studio.</p></div>
              {inviteAction}
            </div>
            {!owner && <p className="saas-help">Only the studio owner can invite people or change access.</p>}{owner && seatLimit > 0 && seatsTaken >= seatLimit && <p className="saas-help">All seats are taken. Pending invitations reserve a seat until accepted, cancelled or expired.</p>}
            <div className="saas-member-list">{members.map(member => {
              const self = workspaceId(member) === (previewMode ? 'saas-preview-owner' : String(user.id || user._id));
              const editable = canManage && member.role !== 'owner' && !self;
              return <article className="saas-member" key={workspaceId(member)}><span className="saas-member-avatar" aria-hidden="true">{(member.firstName?.[0] || member.email?.[0] || '?').toUpperCase()}</span><div className="saas-member-identity"><strong>{memberName(member)}{self && <small>You</small>}</strong><span>{member.email}</span></div>{editable ? <select className="studio-input saas-member-role" aria-label={'Role for ' + memberName(member)} value={member.role} disabled={previewMode || Boolean(busy)} onChange={event => { setFormError(''); setDialog({ type: 'role', member, role: event.target.value }); }}><option value="admin">Administrator</option><option value="staff">Team member</option></select> : <span className="saas-member-role-label">{roleLabel(member.role)}</span>}{editable && <button type="button" className="studio-icon-button" aria-label={'Remove access for ' + memberName(member)} disabled={previewMode || Boolean(busy)} onClick={() => { setFormError(''); setDialog({ type: 'remove', member, role: 'removed' }); }}><Trash2 size={16} /></button>}
                {editable && !previewMode && <MemberPermissions id={workspaceId(member)} name={memberName(member)} workspace={workspace} disabled={Boolean(busy)} />}
              </article>;
            })}</div>
          </section>
          <section className="studio-card saas-content-card"><div className="saas-section-heading"><div><h2>Pending invitations <span className="saas-count">{invitations.length}</span></h2><p>Invitations reserve access until they’re accepted, expire or are revoked.</p></div></div>{invitations.length ? <div className="saas-member-list">{invitations.map(invitation => <article className="saas-member saas-invitation" key={workspaceId(invitation)}><span className="saas-member-avatar" aria-hidden="true"><MailPlus size={17} /></span><div className="saas-member-identity"><strong>{invitation.email}</strong><span>Expires {safeDate(invitation.expiresAt)}</span></div><span className="saas-member-role-label">{roleLabel(invitation.role)}</span>{canManage && <button type="button" className="studio-button small" disabled={previewMode || Boolean(busy)} onClick={() => { setFormError(''); setDialog({ type: 'revoke', invitation }); }}>Revoke</button>}</article>)}</div> : <div className="saas-empty"><MailPlus size={23} /><p>No invitations waiting.</p><small>Your team’s next chapter starts with an invitation.</small></div>}</section>
          </>}
        </>}
        {currentTab === 'subscription' && <>
          {testBilling && <aside className="saas-preview-notice" role="note"><ShieldCheck size={20} aria-hidden="true" /><div><strong>Razorpay test mode</strong><p>Use test payment details only. No money will be charged.</p></div></aside>}
          {canCheckStatus && <aside className="saas-preview-notice saas-billing-status" role="note">
            <CreditCard size={20} aria-hidden="true" />
            <div>
              <strong>{savedPlan.name} checkout pending</strong>
              <p>{awaitingActivation ? 'Waiting for Razorpay to confirm your subscription.'
                : 'Already paid? Check the status before resuming checkout.'}{' '}
                <a href={PRODUCT_HELP_LINKS.support} target="_blank" rel="noopener noreferrer">Contact support</a>
              </p>
            </div>
            <button type="button" className="studio-button" onClick={refresh} disabled={loading || Boolean(busy)}>
              {busy === 'check-status' ? 'Checking…' : 'Check status'}<RefreshCw size={15} />
            </button>
          </aside>}
          <section className="studio-card saas-subscription-summary">
            <div>
              <span className="saas-kicker">{billedPlan ? 'YOUR ACCESS PLAN' : 'YOUR CURRENT SUBSCRIPTION'}</span>
              <h2><PlanName planId={workspace.planId} name={plan?.name || workspace.planId || 'No plan selected'} /></h2>
              <p>{subscriptionDetail}</p>
              {billedPlan && <p>{`Your Razorpay subscription remains on ${billedPlan.name}.`}</p>}
            </div>
            <div><b>{seatUsage}</b>{plan?.deviceLimit && <small>{plan.deviceLimit} {plan.deviceLimit === 1 ? 'device' : 'devices'} included</small>}</div>
          </section>
          {upgradeNotice && <aside className="saas-preview-notice saas-billing-status saas-upgrade-status" tabIndex={-1} aria-label="Plan upgrade">
            <CreditCard size={20} aria-hidden="true" />
            <div>
              <strong role="status">{upgradeNotice.title}</strong>
              <p>{resuming && upgrade.timing === undefined
                ? 'Razorpay confirmed that this mandate still needs authorization. Your current plan will not renew automatically.'
                : upgradeNotice.text}{' '}
                <a href={PRODUCT_HELP_LINKS.support} target="_blank" rel="noopener noreferrer">Contact support</a>
              </p>
            </div>
            {canCheckUpgrade && <div className="saas-upgrade-actions">
              {replacement && <button type="button" className="studio-button primary" aria-haspopup="dialog" disabled={Boolean(busy)}
                onClick={() => reviewUpgrade(changePlan, 'now')}>{'Upgrade to ' + upgradeNames[changePlan.id] + ' now'}<ArrowRight size={15} aria-hidden="true" /></button>}
              {resuming && <button type="button" className={'studio-button' + (replacement ? '' : ' primary')} aria-haspopup="dialog" disabled={Boolean(busy)}
                onClick={() => reviewUpgrade(changePlan, upgrade.timing)}>{upgrade.timing === 'now' ? 'Resume payment' : 'Resume upgrade'}<ArrowRight size={15} aria-hidden="true" /></button>}
              <button type="button" className="studio-button" onClick={checkUpgrade} disabled={loading || Boolean(busy)}>
                {busy === 'upgrade-status' ? 'Checking…' : 'Check upgrade status'}<RefreshCw size={15} aria-hidden="true" />
              </button>
            </div>}
          </aside>}
          {!previewMode && <MonthlyUsage key={workspace.planId} workspace={workspace} />}
          {owner && !upgrade && !higherPlan && !canCheckStatus && (requiresSupport || pendingPlan) && <aside className="saas-preview-notice" role="note">
            <CreditCard size={20} aria-hidden="true" />
            <div>
              <strong>{activePlan ? 'Change your plan' : pendingPlan ? pendingPlan.name + ' checkout pending' : 'Check your subscription'}</strong>
              <p>{activePlan ? 'To switch plans, contact support with your studio name and preferred plan. You do not need another subscription.'
                : checkoutInfo?.status === 'preparing' ? 'Checkout is being prepared. Refresh shortly to check its status.'
                : 'Refresh your subscription status or contact support before making another payment.'}</p>
            </div>
            <a className="studio-button small" href={PRODUCT_HELP_LINKS.support} target="_blank" rel="noopener noreferrer">Contact support<ArrowUpRight size={14} /></a>
          </aside>}
          <div className="saas-plan-heading"><h2>Compare plans</h2><p>Monthly limits apply separately to enquiries, client contacts, projects, quotations and invoices. The owner uses one seat. Devices are shared across the studio.</p></div>
          {!upgrade && higherPlan && <p className="saas-help">Upgrade with UPI AutoPay. Your new plan starts as soon as your first monthly payment is confirmed.</p>}
          {canManage && !previewMode && !requiresSupport && data.billing?.configured && <p className="saas-help">
            {testBilling ? 'Test checkout simulates monthly renewal for up to 120 months.'
              : 'Razorpay will charge the selected price every month for up to 120 months unless you cancel. Contact support to cancel.'}
          </p>}
          <div className="saas-plan-grid">{plans.map(item => {
            const price = planPrice(item), current = item.id === workspace.planId;
            const extras = featuresOf(item).filter(feature => !included.includes(feature));
            const showAction = item.id !== 'free' && data.billing?.configured && !requiresSupport && (!pendingPlan || pendingPlan.id === item.id);
            return <article id={'compare-' + item.id} className={'studio-card saas-plan' + (current ? ' is-current' : '') + (item.id === selectedPlan ? ' is-suggested' : '')} key={item.id}>
              <header>
                <h3><PlanName planId={item.id} name={item.name} /></h3>
                {item.id === 'studio' && !current && item !== billedPlan && <span className="saas-plan-current">Recommended</span>}
                {current && <span className="saas-plan-current">{billedPlan ? 'Access' : 'Current'}</span>}
                {item === billedPlan && <span className="saas-plan-current">Billed</span>}
              </header>
              <div className="saas-plan-price">{item.id === 'free' ? <strong>₹0</strong> : price ? <><strong>{price}</strong><span> / month</span></> : <strong className="saas-price-pending">Price unavailable</strong>}</div>
              <p>{item.deviceLimit ? planAllowance(item) : item.seatLimit + ' studio seats'}</p>
              <PlanHighlights planId={item.id} limits={item.recordLimits} />
              {extras.length > 0 && <ul>{extras.map(feature => <li key={feature}><Check size={15} />{feature}</li>)}</ul>}
              {!upgrade && canUpgrade(item, 'now') && <button type="button" className="studio-button primary saas-upgrade-button"
                aria-haspopup="dialog" disabled={Boolean(busy)} onClick={() => reviewUpgrade(item, 'now')}>
                {busy === 'quote:' + item.id ? 'Checking price…' : 'Upgrade to ' + upgradeNames[item.id] + ' now'}<ArrowRight size={15} aria-hidden="true" />
              </button>}
              {showAction && <button type="button" className={'studio-button' + (current ? ' primary' : '')}
                disabled={!canSubscribe(item) || Boolean(busy)} onClick={() => subscribe(item)}>
                {busy === 'checkout:' + item.id ? 'Opening checkout…' : !price ? 'Price unavailable' : pendingPlan ? 'Resume checkout' : testBilling ? 'Test ' + item.name : current && isTrial ? 'Activate this plan' : 'Choose ' + item.name}
                <ArrowRight size={14} />
              </button>}
            </article>;
          })}</div>
          {included.length > 0 && <div className="saas-plan-included">
            <strong>Included in every plan</strong>
            <ul>{included.map(feature => <li key={feature}><Check size={15} aria-hidden="true" />{feature}</li>)}</ul>
          </div>}
          {!data.billing?.configured && !requiresSupport && !pendingPlan && <p className="saas-help"><CreditCard size={16} />Paid checkout is currently unavailable. No payment has been requested.</p>}{!owner && <p className="saas-help">The studio owner manages the subscription.</p>}<p className="saas-billing-note">Client invoices and payment schedules are managed separately in Finance and Settings → Billing & payments.</p>
        </>}
      </section>
    </>}
    {dialog?.type === 'invite' && <WorkspaceDialog title="Invite someone to your studio" busy={Boolean(busy)} error={formError} onClose={closeDialog} onSubmit={invite} submitLabel="Create invitation"><label className="studio-field">Email address<input type="email" className="studio-input" value={inviteForm.email} onChange={event => setInviteForm(previous => ({ ...previous, email: event.target.value }))} required maxLength={254} autoComplete="email" placeholder="person@yourstudio.com" /></label><label className="studio-field">Workspace role<select className="studio-input" value={inviteForm.role} onChange={event => setInviteForm(previous => ({ ...previous, role: event.target.value }))}><option value="staff">Team member</option><option value="admin">Administrator</option></select></label><p className="saas-help">You’ll receive a private invitation link to share. This does not send an email automatically. The invited person signs in with their own account.</p></WorkspaceDialog>}
    {dialog && dialog.type !== 'invite' && <WorkspaceDialog title={dialog.type === 'revoke' ? 'Revoke this invitation?' : dialog.role === 'removed' ? 'Remove studio access?' : 'Change workspace role?'} busy={Boolean(busy)} error={formError} onClose={closeDialog} footer={<><button type="button" className="studio-button" onClick={closeDialog} disabled={previewMode || Boolean(busy)}>Cancel</button><button type="button" className="studio-button primary" onClick={changeAccess} disabled={previewMode || Boolean(busy)}>{busy ? 'Updating…' : dialog.type === 'revoke' ? 'Revoke invitation' : dialog.role === 'removed' ? 'Remove access' : 'Change role'}</button></>}><p className="saas-help">{dialog.type === 'revoke' ? `${dialog.invitation.email} will no longer be able to use this invitation link.` : dialog.role === 'removed' ? `${memberName(dialog.member)} will lose access to this studio. Their project records remain in the studio.` : `${memberName(dialog.member)} will become a ${roleLabel(dialog.role).toLowerCase()} in this studio.`}</p></WorkspaceDialog>}
    {reviewing && <WorkspaceDialog title={resumeInstantReview || !instantReview
      ? 'Resume upgrade to ' + reviewPlanName + '?' : 'Upgrade to ' + reviewPlanName + ' now?'}
      busy={Boolean(busy)} onClose={() => setUpgradeReview(null)} footer={<>
        <button type="button" className="studio-button" disabled={Boolean(busy)} onClick={() => setUpgradeReview(null)}>Cancel</button>
        <button type="button" className="studio-button primary" disabled={Boolean(busy)} onClick={() => subscribe(upgradeReview.target, upgradeReview)}>
          {instantReview ? 'Continue to payment' : 'Resume UPI AutoPay'}
        </button>
      </>}>
      <div className="saas-upgrade-review">
        {testBilling && <strong>Razorpay test mode</strong>}
        {instantReview ? <>
          <p><strong>{planPrice(upgradeReview.target)} due today</strong></p>
          <p>Your new monthly cycle starts once Razorpay confirms payment. UPI AutoPay then charges <strong>{planPrice(upgradeReview.target)} per month</strong> for up to 120 months unless cancelled.</p>
          <p>Your remaining {plan?.name} time carries no credit toward this payment.</p>
          {upgradeReview.quote.replaceScheduled === true &&
            <p>Continuing cancels your unpaid scheduled {reviewPlanName} upgrade and opens a new checkout for payment today.</p>}
          <p className="saas-upgrade-warning"><strong>{upgrade?.renewalStopped
            ? 'Automatic renewal for your current plan has stopped.'
            : 'Continuing stops automatic renewal for your current plan.'}</strong>{' '}
            If you leave without paying, your current plan stays active until {renewalDate(upgradeReview.quote.startsAt)}, when it expires.</p>
        </> : <>
          <p>Your paid access to {plan?.name} continues until <strong>{renewalDate(upgradeReview.quote.startsAt)}</strong>.</p>
          <p>Starting then, Razorpay will charge <strong>{planPrice(upgradeReview.target)} per month</strong> for {upgradeReview.target.name} for up to 120 months unless cancelled. Your upgrade starts after the first monthly payment succeeds.</p>
          <p className="saas-upgrade-warning"><strong>Your current automatic renewal has stopped.</strong>{' '}
            If you leave without authorizing the new UPI AutoPay mandate, your current plan won’t renew.</p>
          <p>You may see a small refundable authorization charge in your UPI app. The full monthly charge is due on the scheduled date.</p>
          {renewalDate(upgradeReview.quote.expiresAt) && <p>Authorize by {renewalDate(upgradeReview.quote.expiresAt)}.</p>}
        </>}
      </div>
    </WorkspaceDialog>}
  </div>;
}
