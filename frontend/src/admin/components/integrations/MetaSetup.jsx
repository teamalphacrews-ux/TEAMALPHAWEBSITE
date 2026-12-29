import { useEffect, useState } from 'react';
import { CheckCircle2, CircleAlert, ShieldCheck, Smartphone, Phone, X } from 'lucide-react';

export default function MetaSetup({ api, connection, studio, onClose, refresh }) {
  const [step, setStep] = useState(connection.connected ? 'status' : 'choose');
  const [mode, setMode] = useState('coexistence');
  const [acknowledged, setAcknowledged] = useState(false);
  const [history, setHistory] = useState(false);
  const [session, setSession] = useState(null);
  const [scenario, setScenario] = useState('success');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(connection);
  const [now, setNow] = useState(Date.now);
  const existing = mode === 'coexistence';
  const expired = session?.expiresAt <= now;

  useEffect(() => {
    if (step !== 'review') return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [step]);

  async function execute(action) {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      if (action === 'begin') {
        const response = await api('POST', '/connection/begin', { mode, acknowledged, history: existing && history });
        if (!response.state) throw new Error('Start a new connection session.');
        setSession(response);
        setStep('review');
      } else if (action === 'check') {
        const response = await api('GET', '/connection');
        setResult(response);
        setStep('checked');
        refresh();
      } else {
        const cancel = action === 'cancel';
        const response = action === 'disconnect'
          ? await api('POST', '/connection/disconnect', {})
          : await api('POST', '/connection/finish', { state: session.state, scenario: cancel ? 'cancel' : scenario });
        setSession(null);
        setResult(response);
        refresh();
        if (cancel) onClose();
        else setStep(response.connected ? 'checked' : 'choose');
      }
    } catch (e) {
      setError(e.message || 'Unable to verify the connection. Try again.');
      if (action === 'finish' || action === 'cancel') {
        setSession(null);
        setStep('choose');
      }
    } finally { setPending(false); }
  }

  const cancel = () => { if (!pending) { if (session && !expired) execute('cancel'); else onClose(); } };
  return <div className="mc-stack">
    <div className="mc-row">
      <h2>WhatsApp Business</h2>
      <button className="mc-icon" onClick={cancel} disabled={pending} aria-label="Close connection"><X size={17} /></button>
    </div>
    <p className="mc-warn"><ShieldCheck size={16} /> Simulation · No Meta account or phone will be changed.</p>
    {error && <p className="mc-alert" role="alert">{error}</p>}
    {(step === 'status' || step === 'checked') && <>
      <h3>{step === 'checked' ? 'Connection check' : 'Studio connection'}</h3>
      <p role="status">{result.connected ? 'The simulated sender is connected.' : 'This sender needs to reconnect.'}</p>
      <dl className="mc-fields">
        <div><dt>Business</dt><dd>{studio.name}</dd></div>
        <div><dt>Sender</dt><dd>{result.displayPhone || 'Unavailable'}</dd></div>
        <div><dt>Setup</dt><dd>{result.mode === 'coexistence' ? 'Coexistence' : 'New number'}</dd></div>
        <div><dt>History requested</dt><dd>{result.history ? 'Yes' : 'No'}</dd></div>
      </dl>
      <div className="mc-actions">
        {result.connected && <button disabled={pending} onClick={() => setStep('disconnect')}>Disconnect</button>}
        <button disabled={pending} onClick={() => setStep('choose')}>Reconnect</button>
        <button className="mc-primary" disabled={pending} onClick={() => execute('check')}>Check connection</button>
      </div>
    </>}
    {step === 'disconnect' && <>
      <h3>Disconnect this simulated number?</h3>
      <p>Pending sends will stop. Your client records and financial history will stay intact.</p>
      <div className="mc-actions">
        <button onClick={() => setStep('status')} disabled={pending}>Keep connected</button>
        <button className="mc-primary" disabled={pending} onClick={() => execute('disconnect')}>Confirm disconnect</button>
      </div>
    </>}
    {step === 'choose' && <>
      <h3>1. Choose a sender for {studio.name}</h3>
      <p>In a live setup, a business admin grants messaging and account management permissions through Meta. The studio keeps its number and pays Meta directly.</p>
      <div className="mc-options">
        <button aria-pressed={existing} onClick={() => setMode('coexistence')}><Smartphone size={17} /> Existing app number</button>
        <button aria-pressed={!existing} onClick={() => setMode('new')}><Phone size={17} /> New number</button>
      </div>
      {existing ? <>
        <p>Coexistence keeps eligible individual conversations in sync. Groups, calls and Status stay in the app. Broadcast lists can become read-only. Linked devices may need pairing again. Disappearing messages, view-once media and live locations can be disabled in individual chats.</p>
        <label><input type="checkbox" checked={acknowledged} onChange={e => setAcknowledged(e.target.checked)} />I understand these changes.</label>
        <label><input type="checkbox" checked={history} onChange={e => setHistory(e.target.checked)} />Request contacts and eligible individual chat history.</label>
        {history && <p>Sync must start promptly within 24 hours. Up to 180 days of chats and 14 days of eligible media may be available.</p>}
      </> : <p>Use an unused number. This path never migrates an existing app number.</p>}
      <div className="mc-actions">
        <button onClick={cancel} disabled={pending}>Cancel</button>
        <button className="mc-primary" disabled={pending || (existing && !acknowledged)} onClick={() => execute('begin')}>Review sender</button>
      </div>
    </>}
    {step === 'review' && <>
      <h3>2. Verify the simulated business</h3>
      <dl className="mc-fields">
        <div><dt>Portfolio</dt><dd>{studio.name}</dd></div>
        <div><dt>Test sender</dt><dd>{session.displayPhone}</dd></div>
        <div><dt>Billing</dt><dd>Simulated · No charges</dd></div>
      </dl>
      {expired ? <p className="mc-alert" role="alert"><CircleAlert size={16} />Verification expired. Start again.</p> : <>
        <p>Only this studio’s synthetic sender is available. No real verification code is needed.</p>
        <label>Test response
          <select value={scenario} onChange={e => setScenario(e.target.value)}>
            <option value="success">Approved</option>
            <option value="billing">Billing required</option>
            {existing && <option value="ineligible">Ineligible number</option>}
            <option value="restricted">Restricted account</option>
            <option value="revoked">Access revoked</option>
          </select>
        </label>
      </>}
      <div className="mc-actions">
        <button disabled={pending} onClick={cancel}>Cancel</button>
        {expired ? <button onClick={() => { setSession(null); setStep('choose'); }}>Start again</button>
          : <button className="mc-primary" disabled={pending} onClick={() => execute('finish')}><CheckCircle2 size={16} />Verify and connect</button>}
      </div>
    </>}
  </div>;
}
