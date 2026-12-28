import { useId, useState } from 'react';
import { ArrowUpRight, ChevronDown, ListChecks, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import StudioButton from '../common/StudioButton';
import { rupees } from '../operations/workspaceData';
import './paymentChecks.css';

const money = paise => rupees(paise / 100);
const needsReview = row => Boolean(row.issue || row.mismatch || row.ledgerPaid < row.invoicePaid);
function ProjectMargin({ row, onExpense }) {
  const { paid, pending, tax, net, count, projectId } = row.margin;
  const revenue = row.total - tax;
  const margin = revenue > 0 && count ? (100 * net / revenue).toFixed(1) + '%' : '';
  return <div className="payment-job-costs">
    <div>
      {count ? <>
        <strong>Estimated contribution {money(net)}{margin && ' · ' + margin}</strong>
        <small>{money(revenue)} before tax − {money(paid)} paid costs − {money(pending)} pending costs</small>
        <small>Includes linked costs only. Studio overhead is excluded.</small>
      </> : <small>Record a project expense to see the estimated margin.</small>}
    </div>
    {onExpense && <StudioButton type="button" icon={Plus} size="sm" variant="ghost"
      aria-label={'Add project cost for ' + row.name} onClick={() => onExpense(projectId)}>Add cost</StudioButton>}
  </div>;
}

export default function PaymentChecks({ matches, onOpen, onExpense, invoiceState, query = '' }) {
  const id = useId();
  const [filter, setFilter] = useState('review');
  const [limit, setLimit] = useState(8);
  if (!matches.length) return null;
  const review = matches.filter(needsReview);
  const all = filter === 'all' || review.length === 0;
  const search = query.toLowerCase().trim();
  const rows = (all ? matches : review).filter(row =>
    [row.name, row.number].join(' ').toLowerCase().includes(search));
  return <details className="studio-card payment-checks">
    <summary>
      <ListChecks size={19} aria-hidden="true" />
      <span><strong id={id}>Payment checks</strong><small>
        {review.length ? review.length + ' to review' : 'All matched'} · {matches.length} linked {matches.length === 1 ? 'booking' : 'bookings'}
      </small></span>
      <ChevronDown size={17} aria-hidden="true" />
    </summary>
    <div className="payment-check-body">
      <div className="payment-check-intro">
        <p>Compare the same money across three records. Only count a transfer once.</p>
        {review.length > 0 && review.length < matches.length &&
          <StudioButton type="button" size="sm" onClick={() => { setFilter(all ? 'review' : 'all'); setLimit(8); }}>
            {all ? 'Needs review' : 'Show all'}
          </StudioButton>}
      </div>
      {!rows.length && <p role="status">No matching bookings. Clear the search or change the filter.</p>}
      <ul aria-labelledby={id}>
        {rows.slice(0, limit).map(row => <li key={row.bookingId}>
          <div className="payment-review-row">
            <div className="payment-job-name">
              <strong>{row.name}</strong>
              {row.invoiceId && <Link to={'/admin/invoices/' + encodeURIComponent(row.invoiceId)} state={invoiceState}>
                {row.number || 'Open invoice'}{row.draft && ' · Draft'} <ArrowUpRight size={13} aria-hidden="true" />
              </Link>}
            </div>
            {row.issue ? <p>{row.issue}</p> : <>
              <dl className="payment-check-amounts">
                <div><dt>Booking</dt><dd>{money(row.bookingPaid)}</dd></div>
                <div><dt>Invoice</dt><dd>{money(row.invoicePaid)}</dd></div>
                <div><dt>Linked income</dt><dd>{money(row.ledgerPaid)}</dd></div>
              </dl>
              {onOpen && (row.mismatch || row.ledgerPaid !== row.total) &&
                <StudioButton type="button" size="sm" aria-haspopup="dialog" onClick={() => onOpen(row)}
                  aria-label={'Review payments for ' + row.name}>{needsReview(row) ? 'Review' : 'Record payment'}</StudioButton>}
            </>}
          </div>
          {!row.issue && needsReview(row) && <small className="payment-check-note">
            {row.mismatch ? 'Received amounts differ. Check the transfer before sending a reminder.'
              : 'Check for existing income before adding a ledger receipt.'}
          </small>}
          {row.margin && <ProjectMargin row={row} onExpense={onExpense} />}
        </li>)}
      </ul>
      {rows.length > limit && <StudioButton type="button" onClick={() => setLimit(limit + 8)}>Show more</StudioButton>}
    </div>
  </details>;
}
