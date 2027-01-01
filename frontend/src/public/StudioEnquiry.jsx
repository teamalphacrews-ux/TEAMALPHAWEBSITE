import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, Send } from 'lucide-react';
import { newRecordCreationKey } from '../utils/recordCreationKey';
import API from '../utils/apiConfig';
import './studioEnquiry.css';

async function formRequest(token, options) {
  const response = await fetch(API + '/api/enquiry-forms/' + encodeURIComponent(token),
    { ...options, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  return data;
}

function Enquiry({ token }) {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const [whatsapp, setWhatsapp] = useState(false);
  const [requestId] = useState(() => newRecordCreationKey());
  const shoot = useRef({});
  const title = useRef(null);
  const warning = useRef(null);
  useEffect(() => {
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      ctl.abort();
      setError('The connection timed out. Check your connection and refresh.');
    }, 15000);
    formRequest(token, { signal: ctl.signal }).then(data => {
      if (!ctl.signal.aborted && typeof data?.studio === 'string') setInfo(data);
      else if (!ctl.signal.aborted) setError('The form is unavailable. Contact the studio directly.');
    }).catch(e => {
      if (!ctl.signal.aborted) setError(e.status === 404 ? 'This form is closed. Contact the studio directly.' : 'The form could not load. Please check your connection and refresh.');
    }).finally(() => clearTimeout(timer));
    return () => { clearTimeout(timer); ctl.abort(); };
  }, [token]);
  useEffect(() => {
    if (error) warning.current?.focus();
    else if (info) title.current?.focus();
  }, [step, error, info]);
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    if (step === 1) { shoot.current = fields; setStep(2); return; }
    const data = { ...shoot.current, ...fields };
    setBusy(true);
    setError('');
    try {
      const result = await formRequest(token, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify({ ...data, contactConsent: data.contactConsent === 'on', whatsapp, whatsappScope: 'booking-v3', requestId }) });
      if (result.received !== true) throw new Error();
      setStep(3);
    } catch (e) {
      setError(e.status && e.status < 500 && e.message ? e.message : 'We could not confirm receipt. Check your connection and retry with the same details.');
    } finally { setBusy(false); }
  }
  const alert = error && <p tabIndex={-1} role="alert" className="sx-intake-error" ref={warning}>{error}</p>;
  return <main className="sx-intake" aria-label="Photography enquiry">
    {!info ? (alert || <p role="status">Opening the enquiry form…</p>) :
      <article>
        <header>
          <strong>{info.studio}</strong>
          <h1 tabIndex={-1} ref={title}>{step === 1 ? 'Tell us about your shoot' : step === 2 ? 'How can we reach you?' : 'Enquiry received'}</h1>
          <p>{step === 1 ? 'Share what you have in mind. You can leave the date open.' :
            step === 2 ? 'We’ll use these details to follow up about your shoot.' :
            'Thank you for getting in touch. We’ll check availability before confirming a booking.'}</p>
        </header>
        {step === 3 ? <div className="sx-intake-success" role="status"><Check size={22} />Sent to {info.studio}</div> :
          <form onSubmit={submit}>
            <div className="sx-intake-progress" aria-label={'Step ' + step + ' of 2'}>
              <span aria-current={step === 1 ? 'step' : undefined}>1 · Shoot details</span>
              <span aria-current={step === 2 ? 'step' : undefined}>2 · Contact</span>
            </div>
            <fieldset hidden={step !== 1} disabled={busy || step !== 1}>
              <legend>Shoot details</legend>
              <label>Type of shoot
                <select name="eventType" defaultValue="" required={step === 1}>
                  <option value="" disabled>Choose a shoot</option>
                  {['Wedding', 'Pre-wedding', 'Engagement', 'Family portraits', 'Brand shoot', 'Other'].map(value => <option key={value}>{value}</option>)}
                </select>
              </label>
              <label>Event date <small>Optional</small><input type="date" name="eventDate" min={info.today} /></label>
              <label>City or venue <small>Optional</small><input name="eventLocation" maxLength={180} placeholder="Where is the shoot?" /></label>
              <label>Budget <small>Optional</small><input name="budget" maxLength={60} placeholder="e.g. ₹1,50,000" /></label>
              <label className="wide">What would you like us to capture? <small>Optional</small>
                <textarea rows={4} name="remarks" maxLength={1600} placeholder="Tell us about your plans, the moments that matter and any photo, film or album requests." />
              </label>
            </fieldset>
            <fieldset hidden={step !== 2} disabled={busy || step !== 2}>
              <legend>Contact information</legend>
              <label className="wide">Your name<input name="name" autoComplete="name" maxLength={100} required={step === 2} /></label>
              <label className="wide">Email address<input type="email" name="email" autoComplete="email" maxLength={254} required={step === 2} /></label>
              <label>Phone {!whatsapp && <small>Optional</small>}<input type="tel" name="phone" autoComplete="tel" maxLength={35} placeholder="+91" required={step === 2 && whatsapp} /></label>
              <label>How did you find us?
                <select name="source" defaultValue=""><option value="">Choose if you like</option>
                  {['Instagram', 'WhatsApp', 'Website', 'Google', 'Referral', 'Other'].map(value => <option key={value}>{value}</option>)}
                </select>
              </label>
              <input type="hidden" name="website" value="" />
              <label className="wide sx-permit"><input type="checkbox" name="contactConsent" required={step === 2} />I agree to the studio storing my details and contacting me about this enquiry.</label>
              {info.whatsapp && <label className="wide sx-permit"><input type="checkbox" checked={whatsapp} onChange={e => setWhatsapp(e.target.checked)} />Send me WhatsApp updates and reminders from {info.studio} about my enquiry, quotes, booking and project link, upcoming events, invoices, payments and deliveries. I can reply STOP at any time.</label>}
            </fieldset>
            {alert}
            <div className="sx-intake-actions">
              {step === 2 && <button type="button" disabled={busy} onClick={() => { setError(''); setStep(1); }}><ArrowLeft size={17} />Back</button>}
              <button type="submit" disabled={busy}>{step === 1 ? <>Continue<ArrowRight size={18} /></> : busy ? 'Sending…' : <>Send enquiry<Send size={17} /></>}</button>
            </div>
          </form>}
      </article>}
    <footer>Powered by Studio X OS</footer>
  </main>;
}
export default function StudioEnquiry() {
  const { token } = useParams();
  return <Enquiry key={token} token={token} />;
}
