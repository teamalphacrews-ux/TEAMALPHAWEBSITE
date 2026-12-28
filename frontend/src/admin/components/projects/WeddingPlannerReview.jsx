import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { ConfirmedWeddingPlan, WeddingItinerary } from '../../../components/WeddingItinerary';
import StudioButton from '../common/StudioButton';
import StudioSelect from '../common/StudioSelect';
import { recordError, useWorkspaceData, workspaceRequest } from '../operations/workspaceData';

function Review({ path, onDecision }) {
  const {data:[current],loading,error,reload} = useWorkspaceData([path]);
  const [note,setNote] = useState('');
  const [pending,setPending] = useState('');
  const [warning,setWarning] = useState('');
  const [busy,setBusy] = useState(false);
  const reset = () => { setPending(''); setNote(''); setWarning(''); };
  const refresh = () => { reset(); return reload(); };
  if (loading) return <p role="status">Opening planner…</p>;
  if (error || !current) return <div className="sx-wedding">
    <p className="studio-muted">Use an active Smart Link for the primary client with matching email and project chat enabled.</p>
    {error && <p role="alert">{error}</p>}
    <div><StudioButton onClick={refresh}>Try again</StudioButton></div>
  </div>;
  const {plan, shared, target} = current;
  const decide = async action => {
    if (busy) return;
    setBusy(true);
    setWarning('');
    try {
      await workspaceRequest('post',path,{ action, note, revision:plan?.revision || 0, target, confirm:true });
      await Promise.all([refresh(),onDecision()]);
    } catch (err) { setWarning(recordError(err)); }
    finally { setBusy(false); }
  };
  return <div className="sx-wedding">
    <div className="sx-wedding-intro">
      <b role="status">{shared ? ({Planning:'Ready for your clients',Pending:'Awaiting your review',
        Approved:'Schedule confirmed','Changes requested':'Changes requested'})[plan.state] : 'Planner sharing is off'}</b>
      <StudioButton size="sm" icon={RefreshCw} disabled={busy} onClick={refresh}>Refresh planner</StudioButton>
    </div>
    {!shared && <p>Enable the planner to let anyone with this accepted quote’s Smart Link view the schedule and propose events, times, venues and photo priorities.</p>}
    {plan && <small>All times in {plan.zone}. Approval updates the shared plan only. Bookings, contracts and calendar entries stay unchanged.</small>}
    {plan?.note && <p className="sx-wedding-note">{plan.note}</p>}
    {plan?.proposal.length > 0 && <WeddingItinerary events={plan.proposal} heading="Proposed schedule"/>}
    {plan && <ConfirmedWeddingPlan plan={plan}/>}
    {warning && <p role="alert">{warning}</p>}
    {pending ? <div className="sx-wedding-decision">
      {pending === 'return' ?
        <label className="studio-field"><span>Changes for your clients</span>
          <textarea className="studio-input" value={note} rows={3} maxLength={500}
            onChange={e => setNote(e.target.value)} placeholder="Which timing, venue or shot needs updating?"/>
        </label> :
        <p>{pending === 'enable' ? 'Share this planner with everyone who has this Smart Link?'
          : pending === 'pause' ? 'Hide the planner from your clients? The studio will keep this schedule.'
          : 'Confirm all proposed events and replace the previous approved schedule on this Smart Link?'}</p>}
      <div className="sx-wedding-actions">
        <StudioButton variant="primary" loading={busy} disabled={pending === 'return' && !note.trim()} onClick={() => decide(pending)}>
          {({ return:'Share feedback', approve:'Confirm approval', enable:'Share planner', pause:'Hide planner' })[pending]}
        </StudioButton>
        <StudioButton disabled={busy} onClick={reset}>Cancel</StudioButton>
      </div>
    </div> : <div className="sx-wedding-actions">
      {shared && plan.state === 'Pending' && <>
        <StudioButton variant="primary" onClick={() => setPending('approve')}>Approve schedule</StudioButton>
        <StudioButton onClick={() => setPending('return')}>Request changes</StudioButton>
      </>}
      <StudioButton onClick={() => setPending(shared ? 'pause' : 'enable')}>{shared ? 'Pause sharing' : 'Enable planner'}</StudioButton>
    </div>}
  </div>;
}

export default function WeddingPlannerReview({ project, quotes, pending = [], onDecision }) {
  const [selected,setSelected] = useState(pending[0] || '');
  const quoteId = quotes.find(row => row._id === selected)?._id || quotes[0]?._id;
  return <div className="sx-wedding">
    {quotes.length > 1 ? <label className="studio-field"><span>Accepted quotation</span>
      <StudioSelect value={quoteId} onChange={event => setSelected(event.target.value)}>
        {quotes.map(row => <option key={row._id} value={row._id}>{row.documentNumber + ' · ' + row.title + (pending.includes(row._id) ? ' · Review needed' : '')}</option>)}
      </StudioSelect>
    </label> : <b>{quotes[0]?.documentNumber} · {quotes[0]?.title}</b>}
    {quoteId && <Review key={quoteId} onDecision={onDecision} path={'/api/studio-projects/' + project._id + '/planner/' + quoteId}/>}
  </div>;
}
