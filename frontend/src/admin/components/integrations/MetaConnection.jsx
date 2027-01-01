import { useEffect, useRef, useState } from 'react';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import { WorkspaceDialog } from '../operations/WorkspaceUI';
import { prepareSignup } from '../../../utils/metaSignupBrowser';
import { connectionStatus, disconnectBody, metaNotice } from '../../../utils/metaCommercial';

const labels = {
  active: 'Connected', disconnected: 'Disconnected', pending: 'Signup pending',
  activating: 'Activating', attention: 'Connection needs attention',
};

const signupNotices = {
  cancelled: 'Meta signup was cancelled. No connection was saved.',
  provider: 'Meta reported a signup error. Check the business account and its permissions in Meta.',
  samePortfolio: 'The same Meta business portfolio owns this WhatsApp account and the StudioXOS app. Meta blocks this connection. Keep your number in WhatsApp Business and manage it in WhatsApp Manager.',
  providerAccess: 'Meta has not granted StudioXOS the WhatsApp permissions required for signup. Keep using your Business app. You do not need to change your number.',
  expired: 'Signup expired. Start again.',
  conflict: 'Meta returned different signup details. Start again and select just one messaging account.',
  incomplete: 'Signup was incomplete. Start again and select Finish in Meta.',
};

const setupHelp = {
  workspace_read_only: 'This workspace is read-only. Restore write access before connecting a number.',
  existing_channel: 'This studio already has a sender configured. Ask support to check it before changing providers.',
  test_run: 'This test session only supports its assigned sender. Self-service signup is off.',
  signup_disabled: 'Self-service signup is off. Ask StudioXOS support about access for your studio.',
  server_configuration: 'StudioXOS needs to finish the Meta setup. Contact support before trying again.',
};

export default function MetaConnection({ api, connection, owner, studioName, initialSetup, update, refresh }) {
  const subscriber = connection.subscriberMode === true;
  const manage = owner === true && connection.canManage === true;
  const canStart = manage && connection.state === 'disconnected' && connection.canConnect === true &&
    (!subscriber || connection.canCoexist === true);
  const canDisconnect = !!disconnectBody(connection, owner, connection.disconnectRevision);
  const [step, setStep] = useState(initialSetup && canStart && !connection.connected ? 'review' : '');
  const [disconnectSnapshot, setDisconnectSnapshot] = useState(null);
  const confirmation = step === 'disconnect' && disconnectBody(connection, owner, disconnectSnapshot);
  const [mode, setMode] = useState(subscriber ? 'coexistence' : '');
  const [history, setHistory] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(null);
  const busy = step === 'preparing' || step === 'saving';
  const existing = mode === 'coexistence';
  const pending = connection.state === 'pending' && manage && Number.isSafeInteger(connection.pendingExpiresAt);

  // Never retain a code or lease in browser storage, URLs or React state.
  // Departed workspaces leave unused server leases to expire.
  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, [api]);

  function start() {
    const controller = new AbortController();
    const task = {
      signal: controller.signal,
      abort() { clearTimeout(task.timeout); controller.abort(); },
    };
    active.current = task;
    setError('');
    return task;
  }

  async function settle(task, action, data, notice = '') {
    if (!task || task !== active.current) return;
    task.abort();
    const saving = start();
    setStep('saving');
    try {
      const result = connectionStatus(await api('/connection/' + action, data, saving.signal));
      if (active.current !== saving) return;
      update(result);
      setError(notice);
    } catch (error) {
      if (active.current !== saving) return;
      setError(metaNotice(error, 'Could not confirm the connection change. Refresh its status before trying again.'));
    } finally {
      if (active.current === saving) {
        active.current = null;
        setStep('');
      }
    }
  }

  async function prepare() {
    if (active.current || !canStart || !mode || !acknowledged) return;
    const task = start();
    setStep('preparing');
    try {
      const lease = await api('/connection/begin', { mode, acknowledged, history: existing && history }, task.signal);
      if (task !== active.current) return;
      if (typeof lease.state === 'string' && /^[A-Za-z0-9_-]{43}$/.test(lease.state)) task.state = lease.state;
      if (!task.state || lease.mode !== mode) throw new Error();
      task.launch = await prepareSignup(lease);
      if (task !== active.current) return;
      task.timeout = setTimeout(() => settle(task, 'cancel', { state: task.state }, 'Signup expired. Start again.'),
        Math.max(0, lease.expiresAt - Date.now()));
      setStep('ready');
    } catch (error) {
      if (task !== active.current) return;
      const message = metaNotice(error, 'Cannot start signup. Check Meta permissions and browser settings, then try again.');
      if (task.state) return settle(task, 'cancel', { state: task.state }, message);
      active.current = null;
      setError(message);
      setStep('review');
    }
  }

  function launch() {
    const task = active.current;
    if (!task?.launch || step !== 'ready') return;
    setStep('waiting');
    try {
      task.launch({
        signal: task.signal,
        finish: data => settle(task, 'finish', data),
        stopped: reason => settle(task, 'cancel', { state: task.state }, signupNotices[reason] || signupNotices.incomplete),
      });
    } catch {
      settle(task, 'cancel', { state: task.state }, 'Could not open or verify the Meta window. Allow popups and try again.');
    }
  }

  function close() {
    if (busy) return;
    const task = active.current;
    if (task?.state) return settle(task, 'cancel', { state: task.state });
    setStep('');
    setError('');
  }

  function review() {
    setMode(subscriber ? 'coexistence' : ''); setHistory(false); setAcknowledged(false); setError(''); setStep('review');
  }

  function reviewDisconnect() {
    if (!canDisconnect || step) return;
    setDisconnectSnapshot(connection.disconnectRevision);
    setStep('disconnect');
    setError('');
  }

  return <>
    <section id="connection" className="studio-card wa-web-entry">
      <div>
        <h2>WhatsApp Business</h2>
        <small>{subscriber ? studioName || 'Studio inbox' : 'Development only · Use a dedicated test account'}</small>
        <p role="status">{labels[connection.state]}{connection.displayPhone && ' · ' + connection.displayPhone}</p>
        {connection.connected && <p>{connection.mode === 'coexistence' ? 'Business app and Cloud API' : 'Cloud API'}
          {connection.history ? ' · History requested' : ''}{!connection.canSend && ' · Replies disabled'}</p>}
        {pending && <p>Finish signup in the original window or refresh after {new Date(connection.pendingExpiresAt)
          .toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })} to start again.</p>}
        {manage && connection.state === 'activating' && <p>Meta is activating this connection. Refresh its status before trying again.</p>}
        {manage && connection.state === 'attention' && <p>Check the number and permissions in Meta before reconnecting. Replies are paused.</p>}
        {canDisconnect && !manage && <p>This workspace is read-only. You can still disconnect WhatsApp.</p>}
        {!connection.connected && !owner && <p>Your studio owner manages this connection.</p>}
        {connection.state === 'disconnected' && !canStart && owner && <p>{Object.hasOwn(setupHelp, connection.signupBlocker)
          ? setupHelp[connection.signupBlocker] : 'Signup is unavailable for this studio.'}</p>}
        {!step && error && <p role="alert">{error}</p>}
      </div>
      <button className="studio-button" type="button" disabled={!!step} onClick={refresh}><RefreshCw size={15} />Refresh status</button>
      {canDisconnect &&
        <button className="studio-button" type="button" disabled={!!step} onClick={reviewDisconnect}>Disconnect</button>}
      {canStart && <button className="studio-button primary" type="button" disabled={!!step} onClick={review}>Connect with Meta</button>}
    </section>
    {step && <WorkspaceDialog title={step === 'disconnect' ? 'Disconnect WhatsApp Business?' : 'WhatsApp Business'}
      busy={busy} onClose={close} error={step === 'disconnect' && !confirmation
        ? 'The connection changed. Cancel and review the current connection.' : error}
      onSubmit={event => event.preventDefault()} footer={<>
        <button className="studio-button" type="button" disabled={busy} onClick={close}>Cancel</button>
        {step === 'review' && <button className="studio-button primary" type="button" onClick={prepare}
          disabled={!mode || !acknowledged}>Prepare signup</button>}
        {step === 'ready' && <button className="studio-button primary" type="button" onClick={launch}>Continue with Meta</button>}
        {confirmation && <button className="studio-button primary" type="button"
          onClick={() => { if (!active.current) settle(start(), 'disconnect', confirmation); }}>Confirm disconnect</button>}
      </>}>
      {step === 'review' && <>
        {subscriber ? <p className="wa-dialog-help">Connect the WhatsApp Business app number for <strong>{studioName || 'this studio'}</strong>.
          Select one messaging account in Meta. Authorised teammates can read studio conversations. Meta checks eligibility and may charge for messaging.
          Preparing signup loads Meta’s software. This setup does not import past chats.</p> :
          <p className="wa-dialog-help">Use a dedicated test business and number. Select one messaging account for this studio. Meta will request account management and messaging permissions. Review billing in Meta. Preparing signup loads Meta’s software in this browser.</p>}
        {!subscriber && <label className="wa-form-field">Phone number
          <select value={mode} onChange={event => { setMode(event.target.value); setAcknowledged(false); setHistory(false); }}>
            <option value="">Choose a setup</option>
            {connection.canCoexist === true && <option value="coexistence">Existing WhatsApp Business app number</option>}
            <option value="new">New Cloud API number</option>
          </select>
        </label>}
        {existing && <>
          <p className="wa-dialog-help">Meta blocks signup if the same business portfolio owns both the WhatsApp account and the StudioXOS app. If Meta asks you to delete or migrate your number, cancel signup.</p>
          <p className="wa-dialog-help">Keep WhatsApp Business open. Your phone app stays active and new individual messages sync with StudioXOS. Meta unlinks all companion devices. You can relink supported devices afterwards.</p>
          <p className="wa-dialog-help">Broadcast lists become read-only and you can’t create new lists. Individual chats lose disappearing messages, view-once media and live location. Groups, calls and Status stay in the phone app.</p>
        </>}
        {!subscriber && existing && connection.canHistory === true && <label className="wa-permission-check">
          <input type="checkbox" checked={history} onChange={event => setHistory(event.target.checked)} />
          Request contacts and eligible chat history from Meta within 24 hours.
        </label>}
        {mode && <label className="wa-permission-check">
          <input type="checkbox" checked={acknowledged} onChange={event => setAcknowledged(event.target.checked)} />
          {subscriber ? 'I understand these changes and can authorise messaging and account management for this studio.' :
            existing ? 'I understand the changes and can approve them for this test account.' : 'I will use an unused test number. My current business number stays separate.'}
        </label>}
      </>}
      {step === 'disconnect' && <p className="wa-dialog-help">Disconnecting removes this studio’s saved WhatsApp credentials and closes its inbox. Stored chats remain in this workspace. Meta permissions and phone registration stay unchanged.</p>}
      {busy && <p role="status">{step === 'preparing' ? 'Preparing signup…' : 'Checking the connection…'}</p>}
      {['ready', 'waiting'].includes(step) && <p role="status" className="wa-dialog-help"><ShieldCheck size={16} />
        {step === 'ready' ? ' Allow the Meta popup and review the business and phone number.' : ' Select Finish in Meta, then return here. If the window closed early, cancel and start again.'}
      </p>}
    </WorkspaceDialog>}
  </>;
}
