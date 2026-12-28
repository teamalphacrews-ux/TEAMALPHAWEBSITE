import { useEffect, useState } from 'react';
import { CircleCheck, Download, Mail, ShieldCheck } from 'lucide-react';
import axios from 'axios';
import { downloadContract } from '../utils/contractCopy';
import './clientContract.css';

export default function ClientContract({ agreement, endpoint, onSigned }) {
  const [busy, setBusy] = useState('');
  const [warning, setWarning] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [consent, setConsent] = useState(false);
  const [sent, setSent] = useState(false);
  const [wait, setWait] = useState(0);
  const signed = agreement.signedAt && agreement;
  const copy = () => downloadContract(agreement);
  useEffect(() => {
    if (!wait || signed) return;
    const id = window.setTimeout(() => setWait(n => n - 1), 1000);
    return () => window.clearTimeout(id);
  }, [wait, signed]);
  const request = async step => {
    if (busy || signed) return;
    setBusy(step);
    setWarning('');
    try {
      const { data } = await axios.post(endpoint + '/contract/' + step, {
        digest: agreement.digest,
        ...(step === 'sign' ? { code, name: name.trim(), consent } : {}),
      });
      setCode('');
      if (step === 'sign') {
        onSigned(data);
      } else {
        setSent(true);
        setWait(60);
      }
    } catch (err) {
      setWarning(err.response?.data?.error || 'We could not confirm the result. Refresh the page before trying again.');
    } finally { setBusy(''); }
  };
  return <article className="client-contract" aria-label="Project contract">
    <div>
      <small>{[agreement.quoteNumber, 'Version ' + agreement.version].filter(Boolean).join(' · ')}</small>
      <h3>{agreement.title}</h3>
    </div>
    <div className="client-contract-terms">{agreement.content}</div>
    {signed ? <div className="client-contract-receipt" role="status">
      <CircleCheck aria-hidden="true" size={24} />
      <strong>Signed by {signed.signedBy}</strong>
      <p>Verified by email on {new Date(signed.signedAt).toLocaleString('en-IN', { dateStyle:'medium', timeStyle:'short' })}.</p>
      <p>{agreement.consent}</p>
    </div> : <form onSubmit={event => { event.preventDefault(); if (consent && name.trim() && code.length === 6) request('sign'); }}>
      <strong><ShieldCheck size={20} aria-hidden="true" /> Verify your signature</strong>
      <p>We’ll send a six-digit code to {agreement.emailHint}. If this address looks wrong, contact the studio.</p>
      <button className="cp-button secondary" type="button" onClick={() => request('code')} disabled={!!busy || wait > 0}>
        <Mail size={17} aria-hidden="true" />
        {busy === 'code' ? 'Sending…' : wait > 0 ? 'Resend in ' + wait + 's' : sent ? 'Resend code' : 'Email my code'}
      </button>
      {sent && <p role="status">Check your inbox. Only the latest code works, for 10 minutes.</p>}
      <label>Full name
        <input autoComplete="name" maxLength={120} required disabled={!!busy} value={name} onChange={e => setName(e.target.value)} />
      </label>
      <label>Email verification code
        <input className="client-contract-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}"
          required disabled={!!busy} value={code} onChange={e => setCode(e.target.value.replace(/[^0-9]/g,''))} />
      </label>
      <label className="client-contract-consent">
        <input type="checkbox" required checked={consent} disabled={!!busy} onChange={e => setConsent(e.target.checked)} />
        <span>{agreement.consent}</span>
      </label>
      {warning && <p role="alert">{warning}</p>}
      <button type="submit" className="cp-button" disabled={!!busy || !name.trim() || !consent || code.length !== 6}>
        {busy === 'sign' ? 'Signing…' : 'Sign contract'}
      </button>
    </form>}
    <button type="button" className="cp-button secondary" onClick={copy}><Download size={17} aria-hidden="true" />
      {signed ? 'Download signed copy' : 'Download terms'}
    </button>
  </article>;
}
