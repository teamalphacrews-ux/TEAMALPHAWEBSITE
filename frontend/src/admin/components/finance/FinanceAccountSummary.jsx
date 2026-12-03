import { ArrowUpRight } from 'lucide-react';
import { useId } from 'react';
import { Link } from 'react-router-dom';
import { rupees } from '../operations/workspaceData';
import './financeAccountOverview.css';

function FinanceTotal({ label, amount, loading, unavailable, action, note }) {
  return <div className="finance-summary-total">
    <dt>{label}</dt>
    <dd>
      {loading ? '…' : unavailable ? 'Unavailable' : action ? (
        <Link to={action} aria-label={`Review ${rupees(amount)} in invoice payments due now`}>
          {rupees(amount)} <ArrowUpRight size={15} aria-hidden="true" />
        </Link>
      ) : rupees(amount)}
      {note && !loading && !unavailable && <small>{note}</small>}
    </dd>
  </div>;
}

export default function FinanceAccountSummary({
  collections, expenseTotal, dueTotal, canViewBookings, canViewInvoices,
  loading, unavailable, invoicesLoading, invoicesUnavailable,
}) {
  const headingId = useId();
  return <section className="finance-balance-summary" aria-labelledby={headingId}>
    <h2 id={headingId}>Studio account</h2>
    <dl className="finance-summary-totals" aria-busy={loading || (canViewInvoices && invoicesLoading)}>
      {canViewBookings && <>
        <FinanceTotal label="Received on bookings" amount={collections.received} loading={loading} unavailable={unavailable} />
        <FinanceTotal label="Booking balances" amount={collections.remaining} loading={loading} unavailable={unavailable} />
      </>}
      <FinanceTotal label="Paid ledger expenses" amount={expenseTotal} loading={loading} unavailable={unavailable} />
      {canViewInvoices && <FinanceTotal label="Invoice payments due" amount={dueTotal} loading={invoicesLoading} unavailable={invoicesUnavailable}
        action="/admin/finance?view=due" note="Issued INR invoices due today or overdue" />}
    </dl>
  </section>;
}
