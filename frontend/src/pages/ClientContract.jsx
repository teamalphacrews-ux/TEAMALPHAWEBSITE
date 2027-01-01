import { useEffect, useState } from 'react';
import { CircleCheck, Download, Mail, MessageCircle, ShieldCheck } from 'lucide-react';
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
  const whatsapp = agreement.whatsappVerification === true;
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
        ...(step === 'code' && whatsapp ? { requestWhatsApp: true, name: name.trim(), consent } : {}),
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
      <p>Verified by {whatsapp ? 'WhatsApp' : 'email'} on {new Date(signed.signedAt).toLocaleString('en-IN', { dateStyle:'medium', timeStyle:'short' })}.</p>
      <p>{agreement.consent}</p>
    </div> : <form onSubmit={event => { event.preventDefault(); if (consent && name.trim() && code.length === 6) request('sign'); }}>
      <strong><ShieldCheck size={20} aria-hidden="true" /> Verify your signature</strong>
      <p>{whatsapp ? 'Request a six-digit WhatsApp code at the number on file with the studio. Use the same name when signing. Never share your code.' :
        'We’ll send a six-digit code to ' + agreement.emailHint + '. If this address looks wrong, contact the studio.'}</p>
      <label>Full name
        <input autoComplete="name" maxLength={120} required disabled={!!busy} value={name} onChange={e => {
          if (whatsapp && e.target.value.trim() !== name.trim()) { setCode(''); setSent(false); }
          setName(e.target.value);
        }} />
      </label>
      <label className="client-contract-consent">
        <input type="checkbox" required checked={consent} disabled={!!busy} onChange={e => setConsent(e.target.checked)} />
        <span>{agreement.consent}</span>
      </label>
      <button className="cp-button secondary" type="button" onClick={() => request('code')}
        disabled={!!busy || wait > 0 || (whatsapp && (!consent || !name.trim()))}>
        {whatsapp ? <MessageCircle size={17} aria-hidden="true" /> : <Mail size={17} aria-hidden="true" />}
        {busy === 'code' ? 'Sending…' : wait > 0 ? 'Resend in ' + wait + 's' : sent ? 'Resend code' : whatsapp ? 'Send code by WhatsApp' : 'Email my code'}
      </button>
      {whatsapp && !sent && !busy && name.trim() && consent &&
        <button type="button" className="cp-button secondary" onClick={() => setSent(true)}>I already have a code</button>}
      {sent && <p role="status">{whatsapp ? 'Use the latest WhatsApp code within five minutes of requesting it.' :
        'Check your inbox. Only the latest code works, for 10 minutes.'}</p>}
      {(!whatsapp || sent) && <label>{whatsapp ? 'WhatsApp' : 'Email'} verification code
        <input className="client-contract-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}"
          required disabled={!!busy} value={code} onChange={e => setCode(e.target.value.replace(/[^0-9]/g,''))} />
      </label>}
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
