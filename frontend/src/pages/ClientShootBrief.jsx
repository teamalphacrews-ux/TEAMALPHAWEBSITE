import { useState } from 'react';
import { CircleCheck, Send } from 'lucide-react';
import axios from 'axios';
import { messageRequestId } from '../utils/clientProjectData';
import { shootBrief } from '../utils/clientShootBrief';
import './clientContract.css';

const fields = [
  ['event', 'Event name', 80, 'Sangeet'],
  ['date', 'Event date', null, '', 'date'],
  ['venue', 'Venue and timing', 160, 'Ballroom entrance, 6 pm'],
  ['map', 'Map link', 400, 'https://maps.app.goo.gl/…', 'url'],
  ['contact', 'On-day contact', 100, 'Name and phone number'],
  ['moodboard', 'Reference board', 400, 'https://…', 'url'],
];

export default function ClientShootBrief({ endpoint, onSent }) {
  const [details, setDetails] = useState({});
  const [warning, setWarning] = useState('');
  const [busy, setBusy] = useState(false);
  const [requestId, setRequestId] = useState(messageRequestId);
  const [sent, setSent] = useState(false);
  const change = event => {
    setRequestId(messageRequestId());
    setDetails({ ...details, [event.target.name]: event.target.value });
  };
  const submit = async event => {
    event.preventDefault();
    if (busy) return;
    setWarning('');
    setBusy(true);
    try {
      const text = shootBrief(details);
      await axios.post(endpoint + '/messages', { text, requestId });
      setSent(true);
      setDetails({});
      setRequestId(messageRequestId());
      onSent();
    } catch (err) {
      setWarning(axios.isAxiosError(err) ? err.response?.data?.error ||
        'We could not confirm delivery. Check the studio conversation before retrying.' : err.message);
    } finally { setBusy(false); }
  };
  return <div className="client-contract client-shoot-brief">
    {sent ? <>
      <strong role="status"><CircleCheck aria-hidden="true" size={20} />Sent for studio review</strong>
      <p>Find the details in your studio conversation. Your original schedule stays in place until the studio confirms any changes.</p>
      <button type="button" className="cp-button secondary" onClick={() => setSent(false)}>Add another event</button>
    </> : <>
      <p>Share one event at a time. Fill in whichever details you have. The studio will review any changes to your schedule.</p>
      <form onSubmit={submit}>
        {fields.map(([key, label, limit, placeholder, type]) => <label key={key}>
          {label}{key === 'event' ? ' (required)' : ''}
          <input name={key} type={type || 'text'} maxLength={limit || undefined} required={key === 'event'}
            placeholder={placeholder} disabled={busy} value={details[key] || ''} onChange={change} />
        </label>)}
        <label>Shot list and requests
          <textarea rows={4} name="notes" maxLength={600} value={details.notes || ''} disabled={busy} onChange={change}
            placeholder="People, moments or details you’d love us to capture" />
        </label>
        <p>Anyone with this Smart Link can read the conversation. Share contact details only with permission.</p>
        {warning && <p role="alert">{warning}</p>}
        <button className="cp-button" type="submit" disabled={busy}>
          <Send aria-hidden="true" size={16} />{busy ? 'Sending…' : 'Send to studio'}
        </button>
      </form>
    </>}
  </div>;
}
