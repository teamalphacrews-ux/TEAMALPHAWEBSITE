import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, Circle, ShieldCheck } from 'lucide-react';
import { studioApi, studioAuth } from './leadUtils';
import { launchSignup, prepareSignup, signupAvailable } from './metaBusinessSignup';

const checks = [['whatsappSender', 'Studio sender'], ['whatsappCallback', 'Signed webhook'], ['httpsLinks', 'HTTPS website']];
const messages = {
  cancel: 'Connection cancelled. Allow pop-ups if Meta did not open.',
  load: 'Could not load Meta. Check your internet connection and browser settings.',
  business: 'Choose the option to connect an existing WhatsApp Business app in Meta.',
  timeout: 'Setup timed out. Close the Meta window and refresh to check your number.',
  session: 'The signed-in account changed. Reload this page before connecting.',
  reload: 'Setup details changed. Reload this page to continue.',
  meta: 'Meta could not finish setup. Check that you manage this business and number.',
  save: 'Could not confirm the connection. Refresh to check the sender before trying again.',
};

export default function WhatsAppSignup({ channels, connection, busy, changed, setConnecting, reload }) {
  const [phase, setPhase] = useState('idle');
  const [allowSync, setAllowSync] = useState(false);
  const [error, setError] = useState('');
  const current = useRef(null);
  const canConnect = !channels.whatsappSender && signupAvailable(connection);
  const linked = channels.whatsappSender && connection?.linked !== false;
  const suffix = typeof connection?.last4 === 'string' && /^\d{4}$/.test(connection.last4) ? ' •••• ' + connection.last4 : '';
  useEffect(() => () => current.current?.abort(), []);

  async function start() {
    if (busy || current.current || changed || !canConnect || (phase === 'ready' && !allowSync)) return;
    const controller = new AbortController();
    current.current = controller;
    setConnecting(true);
    setError('');
    const { signal } = controller;
    let serverError = '';
    try {
      if (phase !== 'ready') {
        setPhase('loading');
        await prepareSignup(connection);
        if (!signal.aborted) setPhase('ready');
        return;
      }
      setPhase('waiting');
      const { headers } = studioAuth();
      const assets = await launchSignup(connection, signal);
      if (signal.aborted) return;
      if (!headers['x-auth-token'] || headers['x-auth-token'] !== studioAuth().headers['x-auth-token']) throw new Error('session');
      setPhase('saving');
      const timer = setTimeout(() => controller.abort('timeout'), 90000);
      try {
        const res = await fetch(studioApi + '/api/studio/settings/enquiry-form/connect-whatsapp', {
          method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...assets, allowSync }), redirect: 'error', signal,
        });
        if (!res.ok) {
          if ([400, 409, 503].includes(res.status)) {
            const body = await res.json();
            if (typeof body?.error === 'string' && body.error.length <= 240) serverError = body.error;
          }
          throw new Error('save');
        }
      } catch { throw new Error('save'); }
      finally { clearTimeout(timer); }
      if (!signal.aborted) reload();
    } catch (err) {
      if (!signal.aborted || signal.reason === 'timeout') {
        setError(serverError || (Object.hasOwn(messages, err.message) ? messages[err.message] : messages.meta));
        setPhase('idle');
        setAllowSync(false);
      }
    } finally {
      if (current.current === controller) {
        current.current = null;
        if (!signal.aborted || signal.reason === 'timeout') setConnecting(false);
      }
    }
  }

  function close() {
    current.current?.abort();
    current.current = null;
    setConnecting(false);
    setPhase('idle');
    setError('');
    setAllowSync(false);
  }

  return <div className="sx-wa-connect">
    <h3>1. Connect WhatsApp Business</h3>
    {linked ? <p><strong>Studio sender{suffix}</strong> · {connection?.managed ? 'Managed by your administrator' : 'Meta Cloud API'}</p> :
      connection?.needsReview ? <p role="alert">Setup is paused. Ask your administrator to check the Meta connection and synchronization status before trying again. Keep your number registered.</p> :
      canConnect ? <>
        <p>Keep your number and WhatsApp Business app. Studio X OS sends your selected updates directly through Meta.</p>
        {phase === 'ready' && <>
          <p>In Meta, choose your existing Business app and confirm on your phone. Select <strong>Don’t share chat history</strong> to keep past conversations private.</p>
          <label className="sx-wa-consent">
            <input type="checkbox" checked={allowSync} disabled={busy} onChange={event => setAllowSync(event.target.checked)} />
            <span>I authorize Meta to sync contacts and any history I choose to share. Studio X OS discards both and sends no messages during setup.</span>
          </label>
        </>}
        {phase === 'waiting' && <p role="status">Complete the steps in Meta and confirm on your phone.</p>}
        {phase === 'saving' && <p role="status">Checking your number with Meta…</p>}
        <div className="sx-wa-connect-actions">
          {phase !== 'waiting' && phase !== 'saving' && <button type="button" className="studio-button primary"
            disabled={busy || changed || (phase === 'ready' && !allowSync)} onClick={start}>
            {phase === 'loading' ? 'Loading Meta…' : phase === 'ready' ? 'Continue to Meta' : 'Connect with Meta'}
            {phase === 'ready' && <ArrowUpRight size={16} aria-hidden />}
          </button>}
          {['ready', 'waiting'].includes(phase) && <button type="button" className="studio-button"
            disabled={phase === 'ready' && busy} onClick={close}>Cancel</button>}
        </div>
        {changed && <p>Save or discard your changes before connecting.</p>}
        {error && <p role="alert">{error}</p>}
        {phase === 'idle' && <small><ShieldCheck size={15} aria-hidden /> Connecting leaves automations off. Meta charges may apply when sending.</small>}
      </> : <>
        <p><strong>Setup needed.</strong> Ask your administrator to connect your studio number directly to the WhatsApp Cloud API.</p>
        <details>
          <summary>What needs to be set up?</summary>
          <p>Check your number in WhatsApp Manager. Your administrator must set up the Studio X OS app and signed webhook. Eligible studios can use Connect with Meta once it’s enabled.</p>
          <p>For your current number, use Meta’s existing Business app option. Keep the app and number registered. WhatsApp Web is for manual chats.</p>
        </details>
      </>}
    {!linked && <details>
      <summary>Using the app owner’s Meta portfolio?</summary>
      <p>If your portfolio owns both the number and the Studio X OS app, check its status in{' '}
      <a href="https://business.facebook.com/latest/whatsapp_manager/" target="_blank" rel="noopener noreferrer">WhatsApp Manager <ArrowUpRight size={13} aria-hidden /></a>{' '}
      and ask your administrator for direct server setup.</p>
    </details>}
    <ul>{checks.map(([key, label]) =>
      <li key={key}>{channels[key] ? <Check size={15} aria-label="Configured" /> : <Circle size={12} aria-hidden />}{label}{!channels[key] && ' needed'}</li>)}</ul>
    {!channels.whatsappCallback && <p>Automatic messages are paused until your administrator configures the signed webhook.</p>}
    {!channels.httpsLinks && <p>Ask your administrator to set an HTTPS website address for links.</p>}
  </div>;
}
