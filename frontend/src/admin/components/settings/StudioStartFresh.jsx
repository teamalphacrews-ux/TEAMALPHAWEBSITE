import { useEffect, useId, useRef, useState } from 'react';
import { Download, RefreshCw, Trash2 } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { saasRequest, workspaceId } from '../../../saas/api';
import API from '../../../utils/apiConfig';
import { checkCopyEstimate, describeCopy, verifyDataCopy } from '../../../utils/studioDataCopy';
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
  'Team chat channels, direct messages, meetings and assignments',
  'Client messages, activity, recovery history and queued deliveries',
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
  const [downloaded, setDownloaded] = useState(null);
  const [estimate, setEstimate] = useState(null);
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
      setEstimate(last => last?.revision === status.revision ? last : null);
      setDownloaded(last => last?.revision === status.revision ? last : null);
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
  // Retry only the read-only status request. Never repeat a destructive POST.
  const retry = status?.maintenance?.retryAfterSeconds;
  useEffect(() => {
    if (!blocked || busy || needsCheck || !Number.isFinite(retry) || retry <= 0 ||
        !['busy', 'recovering', 'unconfirmed'].includes(status.maintenance.state)) return;
    const timer = window.setTimeout(() => {
      if (!pending.current) setAttempt(previous => previous + 1);
    }, Math.max(5, retry) * 1000);
    return () => window.clearTimeout(timer);
  }, [blocked, busy, needsCheck, status, retry]);

  const checking = blocked && ['busy', 'recovering', 'unconfirmed'].includes(status.maintenance?.state);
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
    setReview(null); setEstimate(null); setDownloaded(null); setError(''); setConfirmation(''); setNeedsCheck(false);
    setAttempt(previous => previous + 1);
  };

  const prepareCopy = async estimateOnly => {
    if (pending.current || !showBackup) return;
    const controller = new AbortController();
    pending.current = controller;
    setOperation(estimateOnly ? 'estimate' : 'download'); setError('');
    setDownloaded(null);
    const timer = window.setTimeout(() => controller.abort(), 180000);
    try {
      assertStudioResetSession(context, localStorage);
      if (estimateOnly) {
        const result = await saasRequest(resetPath + '/backup?estimate=1', { expectedToken: token, signal: controller.signal });
        if (pending.current !== controller || controller.signal.aborted) return;
        assertStudioResetSession(context, localStorage);
        setEstimate({ ...checkCopyEstimate(result, status), revision: status.revision });
        return;
      }
      const nativeContext = captureWorkspaceContext();
      const response = await fetch(API + '/api/saas' + resetPath + '/backup', { signal: controller.signal, headers: { Authorization: 'Bearer ' + token } });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.msg || result.error || 'The data copy could not be prepared. Try again, or continue without a download.');
      }
      const { blob, records, bytes } = await verifyDataCopy(response, status);
      if (pending.current !== controller || controller.signal.aborted) return;
      assertStudioResetSession(context, localStorage);
      const filename = 'studio-x-os-data-' + studioId + '-' + new Date().toISOString().slice(0, 10) + '.json';
      if (!await saveNativeWorkspaceFile(blob, filename, nativeContext)) {
        assertStudioResetSession(context, localStorage);
        const url = URL.createObjectURL(blob), anchor = document.createElement('a');
        anchor.href = url; anchor.download = filename; document.body.appendChild(anchor); anchor.click(); anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      if (pending.current === controller) {
        setEstimate(null);
        setDownloaded({ records, bytes, revision: status.revision });
      }
    } catch (failure) {
      if (pending.current === controller) setError(controller.signal.aborted ? 'The request took too long. Try again before resetting.' : failure.message);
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
    <div>
      <h3 id={formId + '-download'}>Download backup <span>(optional)</span></h3>
      <p>Keep a JSON copy for your records. It excludes team chat, passwords, keys and uploaded files. Save originals separately. This copy can’t restore your studio.</p>
    </div>
    <div className="studio-copy-controls">
      <StudioButton type="button" icon={Download} disabled={busy || estimate?.downloadable === false} loading={operation === 'download'} loadingLabel="Preparing and verifying backup" onClick={() => prepareCopy(false)}>{downloaded ? 'Download again' : 'Download backup'}</StudioButton>
      <StudioButton type="button" variant="ghost" disabled={busy} loading={operation === 'estimate'} loadingLabel="Checking size" onClick={() => prepareCopy(true)}>{estimate ? 'Recheck size' : 'Check size'}</StudioButton>
    </div>
    {estimate && <p role="status">Estimated copy · {describeCopy(estimate)}
      {!estimate.downloadable && <> · This exceeds the {(estimate.maxBytes / 1024 ** 2).toFixed(0)} MiB limit. Contact support for a larger export before resetting.</>}
    </p>}
    {downloaded && <p role="status">Verified · {describeCopy(downloaded)}. Check that the file saved to your device before continuing.</p>}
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
          {problem && (checking
            ? <div className="studio-reset-progress" role="status"><RefreshCw size={18} aria-hidden="true" /><p>{problem}</p></div>
            : <OperationsError>{problem}</OperationsError>)}
          {!checking && (status?.code === 'WORKSPACE_UNCERTAIN_READERS' || status?.maintenance?.state === 'support_required') && <p className="studio-reset-reference">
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
