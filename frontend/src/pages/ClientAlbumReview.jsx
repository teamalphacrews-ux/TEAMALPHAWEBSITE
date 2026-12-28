import { useRef, useState } from 'react';
import axios from 'axios';
import { Send } from 'lucide-react';
import { messageRequestId } from '../utils/clientProjectData';
import './clientContract.css';

export default function ClientAlbumReview({ task, endpoint, onSent }) {
  const [choice, setChoice] = useState('');
  const [notes, setNotes] = useState('');
  const [feedback, setFeedback] = useState(null);
  const [warning, setWarning] = useState('');
  const [busy, setBusy] = useState(false);
  const requestId = useRef(null);
  const previous = feedback || task.feedback?.decision;
  function revise() {
    requestId.current = null;
    setWarning('');
  }
  async function submit(event) {
    event.preventDefault();
    if (busy || !choice) return;
    if (choice === 'changes' && !notes.trim()) return setWarning('Add the page number or describe the change.');
    setWarning(''); setBusy(true);
    requestId.current ||= messageRequestId();
    try {
      const { data } = await axios.post(endpoint + '/messages', {
        requestId: requestId.current, albumReview: { version: task.reviewVersion, decision: choice, notes },
      }, { timeout: 15000 });
      if (!data?._id) throw new Error();
      setFeedback(choice); setNotes(''); setChoice(''); revise();
      onSent();
    } catch (error) {
      setWarning(error.response?.data?.error || 'We could not confirm your feedback. Check project support before retrying.');
    } finally { setBusy(false); }
  }
  return <div className="client-contract">
    <form onSubmit={submit}>
      <strong>Album review · {task.reviewVersion.slice(0, 8)}</strong>
      {previous && <p role="status">{previous === 'approve' ? 'Layout approved' : 'Changes requested'} · Shared with the studio</p>}
      <p>Open the album above before replying. Everyone with this Smart Link can read your feedback in project support.</p>
      {['approve', 'changes'].map(value => <label key={value} className="client-contract-consent">
        <input type="radio" name={'review-' + task.id} disabled={busy} required checked={choice === value}
          onChange={() => { revise(); setChoice(value); }} />
        {value === 'approve' ? 'Approve this layout' : 'Request changes'}
      </label>)}
      {choice && <>
        <label>{choice === 'changes' ? 'Which pages should we change?' : 'Notes (optional)'}
          <textarea rows={3} maxLength={1200} required={choice === 'changes'} value={notes} disabled={busy}
            onChange={event => { revise(); setNotes(event.target.value); }} />
        </label>
        {warning && <p role="alert">{warning}</p>}
        <button type="submit" className="cp-button" disabled={busy}><Send size={16}/>{busy ? 'Sending…' : 'Send feedback'}</button>
      </>}
    </form>
  </div>;
}
