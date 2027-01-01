import { useState } from 'react';
import { saasRequest } from './api';
import './ownerFeedback.css';

const prompts = [
  ['challenge', 'What was difficult before?'],
  ['change', 'What did you change in Studio X OS?'],
  ['outcome', 'What happened afterwards?'],
];
const blank = { rating: '', message: '', publicSharing: false, caseStudyContact: false, story: undefined };
const visibility = {
  private: 'Saved privately.',
  pending: 'Saved for review. Nothing publishes automatically.',
  approved: 'Reviewed and approved for sharing. Nothing publishes automatically.',
  declined: 'Reviewed. Your feedback will stay private.',
};

export default function OwnerFeedback({ studioId, token, frozen }) {
  const [saved, setSaved] = useState(null);
  const [draft, setDraft] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function request(method, body) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const result = await saasRequest('/workspaces/' + studioId + '/feedback', { method, body, expectedToken: token });
      if (localStorage.getItem('token') !== token) throw new Error('Your studio changed. Reopen your workspace.');
      if (!Number.isSafeInteger(result.revision) || result.revision < 0 ||
          (result.feedback !== null && !Object.hasOwn(visibility, result.feedback?.status)))
        throw new Error('Could not verify your feedback. Reload to try again.');
      const item = result.feedback;
      setSaved(result);
      setDraft(item ? { rating: item.rating, message: item.message,
        publicSharing: item.publicSharing, caseStudyContact: item.caseStudyContact,
        story: item.story ? { ...item.story, share: true } : undefined } : blank);
      setNotice(method === 'DELETE' ? 'Feedback removed and both permissions withdrawn.' : item?.published ? 'Published anonymously. Editing this review removes it from the website until it is reviewed and published again.' : visibility[item?.status]);
    } catch (failure) {
      if ([401, 403, 409].includes(failure.status) || localStorage.getItem('token') !== token) {
        setSaved(null);
        setDraft(blank);
      }
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  function change(values) {
    setNotice('');
    setDraft(current => ({ ...current, ...values }));
  }
  function submit(event) {
    event.preventDefault();
    if (!saved || frozen || !draft.rating || !draft.message.trim()) return;
    request('PUT', { revision: saved.revision, ...draft, rating: Number(draft.rating) });
  }

  return <details className="studio-card sx-owner-feedback"
    onToggle={event => { if (event.currentTarget.open && !saved && !busy) request('GET'); }}>
    <summary>Share feedback about Studio X OS</summary>
    <p>Optional and private by default. Leave out names, contact details and client information.</p>
    {busy && !saved && <p role="status">Loading feedback…</p>}
    {error && <div role="alert"><p>{error}</p>
      <button type="button" className="studio-button" disabled={busy} onClick={() => request('GET')}>Reload feedback</button>
    </div>}
    {saved && <form onSubmit={submit} autoComplete="off">
      {frozen && <p>While your account is frozen, you can still withdraw existing feedback.</p>}
      {(!frozen || saved.feedback) && <fieldset disabled={busy || frozen}>
        <label className="studio-field">Your experience
          <select className="studio-input" required value={draft.rating} onChange={event => change({ rating: event.target.value })}>
            <option value="">Choose a rating</option>
            {['Very poor', 'Poor', 'Fair', 'Good', 'Excellent'].map((title, index) =>
              <option key={title} value={index + 1}>{index + 1} – {title}</option>)}
          </select>
        </label>
        <label className="studio-field">What worked well or could be better?
          <textarea className="studio-input" rows={4} required maxLength={1000} value={draft.message}
            onChange={event => change({ message: event.target.value })} />
        </label>
        <label><input type="checkbox" checked={draft.publicSharing}
          onChange={event => change({ publicSharing: event.target.checked, story: event.target.checked ? draft.story : undefined })} />
          Studio X OS may share my rating and feedback publicly without my name after a team review.</label>
        {draft.publicSharing && <>
          <label><input type="checkbox" checked={Boolean(draft.story)} onChange={event => change({
            story: event.target.checked ? { share: true, challenge: '', change: '', outcome: '' } : undefined,
          })} />
            Include my anonymous case study below in this review. I agree it may be published with my rating and feedback.</label>
          {draft.story && prompts.map(([field, label]) => <label key={field} className="studio-field">{label}
            <input className="studio-input" type="text" maxLength={320} required value={draft.story[field]}
              onChange={event => change({ story: { ...draft.story, [field]: event.target.value } })} />
          </label>)}
        </>}
        <label><input type="checkbox" checked={draft.caseStudyContact}
          onChange={event => change({ caseStudyContact: event.target.checked })} />
          The team may contact me to ask about a case study. I’ll decide separately whether to take part.</label>
      </fieldset>}
      {saved.feedback && <p>Save changes to update your permissions. Withdrawing removes your feedback and both permissions.</p>}
      <div className="sx-feedback-actions">
        {!frozen && <button type="submit" className="studio-button primary"
          disabled={busy || !draft.rating || !draft.message.trim() || Boolean(draft.story && prompts.some(([key]) => !draft.story[key].trim()))}>{saved.feedback ? 'Save changes' : 'Send feedback'}</button>}
        {saved.feedback && <button type="button" className="studio-button" disabled={busy}
          onClick={() => request('DELETE', { revision: saved.revision })}>Withdraw feedback</button>}
      </div>
    </form>}
    {notice && <p role="status">{notice}</p>}
  </details>;
}
