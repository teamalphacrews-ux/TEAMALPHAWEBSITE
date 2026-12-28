import { useRef, useState } from 'react';
import { ChevronDown, Plus, UsersRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import StudioButton from '../common/StudioButton';
import { workspaceRequest, useWorkspaceData, recordError, rupees } from '../operations/workspaceData';
import { WorkspaceError, WorkspaceField } from '../operations/WorkspaceUI';
import { FinanceDialog } from './FinanceDialogs';

const money = amount => rupees(amount / 100);
const amountInPaise = value => /^\d+(\.\d{1,2})?$/.test(value) ? Math.round(Number(value) * 100) : 0;
const terms = [{ value: 'flat', label: 'Flat fee' }, { value: 'day', label: 'Per day' }, { value: 'hour', label: 'Per hour' }];
const balance = fee => fee.units * fee.ratePaise - fee.paidPaise;
const heading = fee => [fee.project, fee.event, fee.name].filter(Boolean).join(' · ');

function FeeDialog({ row, projects, projectSource, recordDate, today, onSubmit, ...props }) {
  const fee = row?.crewFee;
  const lookup = useWorkspaceData([fee ? null : '/api/studio/finance/crew']);
  const [form, setForm] = useState({ projectId: '', eventId: '', memberId: '', unit: fee?.unit || 'flat',
    units: fee?.units || 1, rate: fee ? String(fee.ratePaise / 100) : '', dueDate: fee?.dueDate || today });
  const change = (name, value) => setForm(current => ({
    ...current, [name]: value, ...(name === 'projectId' && { eventId: '', memberId: '' }),
    ...(name === 'eventId' && { memberId: '' }), ...(name === 'unit' && value === 'flat' && { units: 1 }),
  }));
  const { members = [], events = [] } = lookup.data[0] || {};
  const jobs = projects.filter(job => job.status !== 'Archived');
  const linked = events.filter(event => event.studioProjectId === form.projectId);
  const selection = linked.find(event => event._id === form.eventId);
  const crew = members.filter(member => !selection || selection.teamMembers?.includes(member.name));
  const fields = { unit: form.unit, units: Number(form.units), ratePaise: amountInPaise(form.rate), dueDate: form.dueDate };
  const total = fields.ratePaise * fields.units;
  const ready = fields.ratePaise > 0 && Number.isSafeInteger(fields.units) && fields.units > 0 &&
    fields.units <= 10000 && total <= 1e11 && fields.dueDate && (fee || (form.projectId && form.memberId));
  return <FinanceDialog {...props} title={fee ? 'Edit crew fee' : 'Add crew fee'} description={fee && heading(fee)}
    submitLabel={fee ? 'Save changes' : 'Save fee'} disabled={!ready} onSubmit={event => {
      if (!ready) return;
      const scope = fee ? { revision: fee.revision } : { projectId: form.projectId, eventId: form.eventId || null, memberId: form.memberId };
      onSubmit({ ...fields, ...scope, verified: new FormData(event.currentTarget).has('verified') });
    }}>
    {!fee && <>
      <WorkspaceError error={lookup.error} retry={lookup.reload} />
      <WorkspaceError error={projectSource.error} retry={projectSource.reload} />
      {lookup.loading || projectSource.loading ? <p role="status">Loading projects and crew…</p>
        : !jobs.length ? <p><Link to="/admin/projects">Create a project</Link> before adding a fee.</p>
          : !members.length ? <p><Link to="/admin/crew">Add an active crew member</Link> before recording rates.</p> : null}
      <WorkspaceField name="projectId" label="Project" value={form.projectId} onChange={change} required
        options={[{ value: '', label: 'Choose a project' }, ...jobs.map(job => ({ value: job._id, label: job.name }))]} />
      {linked.length > 0 && <WorkspaceField name="eventId" label="Event" value={form.eventId} onChange={change}
        options={[{ value: '', label: 'Whole project' }, ...linked.map(event => ({ value: event._id,
          label: event.title + ' · ' + recordDate(event.startDate || event.start) }))]} />}
      <WorkspaceField name="memberId" label="Crew member" value={form.memberId} onChange={change} required
        options={[{ value: '', label: 'Choose a crew member' }, ...crew.map(member => ({ value: member._id,
          label: [member.name, member.specialty?.toLowerCase()].filter(Boolean).join(' · ') }))]} />
      {selection && !crew.length && <p role="status">Assign an active crew member in <Link to="/admin/calendar">Calendar</Link> first.</p>}
    </>}
    <fieldset className="finance-dialog-fields" disabled={props.busy}>
      <legend className="sr-only">Rate and terms</legend>
      <WorkspaceField name="unit" label="Rate type" options={terms} value={form.unit} onChange={change} />
      <WorkspaceField name="rate" label="Rate (₹)" type="number" required min="0.01" max="1000000000"
        step="0.01" value={form.rate} onChange={change} />
      {form.unit !== 'flat' && <WorkspaceField name="units" label={form.unit === 'day' ? 'Days' : 'Hours'} type="number"
        min="1" max="10000" step="1" required value={form.units} onChange={change} />}
      <WorkspaceField name="dueDate" wide={form.unit === 'flat'} label="Due date" type="date" required value={form.dueDate} onChange={change} />
    </fieldset>
    {ready && <label className="payment-check-confirm" key={JSON.stringify(form)}>
      <input type="checkbox" required name="verified" />
      <span>I checked the ledger. {money(total)} is the agreed fee and will appear once as a pending expense.</span>
    </label>}
  </FinanceDialog>;
}

function PayoutDialog({ row, today, onSubmit, ...props }) {
  const fee = row.crewFee;
  const due = balance(fee);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today);
  const amountPaise = amountInPaise(amount);
  const valid = amountPaise > 0 && amountPaise <= due && date && date <= today;
  return <FinanceDialog {...props} title="Record crew payment" description={heading(fee)}
    submitLabel="Record payment" disabled={!valid} onSubmit={event => {
      if (valid) onSubmit({ amountPaise, date, revision: fee.revision, verified: new FormData(event.currentTarget).has('verified') });
    }}>
    <p>{money(fee.paidPaise)} paid · <strong>{money(due)} due</strong></p>
    <WorkspaceField name="amount" label="This payment (₹)" required type="number" step="0.01" min="0.01"
      max={due / 100} value={amount} onChange={(_, value) => setAmount(value)} />
    <WorkspaceField name="date" label="Paid on" type="date" required max={today} value={date} onChange={(_, value) => setDate(value)} />
    {valid && <label className="payment-check-confirm" key={amount + date}>
      <input type="checkbox" name="verified" required />
      <span>I already paid {money(amountPaise)} to {fee.name}. This leaves {money(due - amountPaise)} due.</span>
    </label>}
    <p className="studio-muted">This updates the expense ledger. No money is sent.</p>
  </FinanceDialog>;
}

export default function CrewPayments({ entries, projects, projectSource, canEdit, recordDate, today, reload }) {
  const [dialog, setDialog] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [all, setAll] = useState(false);
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(8);
  const lock = useRef(false);
  const fees = entries.filter(row => row.crewFee).sort((a, b) => a.crewFee.dueDate.localeCompare(b.crewFee.dueDate));
  if (!canEdit && !fees.length) return null;
  const open = fees.filter(row => row.status === 'Pending');
  const history = new Map();
  for (const entry of entries) {
    if (!entry.crewFeeId || entry.status !== 'Paid') continue;
    if (!history.has(entry.crewFeeId)) history.set(entry.crewFeeId, []);
    history.get(entry.crewFeeId).push(entry);
  }
  const outstanding = open.reduce((sum, row) => sum + balance(row.crewFee), 0);
  const showAll = all || !open.length;
  const rows = (showAll ? fees : open).filter(row => heading(row.crewFee).toLowerCase().includes(search.trim().toLowerCase()));
  const overdue = open.filter(row => row.crewFee.dueDate < today).length;
  const launch = (mode, row) => { setError(''); setDialog({ mode, row }); };
  const submit = async payload => {
    if (lock.current || !canEdit) return;
    lock.current = true;
    setBusy(true);
    setError('');
    const payout = dialog.mode === 'pay';
    try {
      const path = '/api/studio/finance/crew' + (dialog.row ? '/' + dialog.row._id : '') + (payout ? '/payments' : '');
      const result = await workspaceRequest(dialog.mode === 'edit' ? 'put' : 'post', path, payload);
      if (!result?.id) throw new Error('No fee confirmation');
      setDialog(null);
      toast.success(payout ? 'Crew payment recorded' : 'Crew fee saved');
      await reload();
    } catch (err) {
      if (err.response?.status === 409) {
        setDialog(null);
        toast.error(recordError(err));
        await reload();
      } else setError(recordError(err));
    } finally {
      setBusy(false);
      lock.current = false;
    }
  };
  const Dialog = dialog?.mode === 'pay' ? PayoutDialog : FeeDialog;
  return <details className="studio-card payment-checks crew-payments">
    <summary>
      <UsersRound size={19} aria-hidden="true" />
      <span><strong>Crew payments</strong><small>{fees.length
        ? money(outstanding) + ' due' + (overdue ? ' · ' + overdue + ' overdue' : '')
        : 'Track rates and fees by project or event'}</small></span>
      <ChevronDown size={17} aria-hidden="true" />
    </summary>
    <div className="payment-check-body">
      <div className="payment-check-intro">
        {fees.length > 0 ? <label className="crew-search"><span className="sr-only">Search crew fees</span>
          <input className="studio-input" type="search" placeholder="Crew, project or event" value={search}
            onChange={event => { setSearch(event.target.value); setLimit(8); }} /></label> :
          <p>Agree a fee, then record each payment here. Both update the same project cost.</p>}
        {open.length > 0 && open.length < fees.length && <StudioButton type="button" size="sm" onClick={() => {
          setAll(!all); setLimit(8);
        }}>{all ? 'Outstanding' : 'Show all'}</StudioButton>}
        {canEdit && <StudioButton type="button" size="sm" icon={Plus} aria-haspopup="dialog" onClick={() => launch('add')}>Add crew fee</StudioButton>}
      </div>
      {!rows.length && fees.length > 0 && <p role="status">No matching crew fees. Check your search or filter.</p>}
      <ul aria-label="Crew fees">
        {rows.slice(0, limit).map(row => {
          const fee = row.crewFee, due = balance(fee);
          const payments = history.get(row._id);
          return <li key={row._id}>
            <div className="payment-review-row">
              <div className="payment-job-name">
                <strong>{fee.name}</strong><small>{[fee.project, fee.event].filter(Boolean).join(' · ')}</small>
                <small>{fee.unit === 'flat' ? 'Flat fee' : money(fee.ratePaise) + ' × ' + fee.units + ' ' + fee.unit + (fee.units === 1 ? '' : 's')}
                  {' · '}{due ? (fee.dueDate < today ? 'Overdue since ' : 'Due ') + recordDate(fee.dueDate) : 'Settled'}</small>
              </div>
              <dl className="payment-check-amounts">
                <div><dt>Agreed</dt><dd>{money(fee.ratePaise * fee.units)}</dd></div>
                <div><dt>Paid</dt><dd>{money(fee.paidPaise)}</dd></div>
                <div><dt>Due</dt><dd>{money(due)}</dd></div>
              </dl>
              {canEdit && due > 0 && <div className="crew-fee-actions">
                {!fee.paidPaise && <StudioButton size="sm" variant="ghost" aria-haspopup="dialog"
                  aria-label={'Edit fee for ' + fee.name} onClick={() => launch('edit', row)}>Edit</StudioButton>}
                <StudioButton size="sm" aria-haspopup="dialog" aria-label={'Record payment to ' + fee.name}
                  onClick={() => launch('pay', row)}>Record payment</StudioButton>
              </div>}
            </div>
            {payments?.length > 0 && <details className="crew-paid-history">
              <summary>Payment history ({payments.length})</summary>
              {payments.map(item => <small key={item._id}>{recordDate(item.date)} · {rupees(item.amount)}</small>)}
            </details>}
          </li>;
        })}
      </ul>
      {rows.length > limit && <StudioButton type="button" onClick={() => setLimit(limit + 8)}>Show more</StudioButton>}
    </div>
    {dialog && <Dialog row={dialog.row} today={today} busy={busy} error={error} projects={projects}
      projectSource={projectSource} recordDate={recordDate} onClose={() => setDialog(null)} onSubmit={submit} />}
  </details>;
}
