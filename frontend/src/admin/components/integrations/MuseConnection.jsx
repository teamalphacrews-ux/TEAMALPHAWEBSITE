import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Cable, Check, Copy, Download, Eye, EyeOff, KeyRound, RefreshCw, Send } from 'lucide-react';
import axios from 'axios';
import { useAuth } from '../../../context/AuthContext';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';
import API from '../../../utils/apiConfig';
import { assertWorkspaceContext, captureWorkspaceContext } from '../../../native/nativeCapabilities';
import StudioButton from '../common/StudioButton';
import { OperationsModal } from '../operations/OperationsUI';
import {
  accessLevels, canApprove, connectorDownloadUrl, deliveryWarning, emailTotal, museAction, requestStatus, setupPrompt, testPrompt,
} from './museConnector';
import './museConnection.css';

const endpoint = API + '/api/integrations/muse';
const helpUrl = 'https://www.meta.com/help/superintelligence/1687253048996149/';
const openMuse = <a href="https://muse.ai/" target="_blank" rel="noopener noreferrer">Open Muse <ArrowUpRight size={15} aria-hidden="true" /></a>;
const timestamp = value => new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const labels = {
  pending: 'Awaiting approval', processing: 'Sending', sent: 'Sent', expired: 'Expired',
  rejected: 'Rejected', unknown: 'Check delivery', failed: 'Failed',
};

function CopyButton({ text, label }) {
  const [result, setResult] = useState('');
  async function copy() {
    try { await navigator.clipboard.writeText(text); setResult('copied'); }
    catch { setResult('failed'); }
  }
  return <>
    <StudioButton type="button" size="sm" icon={result === 'copied' ? Check : Copy} onClick={copy}>
      {result === 'copied' ? 'Copied' : label}
    </StudioButton>
    {result === 'failed' && <small role="alert">Clipboard unavailable. Select the text and copy it manually.</small>}
  </>;
}

function SetupDialog({ connection, specUrl, prompt, emailReady, busy, onClose, onCreate }) {
  const [mode, setMode] = useState('read');
  const instructions = <>
    <p>Paste the setup prompt into Muse. If Muse asks for a file, attach the Studio X OS connector JSON.</p>
    <div className="muse-actions">
      <CopyButton text={prompt} label="Copy setup prompt" />
      {openMuse}
    </div>
    <div className="muse-actions">
      <a href={connectorDownloadUrl(specUrl)} download="studio-x-os.json" rel="noreferrer" aria-label="Download Studio X OS connector (JSON)">
        <Download size={15} aria-hidden="true" /> Download JSON
      </a>
      <a href={helpUrl} target="_blank" rel="noopener noreferrer">Meta’s guide <ArrowUpRight size={15} aria-hidden="true" /></a>
    </div>
    <details><summary>View setup prompt</summary><p className="muse-prompt">{prompt}</p></details>
  </>;
  return <OperationsModal className="muse-modal muse-setup-modal" title={connection ? 'Manage Muse access' : 'Set up Meta Muse'}
    onClose={onClose} busy={busy} footer={<>
      <StudioButton type="button" onClick={onClose} disabled={busy}>Cancel</StudioButton>
      <StudioButton type="button" icon={KeyRound} variant="primary" onClick={() => onCreate(mode)} loading={busy}>
        {connection ? 'Replace key' : 'Create key'}
      </StudioButton>
    </>}>
    <div className="muse-stack">
      {connection
        ? <p className="connections-notice">Replacing the key ending in {connection.last4} stops its access immediately and cancels pending email requests. Update the key in Muse after replacing it.</p>
        : <div><h3>1. Create a private Studio X OS connector</h3>{instructions}</div>}
      <fieldset disabled={busy} className="muse-access">
        <legend>{!connection && '2. '}Choose what Muse can do</legend>
        {Object.entries(accessLevels).map(([value, [label, explanation]]) =>
          <label key={value}>
            <input type="radio" name="muse-access" value={value} checked={mode === value}
              disabled={value === 'send' && !emailReady} onChange={() => setMode(value)} />
            <span><strong>{label}</strong><small>{value === 'send' && !emailReady
              ? 'Ask your server administrator to configure a dedicated studio mailbox to enable sending.' : explanation}</small></span>
          </label>
        )}
      </fieldset>
      <div>
        {!connection && <h3>3. Create a key and save it in Muse</h3>}
        <p>Enter the key only in Muse’s Secure Credentials Store. Never paste it into chat or a URL. Keys last 30 days. Revoke access here anytime.</p>
      </div>
      {connection && <details><summary>Muse setup instructions</summary>{instructions}</details>}
    </div>
  </OperationsModal>;
}

function KeyDialog({ secret, onClose }) {
  const [visible, setVisible] = useState(false);
  return <OperationsModal className="muse-modal" title="Save your Muse key" onClose={onClose}
    footer={<StudioButton type="button" variant="primary" onClick={onClose}>Done</StudioButton>}>
    <div className="muse-stack">
      <p>Enter this bearer token only in Muse’s <strong>Secure Credentials Store</strong>. Never paste it into chat or a URL.</p>
      <div className="muse-key">
        <code>{visible ? secret : '••••••••' + secret.slice(-4)}</code>
        <StudioButton type="button" variant="icon" label={visible ? 'Hide key' : 'Show key'} icon={visible ? EyeOff : Eye} onClick={() => setVisible(!visible)} />
      </div>
      <div className="muse-actions"><CopyButton text={secret} label="Copy key" /></div>
      <p>This is the only time you can copy this key. After closing, you’ll need to replace it if you lose it.</p>
      <p>After saving the key in Muse, close this dialog and follow <strong>Check connection</strong> here.</p>
    </div>
  </OperationsModal>;
}

function ReviewDialog({ request, connection, emailReady, now, busy, onClose, onDecide }) {
  const [confirmed, setConfirmed] = useState(false);
  const { summary, tool } = request;
  const allowed = emailReady && canApprove(request, connection, now);
  const isQuote = tool === 'send_quote';
  const documentUrl = (isQuote ? '/admin/quotations?quote=' : '/admin/invoices/') + encodeURIComponent(summary.documentId);
  return <OperationsModal className="muse-modal muse-review-modal" title={isQuote ? 'Review quote email' : 'Review invoice email'}
    onClose={onClose} busy={busy} footer={<>
      <StudioButton type="button" onClick={() => onDecide('reject')} disabled={busy}>Reject</StudioButton>
      <StudioButton type="button" variant="primary" icon={Send} onClick={() => confirmed && allowed && onDecide('approve')} disabled={busy || !confirmed || !allowed}>
        Approve and send
      </StudioButton>
    </>}>
    <div className="muse-stack">
      <dl className="muse-review">
        <dt>Document</dt><dd>
          <a href={documentUrl} target="_blank" rel="noopener noreferrer" title="Open the full document in a new tab">
            {summary.number} <ArrowUpRight size={15} aria-hidden="true" />
          </a>
          <small>{summary.documentId}</small>
        </dd>
        <dt>Requested</dt><dd>{timestamp(request.createdAt)}</dd>
        <dt>Expires</dt><dd>{timestamp(request.expiresAt)}</dd>
        <dt>From</dt><dd>{summary.sender}</dd>
        <dt>To</dt><dd>{summary.recipient}</dd>
        <dt>Total</dt><dd>{emailTotal(summary)}</dd>
        <dt>Terms</dt><dd>{summary.terms || 'None'}</dd>
      </dl>
      <section className="muse-message" aria-label="Outgoing email">
        {summary.subject && <h3>{summary.subject}</h3>}
        {summary.message && <p>{summary.message}</p>}
        <small>Studio X OS adds a private document link to this email.</small>
      </section>
      {allowed ? <label className="assistant-consent">
        <input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} />
        <span>I’ve reviewed the full document, recipient and message. Send this email now.</span>
      </label> : <p role="alert">{!emailReady ? 'Configure outgoing studio email to approve requests.' : 'The request is incomplete or access has expired. Close this dialog and refresh Muse.'}</p>}
    </div>
  </OperationsModal>;
}

function EmailRequests({ requests, now, busy, onReview }) {
  const current = [], history = [];
  for (const request of requests) {
    const status = requestStatus(request, now);
    const { summary } = request;
    const list = ['expired', 'sent', 'rejected'].includes(status) ? history : current;
    list.push(<li className="muse-request" key={request.id}>
      <div>
        <strong>{request.tool === 'send_quote' ? 'Quote' : 'Invoice'} {summary.number} · {emailTotal(summary)}</strong>
        <small>{summary.recipient} · {status === 'pending' ? 'Expires ' + timestamp(request.expiresAt) : timestamp(request.createdAt)}</small>
        {status === 'unknown' && <small role="alert">{deliveryWarning}</small>}
        {status === 'failed' && <small>Check your studio’s email settings and document details before requesting a new email.</small>}
      </div>
      <span className="connection-status">{labels[status]}</span>
      {status === 'pending' && <StudioButton type="button" size="sm" disabled={busy} onClick={() => onReview(request)}>Review email</StudioButton>}
    </li>);
  }
  return <section className="muse-requests" aria-label="Muse email requests">
    <h3>Email requests</h3>
    {current.length ? <ul>{current}</ul> : <small>No requests awaiting review. Refresh Muse to check for new requests.</small>}
    {history.length > 0 && <details><summary>Previous requests ({history.length})</summary><ul>{history}</ul></details>}
  </section>;
}

export default function MuseConnection() {
  const { user, token, loading, sessionError } = useAuth();
  const id = user?.workspace?.id || user?.workspace?._id;
  if (!IS_COMMERCIAL_DEPLOYMENT || !id || user.workspace.role !== 'owner' || user.workspaceRole !== 'owner'
    || user.isPreview || loading || sessionError || !token) return null;
  return <OwnerConnection key={[id, user.id || user._id, captureWorkspaceContext()].join(':')} token={token} />;
}

function OwnerConnection({ token }) {
  const [status, setStatus] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState('refresh');
  const [now, setNow] = useState(() => Date.now());
  const active = useRef(null);

  const load = useCallback((action, value) => {
    if (active.current) return;
    const controller = new AbortController();
    const context = captureWorkspaceContext();
    active.current = controller;
    const call = async (method, data, path = '') => {
      assertWorkspaceContext(context);
      const result = await axios({ url: endpoint + path, method, data, signal: controller.signal, timeout: 45000,
        headers: { Authorization: 'Bearer ' + token } });
      assertWorkspaceContext(context);
      return result.data;
    };
    return museAction(call, action, value).then(result => {
      if (controller.signal.aborted) return;
      setStatus(result.status);
      setFeedback(result.feedback);
      setNow(Date.now());
      setDialog(result.secret ? { type: 'key', secret: result.secret } : null);
    }).catch(() => {
      if (controller.signal.aborted) return;
      setStatus(null);
      setDialog(null);
      setError(action === 'approve' ? deliveryWarning : 'Couldn’t confirm the current Muse settings. Refresh Muse to check your connection.');
    }).finally(() => {
      if (active.current === controller) {
        active.current = null;
        setBusy('');
      }
    });
  }, [token]);

  useEffect(() => {
    load('refresh');
    return () => { active.current?.abort(); active.current = null; };
  }, [load]);

  useEffect(() => {
    if (!status) return;
    const expiries = [status.connection, ...status.requests.filter(request => request.status === 'pending')];
    const next = Math.min(...expiries.map(item => Date.parse(item?.expiresAt)).filter(time => time > now));
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(next - Date.now(), 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [now, status]);

  function run(action = 'refresh', value) {
    if (active.current) return;
    setBusy(action);
    setError('');
    setFeedback('');
    return load(action, value);
  }

  const connection = status?.connection;
  const prompt = setupPrompt(status?.specUrl);
  const expired = connection && !(Date.parse(connection.expiresAt) > now);
  const verified = !expired && typeof connection?.verifiedAt === 'string' && Number.isFinite(Date.parse(connection.verifiedAt));
  const close = () => setDialog(null);
  const decide = action => {
    if (action === 'approve' && (!status.emailReady || !canApprove(dialog.request, connection, Date.now()))) return run();
    return run(action, dialog.request.id);
  };
  return <section id="muse" className="studio-card muse-connection" tabIndex={-1} aria-labelledby="muse-heading">
    <header>
      <span className="studio-webhook-icon"><Cable size={24} aria-hidden="true" /></span>
      <div>
        <div className="muse-heading">
          <h2 id="muse-heading">Meta Muse</h2>
          {connection && <span role="status" className={verified ? 'connection-status is-verified' : 'connection-status'}>
            {expired ? 'Key expired' : verified ? 'Connection verified' : 'Key created · Not verified'}
          </span>}
        </div>
        <p>Use a private Custom Connector to work with leads, quotes and invoices in Muse.</p>
        {connection && <small>
          {accessLevels[connection.mode][0]} · Key ending in {connection.last4} · {expired ? 'Expired' : 'Expires'} {timestamp(connection.expiresAt)}
          {verified && <> · Verified <time dateTime={connection.verifiedAt}>{timestamp(connection.verifiedAt)}</time></>}
          {connection.lastUsedAt ? ' · Last used ' + timestamp(connection.lastUsedAt) : !verified && ' · Never used'}
        </small>}
      </div>
      <div className="muse-actions">
        {status && prompt && <StudioButton type="button" disabled={Boolean(busy)} onClick={() => setDialog({ type: 'setup' })}>
          {connection ? 'Manage key' : 'Set up Muse'}
        </StudioButton>}
        {connection && <StudioButton type="button" variant="ghost" disabled={Boolean(busy)} onClick={() => setDialog({ type: 'revoke' })}>Revoke</StudioButton>}
        <StudioButton type="button" variant="icon" label="Refresh Muse" icon={RefreshCw} loading={busy === 'refresh'} disabled={Boolean(busy)} onClick={() => run()} />
      </div>
    </header>
    {status && !prompt && <p className="connections-notice">Muse setup needs a public HTTPS address for the Studio X OS API. Contact your administrator.</p>}
    {connection && !expired && <details className="muse-check" open={!verified}>
      <summary>Check connection</summary>
      <small>After saving the key, paste this prompt into Muse if it hasn’t run the check yet. Then refresh the status here.</small>
      <small className="muse-prompt">{testPrompt}</small>
      <div className="muse-actions">
        <CopyButton text={testPrompt} label="Copy test prompt" />
        {openMuse}
        <StudioButton type="button" size="sm" icon={RefreshCw} loading={busy === 'refresh'} disabled={Boolean(busy)} onClick={() => run()}>
          Refresh status
        </StudioButton>
      </div>
    </details>}
    {connection?.mode === 'send' && !status.emailReady && <p className="connections-notice">Your studio mailbox is unavailable. Ask your server administrator to check the Muse email settings.</p>}
    {feedback && <p role="status">{feedback}</p>}
    {error && <p className="connections-notice is-error" role="alert">{error}</p>}
    {status && (connection?.mode === 'send' || status.requests.length > 0) && <EmailRequests requests={status.requests}
      now={now} busy={Boolean(busy)} onReview={request => setDialog({ type: 'review', request })} />}
    {dialog?.type === 'setup' && <SetupDialog specUrl={status.specUrl} prompt={prompt} connection={connection} emailReady={status.emailReady} busy={Boolean(busy)} onClose={close} onCreate={mode => run('create', mode)} />}
    {dialog?.type === 'key' && <KeyDialog secret={dialog.secret} onClose={close} />}
    {dialog?.type === 'review' && <ReviewDialog request={dialog.request} connection={connection} emailReady={status.emailReady} now={now} busy={Boolean(busy)} onClose={close} onDecide={decide} />}
    {dialog?.type === 'revoke' && <OperationsModal className="muse-modal" title="Revoke Muse access?" busy={Boolean(busy)} onClose={close}
      footer={<>
        <StudioButton type="button" onClick={close} disabled={Boolean(busy)}>Cancel</StudioButton>
        <StudioButton type="button" variant="destructive" loading={busy === 'revoke'} onClick={() => run('revoke')}>Revoke key</StudioButton>
      </>}>
      <p className="muse-copy">The key ending in {connection.last4} will stop working immediately. Pending email requests will be cancelled.</p>
    </OperationsModal>}
  </section>;
}
