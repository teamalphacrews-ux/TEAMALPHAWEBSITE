import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { SignupFrame, PasswordField } from './AuthFrame';
import { AuthMethodSwitch, EmailCodeForm } from './EmailCodeForm';
import { saasRequest } from './api';
import { usePublicConfig } from './usePublicConfig';
import PublicConfigStatus from './PublicConfigStatus';
import { PRODUCT_HELP_LINKS } from './productLinks';

const requestPath = '/studio-os/forgot-password';
const resetPath = '/studio-os/reset-password';
const loginPath = '/studio-os/login';

export default function PasswordRecoveryPage({ reset = false }) {
  const availability = usePublicConfig();
  const navigate = useNavigate();
  // A fragment stays out of server logs. Keep the token only for this open form.
  const [token, setToken] = useState(() => reset ? /^#token=([a-f0-9]{64})$/.exec(window.location.hash)?.[1] : '');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const [useCode, setUseCode] = useState(true);
  const pending = useRef(null);
  const ready = !availability.loading && !availability.error && availability.config?.authEnabled === true;
  const linkAvailable = ready && availability.config.passwordRecoveryEnabled === true;
  const codeAvailable = ready && !reset && availability.config.emailCodeEnabled === true;
  const byCode = codeAvailable && (useCode || !linkAvailable);
  const changed = done === 'changed';
  useEffect(() => {
    if (reset && (window.location.hash || window.location.search)) navigate(resetPath, { replace: true });
  }, [reset, navigate]);
  useEffect(() => () => { pending.current?.abort(); }, []);

  async function submit(event) {
    event.preventDefault();
    if (!linkAvailable || byCode || done || pending.current || (reset && !token)) return;
    if (reset && new TextEncoder().encode(password).length > 72) {
      setError('Use a password up to 72 bytes. Some characters count as more than one byte.');
      return;
    }
    if (reset && password !== confirm) {
      setError('The passwords don’t match. Enter the same password twice.');
      event.currentTarget.elements.namedItem('confirmation')?.focus();
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true); setError('');
    const timer = window.setTimeout(() => controller.abort(), 20000);
    try {
      const result = await saasRequest(reset ? '/password/reset' : '/password/forgot', {
        method: 'POST', publicRequest: true, signal: controller.signal,
        body: reset ? { token, password } : { email: email.trim() },
      });
      if ((reset ? result.changed : result.accepted) !== true) throw new Error();
      setDone(reset ? 'changed' : 'sent'); setPassword(''); setConfirm(''); setToken(''); setEmail('');
    } catch (failure) {
      if (reset && failure.status === 410) { setToken(''); setPassword(''); setConfirm(''); }
      else if (failure.status === 429) setError('Too many requests. Please wait a few minutes before trying again.');
      else if (failure.status === 400) setError(reset ? 'Use at least 12 characters and no more than 72 bytes.' : 'Enter a valid email address.');
      else setError(reset ? 'We couldn’t confirm the change. Try signing in with the new password or request another link.' :
        'We couldn’t confirm the request. Check your connection and try again.');
    } finally {
      window.clearTimeout(timer); pending.current = null; setBusy(false);
    }
  }

  const title = reset ? 'Choose a new password' : 'Forgot your password?';
  const description = reset ? 'Your password applies to all your Studio X OS workspaces.' :
    'Reset your password by email for all your studios.';
  return <SignupFrame title={done ? (changed ? 'Password changed' : 'Check your email') : title} description={done ? undefined : description}>
    {done ? <div className="saas-info" role="status">
      {changed ? <><p>You’ve been signed out of all your studios. Sign in again with your new password.</p>
        <a className="xh-btn" href={loginPath}>Sign in<ArrowRight size={16} aria-hidden="true" /></a></> :
        <><p>If this address belongs to a password account, you’ll receive a link that works once and expires in 15 minutes.</p>
          <p>Check your spam folder. Wait two minutes before requesting another link.</p>
          <button type="button" className="saas-primary" onClick={() => setDone('')}>Try another address</button></>}
    </div> : reset && !token ? <div className="saas-info">
      <p role="alert">This link is invalid or has expired. Open the latest email or request a new link.</p>
      <Link to={requestPath}>Request a new link</Link>
    </div> : <>
      <PublicConfigStatus {...availability} signIn />
      {availability.config && !linkAvailable && !codeAvailable && <div className="saas-info" role="status">
        <p>Password recovery is unavailable here. Contact support if you need help signing in.</p>
        <a href={PRODUCT_HELP_LINKS.support}>Contact support</a>
      </div>}
      {codeAvailable && linkAvailable && <AuthMethodSwitch purpose="recovery" useCode={byCode} disabled={busy}
        onChange={next => { if (!busy && !pending.current) { setError(''); setUseCode(next); } }} />}
      {byCode ? <EmailCodeForm purpose="recovery" email={email} onEmailChange={setEmail} disabled={busy}
        onStart={() => { if (pending.current || busy) return false; setBusy(true); return true; }}
        onFinish={() => setBusy(false)} onRecovered={() => { setDone('changed'); setEmail(''); }} /> :
      linkAvailable && <form className="saas-auth-form" onSubmit={submit} method="post">
        <fieldset disabled={busy}>
          {reset ? <>
            <PasswordField label="New password" value={password} onChange={event => setPassword(event.target.value)}
              description="Use at least 12 characters and no more than 72 bytes." />
            <PasswordField name="confirmation" label="Confirm new password" value={confirm} onChange={event => setConfirm(event.target.value)} />
          </> : <label className="saas-field"><span>Email address</span>
            <input type="email" autoComplete="username" required maxLength={254} placeholder="you@yourstudio.com"
              value={email} onChange={event => setEmail(event.target.value)} />
          </label>}
          {error && <p role="alert" className="saas-error">{error}</p>}
          <button className="saas-primary" type="submit" aria-busy={busy} disabled={busy}>
            {busy ? 'Please wait…' : reset ? 'Change password' : 'Send reset link'}<ArrowRight size={16} aria-hidden="true" />
          </button>
          {reset && error && <Link to={requestPath}>Request a new link</Link>}
        </fieldset>
      </form>}
    </>}
    {!reset && !changed && <p className="saas-social-status">Sign in through another provider? Use the same option on the sign-in page.</p>}
    {!changed && <Link className="saas-restart-auth" to={loginPath}>Back to sign in</Link>}
  </SignupFrame>;
}
