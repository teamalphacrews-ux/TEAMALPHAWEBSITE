import { useState } from 'react';
import { Plus, Send } from 'lucide-react';
import axios from 'axios';
import { ConfirmedWeddingPlan, WeddingItinerary } from '../components/WeddingItinerary';
import { chronological } from '../utils/weddingPlanner';
import './clientContract.css';

const blank = date => ({ title:'', date:date || '', start:'', end:'', overnight:false, venue:'', shots:'' });
function EventEditor({ current, save, cancel, remove }) {
  const [row, setRow] = useState(current);
  const [warning,setWarning] = useState('');
  const input = field => ({
    required:true, value:row[field], onChange:event => setRow({...row,[field]:event.target.value}),
  });
  function finish(event) {
    event.preventDefault();
    if (!row.title.trim() || !row.venue.trim()) return setWarning('Add the event name and venue.');
    if (row.overnight ? row.end >= row.start : row.end <= row.start)
      return setWarning('Check the end time. Choose “Ends next day” if this event crosses midnight.');
    save({ ...row,title:row.title.trim(),venue:row.venue.trim(),shots:row.shots.trim() });
  }
  return <form onSubmit={finish} className="sx-wedding-editor">
    <label>Event name<input {...input('title')} maxLength={80} placeholder="Sangeet"/></label>
    <label>Date<input {...input('date')} type="date" min="2000-01-01" max="2099-12-31"/></label>
    <div className="sx-wedding-fields">
      <label>Starts<input {...input('start')} type="time"/></label>
      <label>Ends<input {...input('end')} type="time"/></label>
    </div>
    <label className="client-contract-consent"><input type="checkbox" checked={row.overnight}
      onChange={e => setRow({...row,overnight:e.target.checked})}/>Ends next day</label>
    <label>Venue<input {...input('venue')} maxLength={200} placeholder="Orchid Hall, east entrance"/></label>
    <label>Must-have photos (optional)<textarea {...input('shots')} required={false} rows={3}
      maxLength={600} placeholder="Which people and moments matter most?"/></label>
    {warning && <p role="alert">{warning}</p>}
    <div className="sx-wedding-actions">
      <button type="submit" className="cp-button">{remove ? 'Save changes' : 'Add to plan'}</button>
      <button type="button" className="cp-button secondary" onClick={cancel}>Cancel</button>
      {remove && <button type="button" className="cp-button secondary" onClick={remove}>Remove event</button>}
    </div>
  </form>;
}

export default function ClientWeddingPlanner({ plan, endpoint, onSaved, refresh }) {
  const [draft,setDraft] = useState(null);
  const [index,setIndex] = useState(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const stale = draft && draft.revision !== plan.revision;
  const events = draft?.events || (plan.proposal.length ? plan.proposal : plan.confirmed);
  const edit = i => {
    setDraft({ events,revision:plan.revision });
    setIndex(i);
    setError('');
  };
  const endEditing = () => { setDraft(null); setIndex(null); setError(''); };
  const update = row => {
    const next = [...events];
    if (row) next[index] = row;
    else next.splice(index,1);
    setDraft({...draft,events:chronological(next)});
    setIndex(null);
  };
  async function submit() {
    if (busy || stale || !draft || !events.length) return;
    setBusy(true);
    setError('');
    try {
      const { data } = await axios.post(endpoint + '/planner',{ ...draft,confirm:true });
      endEditing();
      onSaved(data);
    } catch (err) {
      setError(err.response?.data?.error || 'Unable to submit the schedule. Please check the latest plan and try again.');
      if ([403,404,409].includes(err.response?.status)) refresh();
    } finally { setBusy(false); }
  }
  const status = { Planning:'Plan your wedding days', Pending:'Waiting for studio approval',
    Approved:'Approved by your studio', 'Changes requested':'Your studio requested changes' };
  return <div className="client-contract sx-wedding">
    <div className="sx-wedding-intro">
      <b role="status">{draft ? 'Unsaved plan' : status[plan.state]}</b>
      <small className="sx-wedding-timezone">{plan.zone}</small>
    </div>
    {plan.note && <p className="sx-wedding-note">{plan.note}</p>}
    {!draft && !events.length && <p>Add each ceremony, its venue and the moments you want photographed. Send the schedule together for approval.</p>}
    <p className="sx-wedding-explain">Anyone with this Smart Link can view the planner and suggest changes. Your last approved schedule stays in place until the studio approves a new one.</p>
    {stale && <p role="alert">Someone updated this plan. Review your unsaved details before returning to the latest version.</p>}
    {index !== null ? <EventEditor current={events[index] || blank(events.at(-1)?.date)}
      save={update} cancel={() => setIndex(null)} remove={events[index] ? () => update(null) : null}/>
      : <>
        {events.length > 0 && (draft || plan.proposal.length > 0) && <WeddingItinerary events={events}
          heading={draft ? 'Review your plan' : 'Proposed schedule'} edit={busy || stale ? null : edit}/>}
        {error && <p role="alert">{error}</p>}
        <div className="sx-wedding-actions">
          {!draft && plan.state === 'Approved' ?
            <button type="button" className="cp-button secondary" onClick={() => setDraft({events,revision:plan.revision})}>Suggest changes</button>
            : !stale && events.length < 20 && <button type="button" className="cp-button secondary" disabled={busy} onClick={() => edit(events.length)}>
              <Plus size={16} aria-hidden="true"/>Add event</button>}
          {draft && !stale && events.length > 0 &&
            <button type="button" className="cp-button" disabled={busy} onClick={submit}><Send size={16} aria-hidden="true"/>
              {busy ? 'Sending…' : 'Send for approval'}</button>}
          {draft && <button type="button" className="cp-button secondary" disabled={busy} onClick={endEditing}>
            {stale ? 'Discard draft and review latest' : 'Discard draft'}</button>}
        </div>
      </>}
    {(!draft || plan.proposal.length > 0) && <ConfirmedWeddingPlan plan={plan} client/>}
  </div>;
}
