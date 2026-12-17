import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useRecordCreation } from '../../saas/RecordAllowance';
import { ArrowUpRight, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import StudioButton from '../components/common/StudioButton';
import StudioSelect from '../components/common/StudioSelect';
import WorkspaceMotionTitle from '../components/common/WorkspaceMotionTitle';
import { useWorkspaceModuleSearch } from '../components/common/WorkspaceModuleSearch';
import { workspaceRequest } from '../components/operations/workspaceData';
import { operationError } from '../components/operations/operationsUtils';
import { WorkspaceSearch, WorkspaceError, WorkspaceEmpty } from '../components/operations/WorkspaceUI';
import { useAuth } from '../../context/AuthContext';
import { useStudioIdentity } from '../../utils/studioIdentity';
import { deadlineDay, studioDayKey, studioTimezone, validStudioDay } from '../../utils/studioTime';
import { canWriteWorkspaceModule } from '../../utils/workspaceActions';
import './documentRegister.css';
import './invoiceRegister.css';

const filters = {
  all: 'All invoices', outstanding: 'Outstanding balances', overdue: 'Overdue',
  today: 'Due today', upcoming: 'Upcoming payments', unscheduled: 'No due date', paid: 'Paid', draft: 'Drafts',
};
const sorts = { overdue: 'Overdue first', due: 'Earliest due date', newest: 'Newest invoice', balance: 'Highest balance' };
const validCursor = value => typeof value === 'string' && /^[\w-]{1,512}$/.test(value);
const firstPage = { cursor: '', offset: 0 };
const displayDay = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function amount(value, currency) {
  if (value == null || value === '' || !Number.isFinite(Number(value))) return '—';
  const code = /^[A-Z]{3}$/.test(currency || '') ? currency : 'INR';
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: code, maximumFractionDigits: 2 }).format(Number(value));
}

function Day({ day }) {
  return validStudioDay(day) ? <time dateTime={day}>{displayDay.format(new Date(day + 'T00:00:00Z'))}</time> : null;
}

function InvoiceRow({ row, registerState, timezone }) {
  const { invoice, documentStatus, paymentStatus, balance, nextDue, daysOverdue, state } = row;
  const reference = invoice.invoiceNumber || invoice.documentNumber || 'Draft invoice';
  const client = invoice.clientName || 'Client to be confirmed';
  const issueDay = deadlineDay(invoice.invoiceDate, timezone) || studioDayKey(invoice.createdAt, timezone);
  const due = state !== 'inactive' && state !== 'paid' && validStudioDay(nextDue?.dueDate);
  const dueLabel = daysOverdue > 0 ? daysOverdue + (daysOverdue === 1 ? ' day overdue' : ' days overdue') : state === 'today' ? 'Due today' : 'Upcoming';
  return <article className="invoice-register-row" aria-labelledby={'invoice-row-' + invoice._id}>
    <div className="invoice-register-reference">
      <h2 id={'invoice-row-' + invoice._id}>
        <Link to={'/admin/invoices/' + encodeURIComponent(invoice._id)} state={registerState}
          aria-label={'Open invoice ' + reference + ' for ' + client}>
          <span><strong>{reference}</strong><small>{client}</small></span>
          <ArrowUpRight size={16} aria-hidden="true" />
        </Link>
      </h2>
      {(invoice.title || issueDay) && <p>{invoice.title}{invoice.title && issueDay && ' · '}<Day day={issueDay} /></p>}
    </div>
    <dl className="invoice-register-metadata">
      <div><dt>Document status</dt><dd><span className="invoice-register-badge">{documentStatus === 'Sent' ? 'Issued' : documentStatus}</span></dd></div>
      <div><dt>Payment status</dt><dd><span className="invoice-register-badge" data-paid={state === 'paid' || undefined}>{paymentStatus}</span></dd></div>
      <div className="invoice-register-money"><dt>Total</dt><dd>{amount(invoice.total, invoice.currency)}</dd></div>
      <div className="invoice-register-money invoice-register-balance"><dt>Balance due</dt><dd>{state === 'inactive' ? '—' : amount(balance, invoice.currency)}</dd></div>
      <div className="invoice-register-deadline"><dt>Next due</dt><dd>{due ? <>
        <span><strong><Day day={nextDue.dueDate} /></strong><small>{amount(nextDue.amountPaise == null ? null : nextDue.amountPaise / 100, invoice.currency)}</small></span>
        <span className="invoice-register-timing" data-overdue={state === 'overdue' || undefined}>{dueLabel}</span>
      </> : <span className="studio-muted">{state === 'paid' ? 'Settled' : state === 'inactive' ? '—' : 'Not set'}</span>}</dd></div>
    </dl>
  </article>;
}

export default function Invoices() {
  const { user } = useAuth();
  const canWrite = canWriteWorkspaceModule(user, 'invoices');
  const navigate = useNavigate();
  const { meter, atLimit, guard } = useRecordCreation('invoices', canWrite);
  const { identity, loading: identityLoading } = useStudioIdentity();
  const timezone = studioTimezone(identity?.timezone);
  const { state } = useLocation();
  const [params, setParams] = useSearchParams();
  const requestedFilter = params.get('filter');
  const requestedSort = params.get('sort');
  const query = (params.get('search') || '').slice(0, 512);
  const filter = Object.hasOwn(filters, requestedFilter) ? requestedFilter : 'all';
  const sort = Object.hasOwn(sorts, requestedSort) ? requestedSort : 'overdue';
  const [search, setSearch] = useState(() => query.trim());
  const [response, setResponse] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(timer); }, []);
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);

  const day = studioDayKey(now, timezone);
  const criteria = new URLSearchParams({ q: search, filter, sort, tz: timezone }).toString();
  const requestedCursor = params.get('cursor');
  const cursor = !identityLoading && params.get('day') === day && params.get('tz') === timezone &&
    validCursor(requestedCursor) ? requestedCursor : '';
  const requestedOffset = Number(params.get('offset'));
  const offset = cursor && Number.isSafeInteger(requestedOffset) && requestedOffset > 0 ? requestedOffset : null;
  const path = '/api/invoices/register?' + criteria + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '');
  const accountKey = JSON.stringify([user?.id || user?._id, user?.workspace?.id || user?.workspace?._id, user?.workspaceRole]);
  const pageKey = JSON.stringify([accountKey, criteria, day]);
  const requestKey = JSON.stringify([pageKey, cursor, attempt]);
  const priorPages = state?.invoiceRegisterPages;
  const history = cursor && priorPages?.key === pageKey && priorPages.current === cursor && Array.isArray(priorPages.entries)
    ? priorPages.entries : [];
  useEffect(() => {
    if (identityLoading) return;
    let active = true;
    workspaceRequest('get', path).then(data => {
      if (active) setResponse({ requestKey, data });
    }).catch(error => {
      if (active) setResponse({ requestKey, error: operationError(error, 'The invoice register could not be loaded. Please retry.') });
    });
    return () => { active = false; };
  }, [path, identityLoading, requestKey]);

  const loading = identityLoading || response?.requestKey !== requestKey || search !== query.trim();
  const error = loading ? '' : response.error;
  const { rows = [], total = 0, matched = 0, overdue = 0, nextCursor } = loading || error ? {} : response.data;
  const filtered = Boolean(query.trim()) || filter !== 'all';
  const ready = !loading && !error;
  const countLabel = (filtered ? matched + ' of ' : '') + total + (total === 1 ? ' invoice' : ' invoices');
  const reload = () => setAttempt(previous => previous + 1);

  const registerParams = (values = { query, filter, sort }, position = firstPage) => {
    const next = new URLSearchParams();
    if (values.query) next.set('search', values.query);
    if (values.filter !== 'all') next.set('filter', values.filter);
    if (values.sort !== 'overdue') next.set('sort', values.sort);
    if (position.cursor) {
      next.set('cursor', position.cursor);
      if (position.offset != null) next.set('offset', position.offset);
      next.set('day', day);
      next.set('tz', timezone);
    }
    return next;
  };

  const changeFilters = updates => setParams(registerParams({ query, filter, sort, ...updates }), { replace: true, preventScrollReset: true });
  const clearFilters = () => changeFilters({ query: '', filter: 'all' });
  const usesTopbarSearch = useWorkspaceModuleSearch({
    label: 'Find an invoice or client',
    query,
    onChange: value => changeFilters({ query: value }),
    maxLength: 512,
  });
  const movePage = (page, entries) => {
    setParams(registerParams(undefined, page), {
      replace: true,
      preventScrollReset: true,
      state: { invoiceRegisterPages: { key: pageKey, current: page.cursor, entries } },
    });
  };
  const previous = () => movePage(history.at(-1) || firstPage, history.slice(0, -1));
  const next = () => {
    const nextOffset = cursor && offset == null ? null : (offset || 0) + rows.length;
    movePage({ cursor: nextCursor, offset: nextOffset }, [...history, { cursor, offset }]);
  };

  const canonical = registerParams(undefined, { cursor, offset }).toString();
  const registerState = {
    invoiceRegisterSearch: canonical ? '?' + canonical : '',
    invoiceRegisterPages: { key: pageKey, current: cursor, entries: history },
  };

  return <div className="invoice-register-page document-register-page">
    <header className="invoice-register-header workspace-register-heading">
      <div>
        <WorkspaceMotionTitle>Invoices</WorkspaceMotionTitle>
        {ready && <p role="status">{countLabel}{!filtered && overdue > 0 && ' · ' + overdue + ' overdue'}</p>}
      </div>
      {canWrite && <Link className="studio-button primary" to="/admin/invoices/new" state={registerState}
        onClick={atLimit ? guard(() => navigate('/admin/invoices/new', { state: registerState })) : undefined}><Plus size={16} aria-hidden="true" />New invoice</Link>}
    </header>
    {meter}
    <div className="invoice-register-toolbar" role="group" aria-label="Invoice filters">
      {!usesTopbarSearch && <WorkspaceSearch value={query} onChange={value => changeFilters({ query: value })} maxLength={512} placeholder="Find an invoice or client" />}
      <StudioSelect aria-label="Filter invoices" value={filter} onChange={event => changeFilters({ filter: event.target.value })}>
        {Object.entries(filters).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
      </StudioSelect>
      <StudioSelect aria-label="Sort invoices" value={sort} onChange={event => changeFilters({ sort: event.target.value })}>
        {Object.entries(sorts).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
      </StudioSelect>
    </div>
    {filtered && ready && <div className="invoice-register-selection">
      <span>{[filter !== 'all' && filters[filter], query.trim() && '“' + query.trim() + '”'].filter(Boolean).join(' · ')}</span>
      <StudioButton type="button" variant="ghost" onClick={clearFilters}>Clear filters</StudioButton>
    </div>}
    <section className="studio-card document-register-panel invoice-register" aria-label="Invoice register" aria-busy={loading}>
      {loading ? <WorkspaceEmpty loading /> : error ? <>
        <WorkspaceError error={error} retry={reload} />
        {cursor && <StudioButton type="button" onClick={() => movePage(firstPage, [])}>Return to first page</StudioButton>}
      </> : rows.length ? <>
        <div className="invoice-register-columns" aria-hidden="true">
          <span>Invoice and client</span>
          <div className="invoice-register-metadata">
            <span>Document status</span><span>Payment status</span><span className="invoice-register-money">Total</span><span className="invoice-register-money">Balance due</span><span>Next due</span>
          </div>
        </div>
        {rows.map(row => <InvoiceRow key={row.invoice._id} row={row} registerState={registerState} timezone={timezone} />)}
      </> : cursor ? <WorkspaceEmpty title="No more invoices" description="Return to an earlier page to see the register." />
        : <WorkspaceEmpty title={filtered ? 'No matching invoices' : 'No invoices yet'}
          description={filtered ? 'Try another client, invoice number, or payment filter.' : canWrite ? 'Create an invoice to start billing a client.' : 'Invoices shared with you will appear here.'} />}
      {ready && (rows.length > 0 || cursor) && <footer className="invoice-register-footer">
        <div>
          {rows.length > 0 && (!cursor || offset != null) && <span role="status">Showing {(offset || 0) + 1}–{(offset || 0) + rows.length} of {matched}</span>}
          <small>Due dates in {timezone}</small>
        </div>
        {(validCursor(nextCursor) || cursor) && <nav className="invoice-register-pages" aria-label="Invoice pages">
          <StudioButton type="button" icon={ChevronLeft} disabled={!cursor} onClick={previous}>{cursor && !history.length ? 'First page' : 'Previous'}</StudioButton>
          <StudioButton type="button" trailingIcon={ChevronRight} disabled={!rows.length || !validCursor(nextCursor)} onClick={next}>Next</StudioButton>
        </nav>}
      </footer>}
    </section>
  </div>;
}
