import FreePlanChoice from './FreePlanChoice';
import { PlanName } from './PlanEmblem';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { isWorkspaceSession, openWorkspaceSession, roleLabel, saasRequest, safeDate } from './api';
import { SignupFrame, PasswordField } from './AuthFrame';
import { SocialAuthButtons } from './SocialAuth';
import { publicSignupMode, socialProviderState } from './publicAuthConfig';
import { usePublicConfig } from './usePublicConfig';
import PublicConfigStatus from './PublicConfigStatus';
import { useSignupPlan } from './useSignupPlan';
import { signupPlanSummary } from './signupIntent';

const failureMessage = error => error?.message === 'Failed to fetch' ? 'We could not reach Studio OS. Check your connection and try again.' : error?.message || 'Please try again.';
export function SignupPage() {
  const { user, token } = useAuth();
  const { config, loading, slow, error: configError, retry } = usePublicConfig();
  const signupMode = loading || configError ? 'closed' : publicSignupMode(config);
  const plan = useSignupPlan();
  const wantsFree = plan === 'free';
  const [useFree, chooseFree] = useState(false);
  const freePlan = config?.freePlanAvailable === true && useFree;
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [providerBusy, setProviderBusy] = useState(false);
  const submitting = useRef(false);
  const beginProvider = useCallback(() => { if (submitting.current) return false; submitting.current = true; setProviderBusy(true); return true; }, []);
  const finishProvider = useCallback(() => { submitting.current = false; setProviderBusy(false); }, []);
  const [form, setForm] = useState({ studioName: '', firstName: '', lastName: '', email: '', password: '' });
  if (token && user?.workspace) return <Navigate to={wantsFree ? '/admin/subscription?start=free' : '/admin'} replace />;
  if (wantsFree && !loading && !configError && (signupMode === 'closed' || config.freePlanAvailable !== true))
    return <SignupFrame title="Free registration is unavailable.">
      <p className="saas-info">No studio has been created. <a href="/studio-os#plans">Check current plans</a></p>
    </SignupFrame>;
  const change = event => setForm(previous => ({ ...previous, [event.target.name]: event.target.value }));
  const submit = async event => {
    event.preventDefault(); if (submitting.current || signupMode !== 'all') return;
    if (wantsFree && !freePlan) { setError('Confirm Studio X Free before creating your studio.'); return; }
    submitting.current = true; setBusy(true); setError('');
    try {
      // A paid plan preference never activates billing at signup.
      const result = await saasRequest('/signup', { method: 'POST', publicRequest: true, body: {
        ...form, ...(freePlan && { freePlan }), studioName: form.studioName.trim(), firstName: form.firstName.trim(),
        lastName: form.lastName.trim(), email: form.email.trim().toLowerCase(),
      } });
      if (!isWorkspaceSession(result)) throw new Error('Your studio session could not be confirmed. Please sign in.');
      setForm(previous => ({ ...previous, password: '' })); await openWorkspaceSession(result);
    } catch (failure) { setError(failureMessage(failure)); } finally { submitting.current = false; setBusy(false); }
  };
  const hasProvider = ['google', 'apple'].some(provider => socialProviderState(config, provider, 'signup', loading) === 'ready');
  const closed = !loading && !configError && signupMode === 'closed';
  const approvalRequired = signupMode === 'google' && config.approvalRequired === true;
  return <SignupFrame plan={plan} showOverview={closed} title={closed ? 'Studio registration' : approvalRequired ? 'Request a studio.' : 'Create your studio.'}
    description={closed ? 'From the first enquiry to the final delivery.' : approvalRequired ? 'Verify your Google account, then send your studio details for review.' : 'Keep bookings, payments and delivery in one workspace.'}>
    {!freePlan && (!wantsFree || config?.freePlanAvailable === true) && <div className="xh-choice" aria-label="Selected plan">
      <strong><PlanName planId={plan} /></strong>
      <a href="/studio-os#plans">Compare plans <ArrowRight size={15}/></a>
      <small>{signupPlanSummary(plan)}</small>
    </div>}
    <PublicConfigStatus loading={loading} slow={slow} error={configError} retry={retry} />
    {closed ? <div className="saas-info">
      <h2>Registration is closed.</h2>
      <p>Existing members can sign in. If you’re new, you can explore the sample studio without an account.</p>
      <a className="xh-btn xh-big" href="/studio-os#product-demo">Explore the workspace <ArrowRight size={16} /></a>
    </div> : signupMode !== 'closed' && <>
      {!wantsFree && !freePlan && <div className="saas-trial-note">
        <span><ShieldCheck size={17}/>{Number(config.trialDays) || 14}-day Starter trial</span>
        <small>{approvalRequired && 'Your trial starts when you create your studio after approval. '}Try Starter with 1 user on 1 device. No payment details required.{plan !== 'starter' && ' Your plan choice is saved. No paid plan is activated.'}</small>
      </div>}
      {hasProvider && config.freePlanAvailable === true && <p className="saas-form-help">You can choose Studio X Free with no expiry after verification{approvalRequired && ' and approval'}.</p>}
      {hasProvider && <>
        <SocialAuthButtons config={config} loading={loading} plan={freePlan ? 'free' : plan} purpose="signup" disabled={busy || providerBusy} onStart={beginProvider} onFinish={finishProvider} />
        {signupMode === 'all' && <div className="saas-auth-divider"><span>or continue with email</span></div>}
      </>}
    </>}
    {signupMode === 'all' && <form onSubmit={submit} className="saas-auth-form">
      <fieldset disabled={busy || providerBusy}>
        {config.freePlanAvailable === true && <FreePlanChoice checked={freePlan} onChange={chooseFree} required={wantsFree} />}
        <label className="saas-field"><span>Studio name</span><input name="studioName" value={form.studioName} onChange={change} required minLength={2} maxLength={120} autoComplete="organization" placeholder="Your creative studio" /></label>
        <div className="saas-form-grid">
          <label className="saas-field"><span>First name</span><input name="firstName" value={form.firstName} onChange={change} required maxLength={120} autoComplete="given-name" /></label>
          <label className="saas-field"><span>Last name</span><input name="lastName" value={form.lastName} onChange={change} required maxLength={120} autoComplete="family-name" /></label>
        </div>
        <label className="saas-field"><span>Work email</span><input name="email" type="email" value={form.email} onChange={change} required maxLength={254} autoComplete="email" placeholder="you@yourstudio.com" /></label>
        <PasswordField value={form.password} onChange={event => setForm(previous => ({ ...previous, password: event.target.value }))} description="Use at least 12 characters. You’ll be the studio owner." />
        {error && <p className="saas-error" role="alert">{error}</p>}
        <button className="saas-primary" type="submit" disabled={busy || providerBusy} aria-busy={busy}>{busy ? 'Creating your studio…' : wantsFree || freePlan ? 'Create my Free studio' : 'Create my studio'}<ArrowRight size={16} /></button>
      </fieldset>
    </form>}
  </SignupFrame>;
}
export function AcceptInvitationPage() {
  const { token: inviteToken } = useParams();
  const [invite, setInvite] = useState(null), [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [form, setForm] = useState({ firstName: '', lastName: '', password: '' });
  const submitting = useRef(false);
  useEffect(() => { const controller = new AbortController(); saasRequest('/invitations/' + encodeURIComponent(inviteToken || ''), { publicRequest: true, signal: controller.signal }).then(setInvite).catch(failure => { if (failure.name !== 'AbortError') setError(failureMessage(failure)); }).finally(() => { if (!controller.signal.aborted) setLoading(false); }); return () => controller.abort(); }, [inviteToken]);
  const submit = async event => {
    event.preventDefault(); if (submitting.current || !invite) return;
    submitting.current = true; setBusy(true); setError('');
    try { const result = await saasRequest('/invitations/' + encodeURIComponent(inviteToken || '') + '/accept', { method: 'POST', publicRequest: true, body: { ...form, firstName: form.firstName.trim(), lastName: form.lastName.trim() } }); if (!isWorkspaceSession(result)) throw new Error('Your studio access could not be confirmed. Please sign in.'); setForm(previous => ({ ...previous, password: '' })); await openWorkspaceSession(result); }
    catch (failure) { setError(failureMessage(failure)); } finally { submitting.current = false; setBusy(false); }
  };
  return <SignupFrame title={invite ? 'You’re invited to ' + invite.studioName + '.' : 'Join your studio.'} description="A shared space for the people behind every story.">
    {loading ? <p className="saas-info" role="status">Checking your invitation…</p> : !invite ? <>
      {error && <p className="saas-error" role="alert">{error}</p>}
      <div className="saas-info"><h2>This invitation could not be opened.</h2><p>Ask the studio owner for a new link if this invitation has expired or been revoked.</p><Link to="/auth">Back to sign in <ArrowRight size={13} /></Link></div>
    </> : <>
      <div className="saas-invite-summary"><span>{invite.email}</span><small>{roleLabel(invite.role)} · Invitation expires {safeDate(invite.expiresAt)}</small></div>
      <form className="saas-auth-form" onSubmit={submit}><fieldset disabled={busy}>
        <div className="saas-form-grid">
          <label className="saas-field"><span>First name</span><input name="firstName" value={form.firstName} onChange={event => setForm(previous => ({ ...previous, firstName: event.target.value }))} required maxLength={120} autoComplete="given-name" /></label>
          <label className="saas-field"><span>Last name</span><input name="lastName" value={form.lastName} onChange={event => setForm(previous => ({ ...previous, lastName: event.target.value }))} required maxLength={120} autoComplete="family-name" /></label>
        </div>
        <PasswordField value={form.password} onChange={event => setForm(previous => ({ ...previous, password: event.target.value }))} minLength={8} label="Your Studio OS password" autoComplete="current-password" description="Already have a Studio OS account? Enter its current password. If you’re new, choose a password of at least 12 characters for the invited email address." />
        {error && <p className="saas-error" role="alert">{error}</p>}
        <button className="saas-primary" type="submit" disabled={busy} aria-busy={busy}>{busy ? 'Joining your studio…' : 'Accept invitation'}<ArrowRight size={16} /></button>
      </fieldset></form>
    </>}
  </SignupFrame>;
}
