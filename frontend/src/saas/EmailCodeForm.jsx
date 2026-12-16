import { useEffect, useId, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { PasswordField } from './AuthFrame';
import { isWorkspaceSession, openWorkspaceSession, saasRequest } from './api';

const resendSeconds = 120;

export function AuthMethodSwitch({ purpose, useCode, onChange, disabled }) {
  const recovery = purpose === 'recovery';
  const options = recovery ? [true, false] : [false, true];
  return <div className="xh-auth-method" role="group" aria-label={recovery ? 'Recovery method' : 'Sign-in method'}>
    {options.map(code => <button key={String(code)} type="button" aria-pressed={useCode === code} disabled={disabled}
      onClick={() => onChange(code)}>{code ? 'Email code' : recovery ? 'Reset link' : 'Password'}</button>)}
  </div>;
}

function message(status, requesting, recovery) {
  if (status === 429) return 'Too many attempts. Wait a few minutes and try again.';
  if (status === 410) return 'This code is invalid or expired. Check the latest email or request another code.';
  if (status === 400) {
    if (requesting) return 'Enter a valid email address.';
    return recovery ? 'Check your code and password requirements.' : 'Enter the six digits from your email.';
  }
  if (status === 403 && !requesting && !recovery) return 'No studio is available. Ask your studio owner for an invitation.';
  if (status === 503) return 'Email codes are temporarily unavailable. Try again later or choose another method.';
  if (!requesting && recovery) return 'We couldn’t confirm the change. Try signing in with the new password or request another code.';
  return 'We couldn’t confirm your request. Check your connection and try again.';
}

export function EmailCodeForm({ purpose, email, onEmailChange, disabled, onStart, onFinish, onRecovered }) {
  const recovery = purpose === 'recovery';
  const description = useId();
  const [delivery, setDelivery] = useState(null);
  const [remaining, setRemaining] = useState(0);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const pending = useRef(null);
  const codeInput = useRef(null);
  const emailInput = useRef(null);
  const focusAfterChange = useRef(false);

  useEffect(() => () => {
    pending.current?.abort();
    pending.current = null;
  }, []);
  useEffect(() => {
    if (!delivery) return;
    // Recalculate after a backgrounded tab returns from the email app.
    const interval = window.setInterval(() => {
      const seconds = Math.max(0, Math.ceil((delivery.resendAt - Date.now()) / 1000));
      setRemaining(seconds);
      if (!seconds) window.clearInterval(interval);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [delivery]);
  useEffect(() => {
    if (!busy && !disabled && focusAfterChange.current) {
      focusAfterChange.current = false;
      (delivery ? codeInput : emailInput).current?.focus();
    }
  }, [busy, disabled, delivery]);

  function changeEmail() {
    if (disabled || pending.current) return;
    focusAfterChange.current = true;
    setDelivery(null);
    setCode(''); setPassword(''); setConfirmation(''); setError('');
  }

  async function send(requesting) {
    if (pending.current || disabled || (requesting && delivery && delivery.resendAt > Date.now())) return;
    if (onStart && !onStart()) return;
    const controller = new AbortController();
    pending.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 20000);
    const address = delivery?.email || email.trim();
    setBusy(requesting ? 'send' : 'verify'); setError('');
    try {
      const result = await saasRequest(requesting ? '/email-code/request' : recovery ? '/email-code/reset' : '/email-code/login', {
        method: 'POST', publicRequest: true, signal: controller.signal,
        body: requesting ? { email: address, purpose } : { email: address, code, ...(recovery && { password }) },
      });
      if (pending.current !== controller || controller.signal.aborted) throw new Error();
      if (requesting) {
        if (result?.accepted !== true) throw new Error();
        setCode('');
        setDelivery({ email: address, resendAt: Date.now() + resendSeconds * 1000 });
        setRemaining(resendSeconds);
        focusAfterChange.current = true;
      } else if (recovery) {
        if (result?.changed !== true) throw new Error();
        setCode(''); setPassword(''); setConfirmation('');
        onRecovered();
      } else {
        if (!isWorkspaceSession(result)) throw new Error();
        setCode('');
        await openWorkspaceSession(result, { signIn: true });
      }
    } catch (failure) {
      if (pending.current !== controller) return;
      if (failure.status === 410) { setCode(''); focusAfterChange.current = true; }
      setError(message(failure.status, requesting, recovery));
    } finally {
      window.clearTimeout(timeout);
      if (pending.current === controller) {
        pending.current = null;
        setBusy('');
        onFinish?.();
      }
    }
  }
  function submit(event) {
    event.preventDefault();
    if (disabled || pending.current) return;
    if (!delivery) {
      if (email.trim()) return send(true);
      setError('Enter a valid email address.');
      return;
    }
    if (!/^[0-9]{6}$/.test(code)) {
      setError('Enter the six digits from your email.');
      codeInput.current?.focus();
      return;
    }
    if (recovery && (password.length < 12 || new TextEncoder().encode(password).length > 72)) {
      setError('Use at least 12 characters and no more than 72 bytes.');
      return;
    }
    if (recovery && password !== confirmation) {
      setError('The passwords don’t match. Enter the same password twice.');
      event.currentTarget?.elements.namedItem('confirmation')?.focus();
      return;
    }
    return send(false);
  }

  const action = delivery ? (recovery ? 'Change password' : 'Sign in') : 'Send code';
  return <form className="saas-auth-form" onSubmit={submit} method="post">
    <fieldset disabled={disabled || Boolean(busy)}>
      {!delivery ? <div className="saas-field">
        <label htmlFor={description + '-address'}>Email address</label>
        <input id={description + '-address'} ref={emailInput} type="email" autoComplete="username" required maxLength={254}
          aria-describedby={recovery ? undefined : description} value={email} placeholder="you@yourstudio.com"
          onChange={event => { setError(''); onEmailChange(event.target.value); }} />
        {!recovery && <small id={description}>Email codes are available for accounts with a Studio X OS password.</small>}
      </div> : <>
        <p className="saas-form-help" role="status" id={description}>
          If <strong dir="auto">{delivery.email}</strong> belongs to a password account, you’ll receive a {recovery ? 'recovery' : 'sign-in'} code. It expires in 10 minutes.
        </p>
        <div>
          <label className="saas-field">
            <span>6-digit code</span>
            <input ref={codeInput} type="text" inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code"
              required aria-describedby={description} value={code} dir="ltr" placeholder="000000" title="Enter six digits"
              onChange={event => { setError(''); setCode(event.target.value.replace(/\s/g, '')); }} />
          </label>
          <div className="xh-code-actions">
            <button type="button" onClick={changeEmail}>Change email</button>
            <button type="button" disabled={remaining > 0 || Boolean(busy)} onClick={() => send(true)}>
              {busy === 'send' ? 'Sending…' : remaining ? 'Resend in ' + Math.floor(remaining / 60) + ':' + String(remaining % 60).padStart(2, '0') : 'Resend code'}
            </button>
          </div>
        </div>
        {recovery && <>
          <PasswordField label="New password" value={password} onChange={event => setPassword(event.target.value)}
            description="Use at least 12 characters and no more than 72 bytes." />
          <PasswordField name="confirmation" label="Confirm new password" value={confirmation} onChange={event => setConfirmation(event.target.value)} />
        </>}
      </>}
      {error && <p className="saas-error" role="alert">{error}</p>}
      <button className="saas-primary" type="submit" disabled={disabled || Boolean(busy)} aria-busy={Boolean(busy)}>
        {busy === 'verify' ? 'Verifying…' : busy && !delivery ? 'Sending…' : action}<ArrowRight size={16} aria-hidden="true" />
      </button>
    </fieldset>
  </form>;
}
