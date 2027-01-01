import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, ChevronDown, Download, Plus } from 'lucide-react';
import StudioButton from '../common/StudioButton';
import { WorkspaceEmpty } from '../operations/WorkspaceUI';
import { useAuth } from '../../../context/AuthContext';
import { canExportProfitability, exportProfitability } from './profitabilityExport';
import { rupees, workspaceRequest } from '../operations/workspaceData';
import { projectProfitability, projectTotals, unlinkedBookings } from './projectMargins';
import './projectProfitability.css';

const money = amount => amount == null ? '—' : rupees(amount / 100);
const filters = [
  ['All projects', () => true],
  ['Losses', row => row.contribution < 0],
  ['Missing costs', row => row.contribution === null],
  ['Check payments', row => row.review],
];

function Contribution({ row }) {
  const { contribution, beforeTax } = row;
  return <span className="project-profit-result" data-loss={contribution < 0 || undefined}>
    <small>Est. contribution</small>
    <strong>{money(contribution)}</strong>
    {contribution == null ? <small>Costs needed</small> : beforeTax > 0 &&
      <small>{(100 * contribution / beforeTax).toFixed(1)}% margin</small>}
  </span>;
}

function Comparison({ row, title }) {
  return <>
    <span>{title}</span>
    <span><small>Billed incl. tax</small><strong>{money(row.billed)}</strong></span>
    <span><small>Ledger receipts</small><strong>{money(row.received)}</strong></span>
    <span><small>Paid costs</small><strong>{money(row.paid)}</strong></span>
    <span><small>Pending costs</small><strong>{money(row.pending)}</strong></span>
    <Contribution row={row} />
  </>;
}

function Project({ row, position, recordDate, invoiceState, onExpense, onReview }) {
  const { name, date, match, costs, beforeTax, tax, cash, review } = row;
  const title = <>
    <strong>#{position} · {name}</strong>
    <small>{[date && recordDate(date), match.number].filter(Boolean).join(' · ')}</small>
    {review && <small className="project-profit-review">Check payments</small>}
  </>;
  return <details className="project-profit-row">
    <summary className="project-profit-grid">
      <Comparison row={row} title={title} />
      <ChevronDown aria-hidden="true" size={16} />
    </summary>
    <div className="project-profit-detail">
      <p>Billed before tax <strong>{money(beforeTax)}</strong> · Invoice tax {money(tax)} · Invoice balance {money(row.balance)} ·
        {' '}Cash after paid costs <strong>{money(cash)}</strong></p>
      {row.contribution !== null && !costs.length && <p>Expense details do not match the report totals. Refresh Finance to check the breakdown.</p>}
      {costs.length > 0 && <ul aria-label={'Expense categories for ' + name}>
        {costs.map(item => <li key={item.name}><strong>{item.name}</strong>
          <span>{money(item.paid)} paid · {money(item.pending)} pending</span></li>)}
      </ul>}
      {review && <p>Booking shows {money(match.bookingPaid)} received and the invoice shows {money(match.invoicePaid)}.
        Check these against the {money(match.ledgerPaid)} in linked ledger receipts.</p>}
      <div className="project-profit-actions">
        <Link className="studio-button" to={'/admin/invoices/' + encodeURIComponent(match.invoiceId)} state={invoiceState}
          aria-label={'Open invoice for ' + name}>Open invoice <ArrowUpRight size={15} aria-hidden="true" /></Link>
        {review && onReview && <StudioButton type="button" size="sm" onClick={() => onReview(match)}>Check payments</StudioButton>}
        {onExpense && <StudioButton type="button" size="sm" icon={Plus}
          onClick={() => onExpense(match.projectId)}>Add cost</StudioButton>}
      </div>
    </div>
  </details>;
}

function ExportReport({ rows }) {
  const { user, token } = useAuth();
  const [labels, setLabels] = useState(false);
  const [error, setError] = useState('');
  if (!token || !canExportProfitability(user)) return null;
  const download = async () => {
    setError('');
    try {
      await exportProfitability({ rows, user, token, includeLabels: labels,
        verifyOwner: () => workspaceRequest('get', '/api/auth/me') });
      setLabels(false);
    } catch (failure) {
      if (failure.name !== 'AbortError') setError('Export failed. Check your owner access and device storage, then refresh Finance.');
    }
  };
  return <div className="project-profit-export">
    <StudioButton type="button" size="sm" icon={Download} onClick={download}>
      Export CSV ({rows.length})
    </StudioButton>
    <label><input type="checkbox" checked={labels} onChange={event => setLabels(event.target.checked)} />
      Include project names and invoice numbers</label>
    {labels && rows.some(row => !row.projectName) &&
      <p>Unavailable project names will be blank in this file.</p>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

export default function ProjectProfitability({ matches, entries, projects, leads, query, refreshing, ...actions }) {
  const [filter, setFilter] = useState(0);
  const [limit, setLimit] = useState(12);
  const { rows, excluded } = projectProfitability({ matches, entries, projects, leads });
  const unlinked = unlinkedBookings(leads, matches);
  const search = query.trim().toLowerCase();
  const found = rows.filter(row => [row.name, row.match.name, row.match.number].join(' ').toLowerCase().includes(search));
  const visible = found.filter(filters[filter][1]);
  const totals = projectTotals(visible);
  const missing = visible.filter(row => row.contribution === null).length;
  return <section className="project-profit" aria-label="Project profitability report">
    <header>
      <h2>Project profitability</h2>
      <p>All dates · One issued INR invoice per linked booking. Lowest contribution first.</p>
      {rows.length > 0 && <div role="group" aria-label="Filter projects" className="project-profit-filters">
        {filters.map(([label, test], index) => <button type="button" key={label} aria-pressed={index === filter}
          onClick={() => { setFilter(index); setLimit(12); }}>{label} ({found.filter(test).length})</button>)}
      </div>}
      {visible.length > 0 && !refreshing && <ExportReport key={filter + '/' + search} rows={visible} />}
    </header>
    {!visible.length ? <WorkspaceEmpty
      title={rows.length ? 'No projects match these filters' : 'No comparable projects yet'}
      description={rows.length ? 'Try All projects or clear the search.' : 'Link a project, confirmed booking and issued INR invoice with the same total.'} />
      : <>
        <div className="project-profit-grid project-profit-totals" role="status">
          <Comparison row={totals} title={<strong>{visible.length} {visible.length === 1 ? 'project' : 'projects'}</strong>} />
        </div>
        <p className="project-profit-note">Invoice balances {money(totals.balance)} · Invoice tax {money(totals.tax)} · Cash after paid costs {money(totals.cash)}</p>
        {missing > 0 && <p className="project-profit-note">Add linked costs to {missing} {missing === 1 ? 'project' : 'projects'} to see the combined contribution.</p>}
        {visible.slice(0, limit).map((row, index) => <Project position={index + 1} key={row.match.projectId} row={row} {...actions} />)}
        {visible.length > limit && <StudioButton type="button" onClick={() => setLimit(limit + 12)}>Show more projects</StudioButton>}
      </>}
    <footer>
      <p>Contribution uses billed revenue before tax less paid and pending project costs. Studio overhead and unlinked expenses are excluded.
        Cash uses linked ledger receipts less paid costs. A requested advance counts only once it is recorded as received in the linked ledger.</p>
      {unlinked > 0 && <p>{unlinked} confirmed {unlinked === 1 ? 'booking has' : 'bookings have'} no linked active invoice. Link an issued invoice to include the booking in this report.</p>}
      {excluded > 0 && <p>{excluded} linked {excluded === 1 ? 'booking is' : 'bookings are'} excluded. Check for drafts, missing projects or conflicting records in Payment checks.</p>}
    </footer>
  </section>;
}
