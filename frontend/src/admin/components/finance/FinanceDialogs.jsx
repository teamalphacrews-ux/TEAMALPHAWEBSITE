import { useEffect, useId, useRef, useState } from 'react';
import StudioButton from '../common/StudioButton';
import { OperationsError, OperationsModal } from '../operations/OperationsUI';
import { WorkspaceError, WorkspaceField } from '../operations/WorkspaceUI';
import { rupees } from '../operations/workspaceData';
import ReceiptCapture from './ReceiptCapture';
import './financeDialogs.css';

const maxAmount = 1000000000;
const transactionTypes = [
  { value: 'expense', label: 'Expense' },
  { value: 'income', label: 'Income' },
];

export function FinanceDialog({ title, description, onClose, onSubmit, busy, error, submitLabel, loadingLabel = 'Saving…', cancelLabel = 'Cancel', destructive = false, disabled = false, children }) {
  const formId = useId();
  const feedback = useRef(null);

  useEffect(() => {
    if (error) feedback.current?.focus();
  }, [error]);

  return <OperationsModal title={title} description={description} className="finance-editor-dialog" onClose={onClose} busy={busy}
    footer={<>
      <StudioButton type="button" onClick={onClose} disabled={busy}>{cancelLabel}</StudioButton>
      <StudioButton type="submit" form={formId} disabled={disabled} variant={destructive ? 'destructive' : 'primary'} loading={busy} loadingLabel={loadingLabel}>{submitLabel}</StudioButton>
    </>}>
    {error && <div className="finance-dialog-feedback" ref={feedback} tabIndex={-1}><WorkspaceError error={error} /></div>}
    <form id={formId} className="finance-dialog-form" onSubmit={event => {
      event.preventDefault();
      if (!busy) return onSubmit(event);
    }}>
      {children}
    </form>
  </OperationsModal>;
}

export function FinanceEntryDialog({ entry, form, onChange, onTypeChange, projects, canReadProjects = true, projectLookup, file, onFileChange, busy, error, onClose, onSubmit }) {
  const [preparing, setPreparing] = useState(false);
  const [validation, setValidation] = useState('');
  const isExpense = form.type === 'expense';
  const showProject = isExpense && canReadProjects;
  const inactive = busy || preparing;
  const projectId = form.studioProjectId || '';
  const options = [
    { value: '', label: 'Studio overhead' },
    ...(projectId && !projects.some(project => project._id === projectId) ? [{ value: projectId, label: 'Current linked project' }] : []),
    ...projects.map(project => ({ value: project._id, label: project.name })),
  ];
  const change = (name, value) => {
    setValidation('');
    onChange(name, value);
  };
  const submit = event => {
    if (!form.title?.trim() || !form.category?.trim()) {
      setValidation('Enter a description and category for this transaction.');
      return;
    }
    if (!/^\d+(\.\d{1,2})?$/.test(String(form.amount))) {
      setValidation('Enter an amount with up to two decimal places.');
      return;
    }
    onSubmit(event);
  };

  return <FinanceDialog title={entry ? 'Edit expense' : 'Record a transaction'} onClose={onClose} onSubmit={submit}
    busy={inactive} error={validation || error} submitLabel={entry ? 'Save expense' : 'Record transaction'}
    loadingLabel={preparing ? 'Preparing receipt photo' : 'Saving transaction'}>
    <fieldset className="finance-dialog-fields" disabled={inactive}>
      <legend className="sr-only">Transaction details</legend>
      {!entry && <WorkspaceField label="Transaction type" name="type" value={form.type} onChange={onTypeChange} options={transactionTypes} />}
      <WorkspaceField wide={Boolean(entry)} label="Status" name="status" value={form.status} onChange={change}
        options={isExpense ? ['Paid', 'Pending'] : ['Received', 'Pending']} />
      <label className="studio-field workspace-wide">
        <span>Description *</span>
        <input className="studio-input" required maxLength={300} value={form.title ?? ''} onChange={event => change('title', event.target.value)} />
      </label>
      <WorkspaceField label="Amount (₹)" name="amount" value={form.amount} onChange={change}
        type="number" min="0.01" max={maxAmount} step="0.01" required />
      <WorkspaceField label="Date" name="date" value={form.date} onChange={change} type="date" required />
      <label className={'studio-field' + (showProject ? '' : ' workspace-wide')}>
        <span>Category *</span>
        <input className="studio-input" required maxLength={80} value={form.category ?? ''} onChange={event => change('category', event.target.value)} />
      </label>
      {showProject && <WorkspaceField label="Project" name="studioProjectId" value={projectId} onChange={change} options={options} />}
      {showProject && projectLookup?.error && <div className="workspace-wide">
        <OperationsError onRetry={projectLookup.reload}>Project choices could not be loaded.</OperationsError>
      </div>}
      {showProject && projectLookup?.loading && <p className="workspace-wide studio-muted" role="status">Loading projects…</p>}
    </fieldset>
    {isExpense && <ReceiptCapture file={file} onChange={onFileChange} disabled={busy} onPreparingChange={setPreparing} existing={Boolean(entry?.receipt?.bytes)} />}
  </FinanceDialog>;
}

export function BookingPaymentDialog({ payment, form, onChange, busy, error, onClose, onSubmit }) {
  const depositErrorId = useId();
  const invalidDeposit = Number(form.depositAmount) > Number(form.totalAmount);
  const depositError = 'Total received cannot exceed the project value.';

  return <FinanceDialog title="Record booking payment" description={payment.name} onClose={onClose}
    busy={busy} error={error} submitLabel="Save payment"
    onSubmit={event => {
      if (invalidDeposit) event.currentTarget.elements.namedItem('depositAmount')?.focus();
      else return onSubmit(event);
    }}>
    <fieldset className="finance-dialog-fields" disabled={busy}>
      <legend className="sr-only">Booking amounts</legend>
      <WorkspaceField label="Project value (₹)" name="totalAmount" type="number" value={form.totalAmount}
        onChange={onChange} required min="0" max={maxAmount} step="0.01" />
      <label className="studio-field">
        <span>Total received to date (₹) *</span>
        <input className="studio-input" name="depositAmount" type="number" min="0" max={maxAmount} step="0.01" required value={form.depositAmount ?? ''}
          aria-invalid={invalidDeposit || undefined} aria-describedby={invalidDeposit ? depositErrorId : undefined}
          onChange={event => onChange('depositAmount', event.target.value)} />
      </label>
      {invalidDeposit && <p className="workspace-wide finance-dialog-field-error" id={depositErrorId} role="alert">{depositError}</p>}
      {!invalidDeposit && <p className="workspace-wide" role="status">
        {rupees((Math.round(Number(form.totalAmount) * 100) - Math.round(Number(form.depositAmount) * 100)) / 100)} remaining
      </p>}
    </fieldset>
    <p className="studio-muted">Only the booking will change. Include previous payments and exclude any requested advance you have yet to receive.</p>
  </FinanceDialog>;
}

export function RemoveExpenseDialog({ entry, busy, error, onClose, onSubmit }) {
  return <FinanceDialog title="Remove this expense?" onClose={onClose} onSubmit={onSubmit}
    busy={busy} error={error} destructive submitLabel="Remove expense" cancelLabel="Keep expense" loadingLabel="Removing expense">
    <p><strong>{entry.description}</strong> will move from the cash ledger to the Recovery bin.</p>
  </FinanceDialog>;
}

export function MatchPaymentDialog({ row, entries, today, busy, error, onClose, onSave }) {
  const floor = Math.max(row.bookingPaid, row.invoicePaid);
  const [received, setReceived] = useState(floor ? String(floor / 100) : '');
  const [ledger, setLedger] = useState('skip');
  const [entryId, setEntryId] = useState('');
  const [date, setDate] = useState(today);
  const paidPaise = Math.round(Number(received) * 100);
  const valid = Number.isSafeInteger(paidPaise) && paidPaise > 0 && paidPaise / 100 === Number(received)
    && paidPaise >= floor && paidPaise <= row.total;
  const difference = valid ? paidPaise - row.ledgerPaid : 0;
  const options = entries.filter(entry => entry.type === 'income' && entry.status === 'Received' && !entry.matchedReceipt &&
    (!entry.studioProjectId || entry.studioProjectId === row.projectId) && Math.round(entry.amount * 100) <= difference);
  const existing = options.find(entry => entry._id === entryId);
  const canSkip = paidPaise !== row.bookingPaid || paidPaise !== row.invoicePaid;
  const action = difference > 0 && (ledger !== 'link' || options.length) ? ledger : 'skip';
  const money = value => rupees(value / 100);
  const selected = action === 'link' && !existing ? '' : entryId;
  return <FinanceDialog title="Match payment" description={[row.name, row.number, row.draft && 'Draft invoice'].filter(Boolean).join(' · ')}
    busy={busy} error={error} onClose={onClose} submitLabel="Confirm payment"
    disabled={!valid || (action === 'link' && !existing) || (action === 'skip' && !canSkip)} onSubmit={event => {
      if (!valid || (action === 'link' && !existing) || (action === 'skip' && !canSkip)) return;
      const fields = new FormData(event.currentTarget);
      return onSave({ invoiceId: row.invoiceId, paidPaise, version: row.version, ledger: action,
        verified: fields.has('verified'),
        ...(action === 'link' && { entryId, entryUpdatedAt: existing.updatedAt }),
        ...(action === 'post' && { date, newReceipt: fields.has('newReceipt') }) });
    }}>
    <dl className="payment-check-amounts">
      <div><dt>Booking paid</dt><dd>{money(row.bookingPaid)}</dd></div>
      <div><dt>Invoice paid</dt><dd>{money(row.invoicePaid)}</dd></div>
      <div><dt>Linked income</dt><dd>{money(row.ledgerPaid)}</dd></div>
    </dl>
    <p className="studio-muted">Enter all payments received to date. Count each transfer once and exclude requested advances.</p>
    <label className="studio-field">
      <span>Total received to date (₹)</span>
      <input className="studio-input" type="number" min={Math.max(floor, 1) / 100} max={row.total / 100}
        step="0.01" inputMode="decimal" required value={received} onChange={event => setReceived(event.target.value)} />
    </label>
    {valid && <p role="status">{money(row.total - paidPaise)} left on {money(row.total)} after this update</p>}
    {difference > 0 && <>
      <WorkspaceField name="ledger" label="Cash ledger" value={action} required
        options={[{ value: 'skip', label: 'Leave the ledger unchanged' },
          ...(options.length ? [{ value: 'link', label: 'Match existing income' }] : []),
          { value: 'post', label: 'Add income of ' + money(difference) }]}
        onChange={(_, value) => setLedger(value)} />
      {action === 'skip' && !canSkip && <p className="studio-muted" role="status">The booking and invoice already agree. Match existing income or add a missing receipt.</p>}
      {action === 'link' && <WorkspaceField label="Existing ledger income" name="entry" required value={selected} onChange={(_, value) => setEntryId(value)}
        options={[{ value: '', label: 'Choose a receipt' }, ...options.map(entry => ({ value: entry._id,
          label: [rupees(entry.amount), String(entry.date || '').slice(0, 10), entry.description].filter(Boolean).join(' · ') }))]} />}
      {action === 'post' && <>
        <WorkspaceField name="date" label="Date received" type="date" value={date} onChange={(_, value) => setDate(value)} max={today} required />
        <label className="payment-check-confirm" key={difference}>
          <input name="newReceipt" type="checkbox" required />
          <span>I checked the ledger. This {money(difference)} has no previous income entry.</span>
        </label>
      </>}
    </>}
    {valid && (action !== 'skip' || canSkip) && <label className="payment-check-confirm" key={[paidPaise, action, selected, date].join('-')}>
      <input type="checkbox" name="verified" required />
      <span>I verified {money(paidPaise)} received in total. Apply it to the booking and {row.draft ? 'draft invoice' : 'invoice'}.</span>
    </label>}
  </FinanceDialog>;
}
