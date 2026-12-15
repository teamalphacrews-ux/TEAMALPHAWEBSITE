import { useEffect, useId, useRef, useState } from 'react';
import { Download, RefreshCw, Trash2 } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { saasRequest, workspaceId } from '../../../saas/api';
import API from '../../../utils/apiConfig';
import {
  assertStudioResetSession, canConfirmStudioReset, canDownloadStudioBackup, canResetStudioData,
  readStudioResetStatus, resetRevisionCompleted, STUDIO_RESET_CONFIRMATION, studioResetIssue, verifyStudioResetResult,
} from '../../../utils/studioDataReset';
import { captureWorkspaceContext, saveNativeWorkspaceFile } from '../../../native/nativeCapabilities';
import StudioButton from '../common/StudioButton';
import { OperationsError, OperationsLoading, OperationsModal } from '../operations/OperationsUI';
import './studioStartFresh.css';

const resetPath = '/workspace/reset';
const deleted = [
  'Clients, contacts, enquiries, bookings, projects and contracts',
  'Quotes, invoices, payments, expenses and financial records',
  'Calendar events, crew schedules and production tasks',
  'Messages, activity, recovery history and queued deliveries',
  'Branding, document templates and everyone’s personal preferences',
  'Galleries, client links and uploads managed for this studio',
];
const kept = [
  'Owner and staff accounts, permissions, memberships and invitations',
  'Active sign-in sessions, studio identity and current plan',
  'Original files in external services and transactions in your bank or payment provider',
];

function resetRequest(options, controller, timeout) {
  const timer = window.setTimeout(() => controller.abort(), timeout);
  return saasRequest(resetPath, { ...options, signal: controller.signal }).finally(() => window.clearTimeout(timer));
}

export function StudioResetReview({ token, studioId, studioName, onClose, onComplete }) {
  const formId = useId();
  const [attempt, setAttempt] = useState(0);
  const [review, setReview] = useState(null);
  const [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [operation, setOperation] = useState('');
  const [downloaded, setDownloaded] = useState(false);
  const [needsCheck, setNeedsCheck] = useState(false);
  const pending = useRef(null), attemptedReset = useRef(null), notice = useRef(null);
  const context = { token, studioId };

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    resetRequest({ expectedToken: token }, controller, 60000).then(value => {
      if (!active) return;
      assertStudioResetSession({ token, studioId }, localStorage);
      const status = readStudioResetStatus(value, studioId);
      if (status.eligible && attemptedReset.current && resetRevisionCompleted(status, attemptedReset.current)) {
        onComplete({ ...status, success: true, setupRequired: false });
        return;
      }
      setReview({ status });
      setNeedsCheck(false);
    }).catch(failure => {
      if (!active) return;
      const message = controller.signal.aborted ? 'The studio took too long to respond. Check reset status again.'
        : failure.code === 'WORKSPACE_UNCERTAIN_READERS' ? studioResetIssue(failure, attemptedReset.current?.phase)
          : failure.message || 'Reset status is unavailable. Check your connection and try again.';
      setReview({ error: message });
    });
    return () => { active = false; controller.abort(); };
  }, [attempt, studioId, token, onComplete]);

  useEffect(() => () => { pending.current?.abort(); pending.current = null; }, []);

  const status = review?.status;
  const busy = Boolean(operation);
  const canSubmit = canConfirmStudioReset({ status, confirmation, busy }) && !needsCheck;
  const interrupted = status?.phase === 'cleanup';
  const blocked = status?.eligible === false;
  const showCheck = blocked || Boolean(review?.error) || needsCheck;
  const showBackup = canDownloadStudioBackup(status) && !needsCheck;
  const problem = review?.error || (blocked ? studioResetIssue(status, status.phase) : '');
  // On phones the submit button remains fixed while the contents scroll.
  // Reveal the outcome even if the owner was at the bottom of the form.
  useEffect(() => {
    if (problem || needsCheck || operation === 'reset' || interrupted) {
      notice.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [problem, needsCheck, operation, interrupted, error]);

  const checkAgain = () => {
    if (pending.current) return;
    setReview(null); setError(''); setConfirmation(''); setNeedsCheck(false);
    setAttempt(previous => previous + 1);
  };

  const download = async () => {
    if (pending.current || !showBackup) return;
    const controller = new AbortController();
    pending.current = controller;
    setOperation('download'); setError('');
    const timer = window.setTimeout(() => controller.abort(), 60000);
    try {
      assertStudioResetSession(context, localStorage);
      const nativeContext = captureWorkspaceContext();
      const response = await fetch(API + '/api/saas' + resetPath + '/backup', { signal: controller.signal, headers: { Authorization: 'Bearer ' + token } });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.msg || result.error || 'The data copy could not be prepared. Try again, or continue without a download.');
      }
      if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('The server did not return a valid data file. Try the download again.');
      const blob = await response.blob();
      if (pending.current !== controller || controller.signal.aborted) return;
      assertStudioResetSession(context, localStorage);
      const filename = 'studio-x-os-data-' + studioId + '-' + new Date().toISOString().slice(0, 10) + '.json';
      if (!await saveNativeWorkspaceFile(blob, filename, nativeContext)) {
        assertStudioResetSession(context, localStorage);
        const url = URL.createObjectURL(blob), anchor = document.createElement('a');
        anchor.href = url; anchor.download = filename; document.body.appendChild(anchor); anchor.click(); anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      if (pending.current === controller) setDownloaded(true);
    } catch (failure) {
      if (pending.current === controller) setError(controller.signal.aborted ? 'The download took too long. Try the backup again.' : failure.message);
    } finally {
      window.clearTimeout(timer);
      if (pending.current === controller) { pending.current = null; setOperation(''); }
    }
  };

  const submit = async event => {
    event.preventDefault();
    if (!canSubmit || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    attemptedReset.current = status;
    setOperation('reset'); setError('');
    try {
      assertStudioResetSession(context, localStorage);
      const result = await resetRequest({ method: 'POST', expectedToken: token,
        body: { revision: status.revision, confirmation: STUDIO_RESET_CONFIRMATION } }, controller, 60000);
      if (pending.current !== controller || controller.signal.aborted) return;
      assertStudioResetSession(context, localStorage);
      verifyStudioResetResult(result, status);
      onComplete(result);
    } catch (failure) {
      if (pending.current !== controller) return;
      setConfirmation('');
      if (failure.code === 'WORKSPACE_RESET_CONTEXT_CHANGED') {
        setReview({ error: failure.message });
      } else {
        setNeedsCheck(true);
        setError(studioResetIssue(failure, status.phase));
      }
    } finally {
      if (pending.current === controller) { pending.current = null; setOperation(''); }
    }
  };

  const name = status?.workspaceName || studioName || 'this studio';
  const backup = showBackup && <section className="studio-reset-download" aria-labelledby={formId + '-download'}>
    <div><h3 id={formId + '-download'}>Download a data copy <span>(optional)</span></h3><p>A JSON copy of business records. Passwords, keys and uploaded file bytes are excluded. Keep originals separately.</p></div>
    <StudioButton type="button" icon={Download} disabled={busy} loading={operation === 'download'} loadingLabel="Preparing backup" onClick={download}>{downloaded ? 'Download again' : 'Download backup'}</StudioButton>
    {downloaded && <p role="status">The file download or device save started. Check that your copy is saved before continuing.</p>}
    {error && <OperationsError>{error}</OperationsError>}
  </section>;
  return <OperationsModal title="Reset studio data" description={`Permanently clear the business data in ${name}. Your sign-in and studio plan stay active.`}
    className="studio-data-reset-modal" onClose={onClose} busy={busy} footer={<>
      <StudioButton type="button" disabled={busy} onClick={onClose}>Cancel</StudioButton>
      {showCheck
        ? <StudioButton type="button" disabled={busy} onClick={checkAgain}>Check reset status</StudioButton>
        : <StudioButton type="submit" form={formId} variant="destructive" disabled={!canSubmit} loading={operation === 'reset'} loadingLabel="Resetting studio data">{interrupted ? 'Finish reset' : 'Reset studio data'}</StudioButton>}
    </>}>
    <form id={formId} className="studio-start-fresh-form" onSubmit={submit}>
      {(!review || problem || needsCheck || interrupted || operation === 'reset') &&
        <div ref={notice} className="studio-reset-status">
          {!review && <OperationsLoading label="Checking owner access and reset status…" />}
          {problem && <OperationsError>{problem}</OperationsError>}
          {status?.code === 'WORKSPACE_UNCERTAIN_READERS' && <p className="studio-reset-reference">
            Support reference <code>{status.workspaceId}/{status.revision}</code>
          </p>}
          {needsCheck && <OperationsError>{error}</OperationsError>}
          {operation === 'reset' && <OperationsLoading label="Resetting studio data and checking managed uploads. Keep this page open…" />}
          {interrupted && !blocked && !needsCheck && !busy && <div className="studio-reset-progress" role="status"><RefreshCw size={18} aria-hidden="true" /><p><strong>A previous reset needs to finish.</strong> Review the details below, type RESET, then finish cleanup. Your accounts and plan are kept.</p></div>}
        </div>}
      {blocked && backup}
      <div className="studio-reset-impact">
        <section aria-labelledby={formId + '-deleted'}><h3 id={formId + '-deleted'}>What will be deleted</h3><ul>{deleted.map(item => <li key={item}>{item}</li>)}</ul></section>
        <section aria-labelledby={formId + '-kept'}><h3 id={formId + '-kept'}>What stays</h3><ul>{kept.map(item => <li key={item}>{item}</li>)}</ul></section>
      </div>
      <p className="studio-reset-file-note">Studio integrations are disconnected. Older shared hosted uploads may remain if their studio ownership cannot be verified. Review those files in their original service.</p>
      {status?.eligible && <>
        {backup}
        <label className="studio-field">Type <strong>{STUDIO_RESET_CONFIRMATION}</strong> to confirm
          <input className="studio-input" autoComplete="off" autoCorrect="off" autoCapitalize="characters" spellCheck={false} required disabled={busy || needsCheck}
            value={confirmation} onChange={event => setConfirmation(event.target.value)} />
        </label>
        <p className="studio-reset-confirmation-note">This cannot be undone from the recovery bin. Resetting does not cancel your subscription.</p>
      </>}
    </form>
  </OperationsModal>;
}

export default function StudioStartFresh({ disabled, onComplete }) {
  const { token, user } = useAuth();
  const [open, setOpen] = useState(false);
  if (!canResetStudioData(user)) return null;
  const studioId = workspaceId(user.workspace);
  return <section className="studio-start-fresh" aria-labelledby="studio-start-fresh-title">
    <div><h2 id="studio-start-fresh-title">Reset studio data</h2><p>Start with an empty studio while keeping your accounts and plan.</p></div>
    <StudioButton type="button" variant="outline" icon={Trash2} disabled={disabled || !token || !studioId} onClick={event => { event.currentTarget.focus({ preventScroll: true }); setOpen(true); }}>Reset studio data</StudioButton>
    {open && <StudioResetReview key={studioId + ':' + token} token={token} studioId={studioId} studioName={user.workspace.name} onClose={() => setOpen(false)} onComplete={onComplete} />}
  </section>;
}
