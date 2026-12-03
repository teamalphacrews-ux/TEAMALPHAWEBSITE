import { useEffect, useId, useRef, useState } from 'react';
import StudioButton from '../common/StudioButton';
import { OperationsError, OperationsModal } from '../operations/OperationsUI';
import { WorkspaceError, WorkspaceField } from '../operations/WorkspaceUI';
import ReceiptCapture from './ReceiptCapture';
import './financeDialogs.css';

const maxAmount = 1000000000;
const transactionTypes = [
  { value: 'expense', label: 'Expense' },
  { value: 'income', label: 'Income' },
];

function FinanceDialog({ title, description, onClose, onSubmit, busy, error, submitLabel, loadingLabel = 'Saving…', cancelLabel = 'Cancel', destructive = false, children }) {
  const formId = useId();
  const feedback = useRef(null);

  useEffect(() => {
    if (error) feedback.current?.focus();
  }, [error]);

  return <OperationsModal title={title} description={description} className="finance-editor-dialog" onClose={onClose} busy={busy}
    footer={<>
      <StudioButton type="button" onClick={onClose} disabled={busy}>{cancelLabel}</StudioButton>
      <StudioButton type="submit" form={formId} variant={destructive ? 'destructive' : 'primary'} loading={busy} loadingLabel={loadingLabel}>{submitLabel}</StudioButton>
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
  const depositError = 'Deposit received must be at most the project value.';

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
        <span>Deposit received (₹) *</span>
        <input className="studio-input" name="depositAmount" type="number" min="0" max={maxAmount} step="0.01" required value={form.depositAmount ?? ''}
          aria-invalid={invalidDeposit || undefined} aria-describedby={invalidDeposit ? depositErrorId : undefined}
          onChange={event => onChange('depositAmount', event.target.value)} />
      </label>
      {invalidDeposit && <p className="workspace-wide finance-dialog-field-error" id={depositErrorId} role="alert">{depositError}</p>}
      <WorkspaceField wide label="Payment status" name="paymentStatus" value={form.paymentStatus}
        onChange={onChange} options={['Unpaid', 'Deposit Paid', 'Paid']} />
    </fieldset>
    <p className="studio-muted">This updates the booking record in Finance.</p>
  </FinanceDialog>;
}

export function RemoveExpenseDialog({ entry, busy, error, onClose, onSubmit }) {
  return <FinanceDialog title="Remove this expense?" onClose={onClose} onSubmit={onSubmit}
    busy={busy} error={error} destructive submitLabel="Remove expense" cancelLabel="Keep expense" loadingLabel="Removing expense">
    <p><strong>{entry.description}</strong> will move from the cash ledger to the Recovery bin.</p>
  </FinanceDialog>;
}
