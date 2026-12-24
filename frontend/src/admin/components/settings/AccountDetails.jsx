import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { LogOut, Save, Trash2 } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { isWorkspaceSession, roleLabel, saasRequest, safeDate, workspaceId } from '../../../saas/api';
import { IS_COMMERCIAL_DEPLOYMENT, SAAS_RELEASE_ENABLED } from '../../../saas/release';
import { sessionIdentity } from '../../../utils/authSession';
import StudioButton from '../common/StudioButton';
import { OperationsError, OperationsLoading, OperationsModal } from '../operations/OperationsUI';
import './accountDetails.css';

const providers = { google: 'Google', apple: 'Apple', password: 'Email and password' };
const hasText = value => typeof value === 'string' && Boolean(value.trim());

function matchesSession({ identity, accountId }) {
  try {
    const token = localStorage.getItem('token');
    const user = JSON.parse(localStorage.getItem('user'));
    return user?.accountId === accountId && isWorkspaceSession({ token, user }) && sessionIdentity({ token, user }) === identity;
  } catch { return false; }
}

function validAccount(value, { accountId, studioId }) {
  const deletion = value?.deletion;
  return value?.accountId === accountId && hasText(value.email) && hasText(value.provider) && Object.hasOwn(providers, value.provider) &&
    typeof value.firstName === 'string' && typeof value.lastName === 'string' &&
    Array.isArray(value.studios) && value.studios.every(studio => hasText(studio?.id) && hasText(studio.name) &&
      ['owner', 'admin', 'staff'].includes(studio.role)) &&
    hasText(deletion?.review) && Array.isArray(deletion.blockers) && deletion.blockers.every(hasText) &&
    typeof deletion.recentSignIn === 'boolean' &&
    (deletion.blockers.length > 0 || value.studios.some(studio => studio.id === studioId));
}

// The deletion dialog reads its own current review. Opening it, or checking
// again after a failed request, can only fetch account details.
function useAccountRecord(session) {
  const [account, setAccount] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const pending = useRef(null);
  const request = useCallback(async (method = 'GET', body) => {
    if (pending.current) return null;
    if (!matchesSession(session)) throw new Error();
    const controller = new AbortController();
    pending.current = controller;
    const deleting = method === 'POST';
    const timer = window.setTimeout(() => controller.abort(), deleting ? 60000 : 20000);
    try {
      const result = await saasRequest(deleting ? '/account/delete' : '/account', {
        method, body, expectedToken: session.token, signal: controller.signal,
      });
      if (pending.current !== controller) return null;
      if (controller.signal.aborted || !result || !matchesSession(session)) throw new Error();
      if (!deleting && !validAccount(result, session)) throw new Error();
      return result;
    } catch (failure) {
      if (pending.current !== controller) return null;
      throw failure;
    } finally {
      window.clearTimeout(timer);
      if (pending.current === controller) pending.current = null;
    }
  }, [session]);

  useEffect(() => {
    request().then(value => { if (value) setAccount(value); }).catch(() => {
      setLoadError('Could not verify your account details. Check your connection or sign in again.');
    });
    return () => { pending.current?.abort(); pending.current = null; };
  }, [request, attempt]);

  const refresh = () => {
    if (pending.current) return;
    setAccount(null);
    setLoadError('');
    setAttempt(previous => previous + 1);
  };
  return { account, setAccount, loadError, refresh, request };
}

function DeleteAccountDialog({ session, onClose, returnFocusRef }) {
  const { completeAccountDeletion, logout } = useAuth();
  const { account, loadError, refresh, request } = useAccountRecord(session);
  const formId = useId();
  const [confirmation, setConfirmation] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  const [expired, setExpired] = useState(false);
  const isPassword = account?.provider === 'password';
  const blocked = Boolean(account?.deletion.blockers.length);
  const reauthenticate = account && !isPassword && (expired || !account.deletion.recentSignIn);
  const eligible = account && !blocked && !reauthenticate && !issue;
  const canDelete = eligible && !busy && confirmation === 'DELETE' && (!isPassword || password.length > 0);
  const owned = account?.studios.filter(studio => studio.role === 'owner') || [];
  const shared = account?.studios.filter(studio => studio.role !== 'owner') || [];
  const checkAgain = () => {
    setIssue('');
    setPassword('');
    setConfirmation('');
    refresh();
  };
  const submit = async event => {
    event.preventDefault();
    if (!canDelete) return;
    setBusy(true);
    try {
      const result = await request('POST', {
        review: account.deletion.review, confirmation, ...(isPassword ? { password } : {}),
      });
      if (!result) return;
      if (result.deleted !== true || result.accountId !== session.accountId || !Array.isArray(result.scopes) ||
          !result.scopes.some(scope => scope?.workspaceId === session.studioId && scope.userId === session.userId)) {
        throw new Error();
      }
      if (!await completeAccountDeletion(session.token, result)) throw new Error();
    } catch (failure) {
      setPassword('');
      setConfirmation('');
      setBusy(false);
      if (failure.status === 401 && !isPassword) setExpired(true);
      else if (failure.status === 401) setIssue('Your password could not be verified. Check your account and enter your current password again.');
      else if (failure.status === 409) setIssue('Your account or studio access has changed. Check your account again before continuing.');
      else if (failure.status === 400) setIssue('Check your account and enter the confirmation details again.');
      else if (failure.status === 429) setIssue('Too many attempts. Wait a few minutes before checking your account again.');
      else setIssue('We couldn’t confirm whether your account was deleted. Check your account or sign in again before continuing.');
    }
  };
  const footer = <>
    <StudioButton type="button" disabled={busy} onClick={onClose}>Cancel</StudioButton>
    {loadError || issue || blocked
      ? <StudioButton type="button" onClick={checkAgain}>Check account</StudioButton>
      : reauthenticate
        ? <StudioButton type="button" icon={LogOut} onClick={() => matchesSession(session) && logout()}>Sign out</StudioButton>
        : account && <StudioButton type="submit" form={formId} variant="destructive" disabled={!canDelete}
          loading={busy} loadingLabel="Deleting account">Delete permanently</StudioButton>}
  </>;
  return <OperationsModal title="Delete account permanently?" onClose={onClose} busy={busy} returnFocusRef={returnFocusRef}
    className="account-delete-modal" footer={footer}>
    {!account ? loadError ? <OperationsError>{loadError}</OperationsError> : <OperationsLoading label="Checking account and studio access…" /> :
      <form id={formId} className="account-delete-review" onSubmit={submit}>
        <p>Deleting your Studio X OS account for <strong dir="auto">{account.email}</strong> signs you out on every device, cancels pending invitations to this email and clears your drafts on this device. You can’t undo this.</p>
        {owned.length > 0 && <div>
          <h3>Studios you own</h3>
          <ul>{owned.map(studio => <li key={studio.id} dir="auto">{studio.name}</li>)}</ul>
          <p>These studios will close permanently. Only empty studios with no other members can close.</p>
        </div>}
        {shared.length > 0 && <div>
          <h3>Studios you’ll leave</h3>
          <ul>{shared.map(studio => <li key={studio.id} dir="auto">{studio.name}</li>)}</ul>
          <p>These studios keep their shared records. You lose access to them.</p>
        </div>}
        {blocked ? <div className="account-delete-blocked" role="status">
          <h3>Before you can delete your account</h3>
          <ul>{account.deletion.blockers.map((reason, index) => <li key={index}>{reason}</li>)}</ul>
        </div> : reauthenticate ? <div className="account-delete-blocked" role="status">
          <h3>Confirm your identity</h3>
          <p>Sign out, then sign back in with the same {providers[account.provider]} account. Return to Account details and confirm deletion within five minutes of signing in.</p>
          <p>Save any local drafts before signing out.</p>
        </div> : issue ? <OperationsError>{issue}</OperationsError> : <>
          {isPassword && <input type="hidden" autoComplete="username" value={account.email} />}
          {isPassword && <label className="studio-field">Current password
            <input className="studio-input" type="password" autoComplete="current-password" required
              disabled={busy} value={password} onChange={event => setPassword(event.target.value)} />
          </label>}
          <label className="studio-field"><span>Type <strong>DELETE</strong> to confirm</span>
            <input className="studio-input" autoComplete="off" autoCorrect="off" autoCapitalize="characters" spellCheck={false}
              required disabled={busy} value={confirmation} onChange={event => setConfirmation(event.target.value)} />
          </label>
        </>}
      </form>}
  </OperationsModal>;
}

function AccountPanel({ identity, user, token, disabled }) {
  // The panel remounts on a session change. A saved name can update the
  // signed-in user without changing the account or restarting the request.
  const [session] = useState(() => ({
    identity, accountId: user.accountId, studioId: workspaceId(user.workspace), userId: user._id || user.id, token,
  }));
  const { updateUser } = useAuth();
  const { account, setAccount, loadError, refresh, request } = useAccountRecord(session);
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saved, setSaved] = useState(false);
  const [review, setReview] = useState(false);
  const trigger = useRef(null);
  const id = useId();
  if (loadError) return <OperationsError onRetry={refresh}>{loadError}</OperationsError>;
  if (!account) return <OperationsLoading label="Loading account details…" />;

  const firstName = draft?.firstName ?? account.firstName;
  const lastName = draft?.lastName ?? account.lastName;
  const dirty = firstName.trim() !== account.firstName || lastName.trim() !== account.lastName;
  const change = event => {
    setDraft({ ...draft, [event.target.name]: event.target.value });
    setSaveError('');
    setSaved(false);
  };
  const save = async event => {
    event.preventDefault();
    if (!dirty || !firstName.trim() || disabled || saving || review) return;
    setSaving(true);
    setSaveError('');
    try {
      const result = await request('PATCH', { firstName: firstName.trim(), lastName: lastName.trim() });
      if (!result) return;
      updateUser({ firstName: result.firstName, lastName: result.lastName }, session.token);
      setAccount(result);
      setDraft(null);
      setSaved(true);
      setSaving(false);
    } catch (failure) {
      setSaving(false);
      setSaveError(failure.status === 400 ? 'Enter a first name and use up to 120 characters per name.'
        : 'Could not confirm your changes. Reopen Account details to check your saved name.');
    }
  };
  return <div className="account-details">
    <form className="account-details-panel" onSubmit={save} aria-labelledby={id + '-name'}>
      <div>
        <h2 id={id + '-name'}>Your name</h2>
        <p>Changes apply to your account and your profile in <bdi>{user.workspace.name || 'this studio'}</bdi>.</p>
      </div>
      <div className="account-name-fields">
        <label className="studio-field">First name
          <input className="studio-input" name="firstName" autoComplete="given-name" dir="auto" maxLength={120}
            required disabled={disabled || saving} value={firstName} onChange={change} />
        </label>
        <label className="studio-field">Last name (optional)
          <input className="studio-input" name="lastName" autoComplete="family-name" dir="auto" maxLength={120}
            disabled={disabled || saving} value={lastName} onChange={change} />
        </label>
      </div>
      {saveError && <OperationsError>{saveError}</OperationsError>}
      <div className="account-name-actions">
        <span role="status">{saved ? 'Name saved' : !firstName.trim() ? 'Enter a first name.' : ''}</span>
        <StudioButton type="submit" variant="primary" icon={Save} loading={saving} loadingLabel="Saving name"
          disabled={disabled || !dirty || !firstName.trim()}>Save name</StudioButton>
      </div>
    </form>
    <section className="account-details-panel" aria-labelledby={id + '-access'}>
      <h2 id={id + '-access'}>Sign-in and studio access</h2>
      <dl className="account-access">
        <div><dt>Email address</dt><dd dir="auto">{account.email}</dd></div>
        <div><dt>Sign-in method</dt><dd>{providers[account.provider]}</dd></div>
        <div><dt>Member since</dt><dd>{safeDate(account.createdAt)}</dd></div>
      </dl>
      {IS_COMMERCIAL_DEPLOYMENT ? <table className="account-studios-table" aria-label="Your studios">
        <thead>
          <tr><th scope="col">Studio</th><th scope="col">Role</th></tr>
        </thead>
        <tbody>
          {account.studios.map(studio => <tr key={studio.id}>
            <th scope="row"><bdi>{studio.name}</bdi></th>
            <td>{roleLabel(studio.role)}</td>
          </tr>)}
        </tbody>
      </table> : <ul className="account-studios" aria-label="Your studios">
        {account.studios.map(studio => <li key={studio.id}>
          <strong dir="auto">{studio.name}</strong><span>{roleLabel(studio.role)}</span>
        </li>)}
      </ul>}
    </section>
    <section className="account-details-panel account-delete" aria-labelledby={id + '-delete'}>
      <div><h2 id={id + '-delete'}>Delete account permanently</h2>
        <p>Review which studios will close and where you’ll lose access.</p></div>
      <StudioButton ref={trigger} type="button" variant="destructive" icon={Trash2} disabled={disabled || saving}
        aria-haspopup="dialog" onClick={() => setReview(true)}>Delete account</StudioButton>
    </section>
    {review && <DeleteAccountDialog session={session} returnFocusRef={trigger} onClose={() => setReview(false)} />}
  </div>;
}

export default function AccountDetails({ disabled = false }) {
  const { user, token } = useAuth();
  if (!SAAS_RELEASE_ENABLED || !isWorkspaceSession({ user, token }) || user.isPreview ||
      !hasText(user.accountId) || !hasText(user._id || user.id)) return null;
  const identity = sessionIdentity({ user, token });
  return <AccountPanel key={identity + ':' + user.accountId} identity={identity} user={user} token={token} disabled={disabled} />;
}
