import { Link } from 'react-router-dom';
import { ArrowUpRight, ReceiptText } from 'lucide-react';
import StudioButton from '../components/common/StudioButton';
import { WorkspaceActionMenu } from '../components/operations/WorkspaceActionMenu';
import { rupees } from '../components/operations/workspaceData';
import { remainingAmount } from '../components/studio/leadUtils';
import './financeRecords.css';

const statuses = { Pending: 'Mark pending', Paid: 'Mark paid', Cancelled: 'Mark cancelled' };
const standaloneDocumentStatus = ['Draft', 'Cancelled', 'Archived'];

function invoiceAmount(value, currency) {
  const code = /^[A-Z]{3}$/.test(currency || '') ? currency : 'INR';
  if (value == null || value === '' || !Number.isFinite(Number(value))) return '—';
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: code, maximumFractionDigits: 2 }).format(Number(value));
}

function RecordStatus({ label }) {
  return <span className="finance-record-status" data-tone={['Paid', 'Received'].includes(label) ? 'settled' : undefined}>{label}</span>;
}

function displayStatus(tab, row) {
  if (tab === 'bookings') return row.paymentStatus || 'Pending';
  if (tab === 'invoices') {
    if (standaloneDocumentStatus.includes(row.documentStatus)) return row.documentStatus;
    return row.paymentStatus || row.status || 'Pending';
  }
  return row.status || 'Pending';
}

function ExpenseActions({ row, canWrite, canDelete, openingReceipt, onEdit, onView, onRemove }) {
  const hasReceipt = row.receipt?.bytes > 0;
  if (row.managedExpense || (!canWrite && !canDelete)) {
    return hasReceipt && <StudioButton type="button" icon={ReceiptText} onClick={() => onView(row)}
      loading={openingReceipt === row._id} loadingLabel="Opening receipt" disabled={Boolean(openingReceipt)}>View receipt</StudioButton>;
  }
  return <WorkspaceActionMenu label="Expense options" ariaLabel={'Expense options for ' + (row.description || 'transaction')}>
    {canWrite && <button type="button" aria-haspopup="dialog" onClick={() => onEdit(row)}>Edit expense / receipt</button>}
    {hasReceipt && <button type="button" disabled={Boolean(openingReceipt)} onClick={() => onView(row)}>View receipt</button>}
    {canDelete && <button type="button" aria-haspopup="dialog" onClick={() => onRemove(row)}>Remove expense</button>}
  </WorkspaceActionMenu>;
}

export default function FinanceRecords({
  tab, rows, recordDate, invoiceBalance, invoiceFinanceState,
  canWriteBookings, canWriteInvoices, canWriteLedger, canDeleteLedger, openingReceipt, updatingInvoice,
  onRecordPayment, onInvoiceStatus, onEditLedger, paymentMatches, onMatch, onViewReceipt, onRemoveLedger,
}) {
  const ledger = tab === 'ledger';
  const invoices = tab === 'invoices';
  const bookings = tab === 'bookings';
  const showActions = bookings ? canWriteBookings : invoices
    ? canWriteInvoices && rows.some(row => !standaloneDocumentStatus.includes(row.documentStatus) || (onMatch && paymentMatches?.has(row._id)))
    : rows.some(row => row.type === 'expense' && (canWriteLedger || canDeleteLedger || row.receipt?.bytes > 0));
  const totalLabel = ledger ? 'Amount' : 'Total';
  const balanceLabel = ledger ? 'Date' : 'Balance';

  return <div className="finance-register-records" data-actions={showActions || undefined}>
    <div className="finance-record-columns" aria-hidden="true">
      <span>{ledger ? 'Transaction' : invoices ? 'Invoice and client' : 'Client'}</span>
      <div><span className="finance-record-money">{totalLabel}</span><span className={ledger ? undefined : 'finance-record-money'}>{balanceLabel}</span><span>Status</span></div>
      {showActions && <span>Actions</span>}
    </div>
    <ul className="finance-record-list" role="list" aria-label={ledger ? 'Ledger transactions' : invoices ? 'Client invoices' : 'Booking payments'}>
      {rows.map(row => {
        const name = ledger ? row.crewFee?.name || row.description || 'Transaction' : invoices ? row.clientName || 'Client to be confirmed' : row.name || 'Client to be confirmed';
        const number = invoices ? row.invoiceNumber || row.documentNumber : '';
        const day = invoices ? row.invoiceDate : row.eventDate;
        const description = ledger
          ? [row.type === 'expense' ? 'Expense' : 'Income', row.category, row.crewFee?.project, row.crewFee?.event, row.matchedReceipt && 'Matched'].filter(Boolean).join(' · ')
          : [number, day && recordDate(day), invoices && row.title].filter(Boolean).join(' · ');
        const status = displayStatus(tab, row);
        const total = ledger ? rupees(row.amount) : invoices ? invoiceAmount(row.total, row.currency) : rupees(row.totalAmount);
        const balance = ledger ? recordDate(row.date) : invoices
          ? standaloneDocumentStatus.includes(row.documentStatus) || row.status === 'Cancelled' ? '—' : invoiceAmount(invoiceBalance(row), row.currency)
          : rupees(remainingAmount(row));
        const match = !ledger && onMatch && paymentMatches?.get(row._id);
        const canRecord = match && (match.mismatch || match.ledgerPaid !== match.total);
        const invoiceActions = invoices && canWriteInvoices && !standaloneDocumentStatus.includes(row.documentStatus);
        const bookingActions = bookings && canWriteBookings;
        const expenseActions = ledger && row.type === 'expense' && (canWriteLedger || canDeleteLedger || row.receipt?.bytes > 0);

        return <li className="finance-record" key={row._id} aria-busy={updatingInvoice === row._id || undefined}>
          <div className="finance-record-identity">
            {invoices ? <Link to={'/admin/invoices/' + encodeURIComponent(row._id)} state={invoiceFinanceState}
              aria-label={'Open invoice ' + (number ? number + ' for ' : 'for ') + name}>
              <span><strong>{name}</strong>{description && <small>{description}</small>}</span>
              <ArrowUpRight size={16} aria-hidden="true" />
            </Link> : <><strong>{name}</strong>{description && <small>{description}</small>}</>}
          </div>
          <dl className="finance-record-values">
            <div className="finance-record-money"><dt>{totalLabel}</dt><dd>{total}</dd></div>
            <div className={ledger ? undefined : 'finance-record-money finance-record-balance'}><dt>{balanceLabel}</dt><dd>{balance}</dd></div>
            <div><dt>Status</dt><dd><RecordStatus label={status} /></dd></div>
          </dl>
          {showActions && <div className="finance-record-actions">
            {canRecord && <StudioButton type="button" aria-label={'Match payment for ' + name} aria-haspopup="dialog"
              onClick={() => onMatch(match)}>{match.mismatch ? 'Review payment' : 'Record payment'}</StudioButton>}
            {!match && bookingActions && <StudioButton type="button" aria-label={'Record payment for ' + name} aria-haspopup="dialog" onClick={() => onRecordPayment(row)}>Record payment</StudioButton>}
            {!match && invoiceActions && <WorkspaceActionMenu label="Payment status" ariaLabel={'Change payment status for ' + name}
              disabled={Boolean(updatingInvoice)}>
              {Object.entries(statuses).filter(([value]) => value !== row.status).map(([value, label]) =>
                <button type="button" key={value} onClick={() => onInvoiceStatus(row, value)}>{label}</button>
              )}
            </WorkspaceActionMenu>}
            {expenseActions && <ExpenseActions row={row} canWrite={canWriteLedger} canDelete={canDeleteLedger}
              openingReceipt={openingReceipt} onEdit={onEditLedger} onView={onViewReceipt} onRemove={onRemoveLedger} />}
          </div>}
        </li>;
      })}
    </ul>
  </div>;
}
