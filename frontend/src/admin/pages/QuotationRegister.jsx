import { ArrowUpRight, Copy, Plus, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useRecordCreation } from '../../saas/RecordAllowance';
import StudioButton from '../components/common/StudioButton';
import StudioSelect from '../components/common/StudioSelect';
import WorkspaceMotionTitle from '../components/common/WorkspaceMotionTitle';
import { WorkspaceEmpty, WorkspaceError } from '../components/operations/WorkspaceUI';
import { documentMoney as rupees } from '../utils/documentMoney';
import { formatQuoteDay, QUOTATION_STATUSES, quoteDeadlineDay, quoteReference } from '../utils/quotationRegister';
import './quotationList.css';

const sortLabels = { newest: 'Recently updated', deadline: 'Acceptance deadline', amount: 'Highest amount' };

export default function QuotationRegister({
  rows, counts, search, filter, sort, topbarSearch, loading, error, missingQuote, draftContextError,
  onChange, onClear, onRetry, onRetryDraftContext, onNew, canWrite, canUseTemplates, quoteLink,
}) {
  const filtered = Boolean(search.trim()) || filter !== 'All';
  const { meter, guard } = useRecordCreation('quotations', canWrite);
  const total = counts.All;
  const countLabel = (filtered ? rows.length + ' of ' : '') + total + (total === 1 ? ' quote' : ' quotes');
  const ready = !loading && !error;
  return <>
    <header className="quote-register-header workspace-register-heading">
      <div>
        <WorkspaceMotionTitle>Quotations</WorkspaceMotionTitle>
        {ready && <p role="status">{countLabel}</p>}
      </div>
      <div className="quote-register-heading-actions workspace-register-actions">
        {canUseTemplates && <Link className="studio-button" to="/admin/quote-templates"><Copy size={16} aria-hidden="true" />Templates</Link>}
        {canWrite && <StudioButton id="new-quotation" type="button" variant="primary" icon={Plus} onClick={guard(onNew)}>New quote</StudioButton>}
      </div>
    </header>
    {meter}
    {missingQuote && <WorkspaceError error="This quote could not be found. Choose a quotation below." />}
    <WorkspaceError error={draftContextError} retry={onRetryDraftContext} />
    <div className="quote-register-toolbar" aria-label="Quotation filters" role="group">
      {!topbarSearch && <label className="studio-search quote-register-search"><Search size={16} aria-hidden="true" />
        <input type="search" aria-label="Search quotes" placeholder="Search quotes or clients" value={search}
          maxLength={512} onChange={event => onChange({ search: event.target.value })} />
      </label>}
      <StudioSelect aria-label="Quote status" value={filter} onChange={event => onChange({ status: event.target.value === 'All' ? '' : event.target.value })}>
        {['All', ...QUOTATION_STATUSES].map(value => <option key={value} value={value}>
          {value === 'All' ? 'All quotes' : value}{ready ? ' · ' + counts[value] : ''}
        </option>)}
      </StudioSelect>
      <StudioSelect aria-label="Sort quotations" value={sort} onChange={event => onChange({ sort: event.target.value === 'newest' ? '' : event.target.value })}>
        {Object.entries(sortLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </StudioSelect>
    </div>
    {filtered && ready && <div className="quote-register-selection">
      <span>{[filter !== 'All' && filter, search.trim() && '“' + search.trim() + '”'].filter(Boolean).join(' · ')}</span>
      <StudioButton type="button" variant="ghost" onClick={onClear}>Clear filters</StudioButton>
    </div>}
    <section className="qw-list-panel document-register-panel quote-register-panel" aria-label="Quote register" aria-busy={loading}>
      {error ? <WorkspaceError error={error} retry={onRetry} /> : loading ? <WorkspaceEmpty loading /> : rows.length > 0 ? <>
        <div className="qw-list-columns" aria-hidden="true"><span>Client and quote</span><div className="qw-quote-metadata"><span>Quote number</span><span className="qw-quote-amount">Amount</span><span>Accept by</span><span>Status</span></div></div>
        <div className="qw-quote-records">{rows.map(({ quote, status }) => {
          const reference = quoteReference(quote);
          const deadline = quoteDeadlineDay(quote);
          return <article className="qw-quote-row" key={quote._id} aria-labelledby={'quote-list-' + quote._id}>
            <div className="qw-quote-description">
              <h2 id={'quote-list-' + quote._id}>
                <Link className="qw-quote-title" to={quoteLink(quote._id)} replace preventScrollReset
                  aria-label={'Open quote ' + reference + ' for ' + (quote.clientName || 'client to be confirmed')}>
                  <span>
                    <strong>{quote.clientName || 'Client to be confirmed'}</strong>
                    {status === 'Sent' && quote.changeRequestedRevision && quote.changeRequestedRevision === quote.revision
                      ? <small>Changes requested · {quote.title}</small> : quote.title && <small>{quote.title}</small>}
                  </span>
                  <ArrowUpRight size={16} aria-hidden="true" />
                </Link>
              </h2>
            </div>
            <dl className="qw-quote-metadata">
              <div className="qw-quote-reference"><dt>Quote number</dt><dd>{reference}</dd></div>
              <div className="qw-quote-amount"><dt>Amount</dt><dd>{quote.totalPaise != null && Number.isFinite(Number(quote.totalPaise)) ? rupees(Number(quote.totalPaise) / 100) : '—'}</dd></div>
              <div className="quote-register-deadline"><dt>Accept by</dt><dd>{deadline
                ? <time dateTime={deadline}>{formatQuoteDay(deadline)}</time>
                : 'No deadline'}</dd></div>
              <div className="quote-register-row-status"><dt>Status</dt><dd><span className="qw-badge" data-status={status.toLowerCase()}>{status}</span></dd></div>
            </dl>
          </article>;
        })}</div>
      </> : (
        <WorkspaceEmpty title={filtered ? 'No matching quotations' : 'No quotations yet'}
          description={filtered ? 'Try another search or choose a different status.' : canWrite ? 'Create a quotation when you’re ready to share pricing with a client.' : 'Quotations shared with you will appear here.'} />
      )}
    </section>
  </>;
}
