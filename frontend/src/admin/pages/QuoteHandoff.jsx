import { useEffect, useRef } from 'react';
import { ArrowLeft, ChevronDown, X } from 'lucide-react';
import StudioButton from '../components/common/StudioButton';
import WorkspaceMotionTitle from '../components/common/WorkspaceMotionTitle';
import { OfflineDraftStatus } from '../../offline/OfflineDrafts';
import './quoteHandoff.css';

export function QuoteSetup({ step, editing, onExit, offline, children }) {
  const heading = useRef(null);
  useEffect(() => {
    heading.current?.focus();
  }, [step]);

  return (
    <div className="qw-fullscreen quote-setup-shell">
      <header className="qw-doc-header quote-setup-header">
        <StudioButton type="button" variant="icon" icon={editing ? ArrowLeft : X}
          aria-label={editing ? 'Return to quote' : 'Close quote setup'} onClick={onExit} />
        <span>{editing ? 'Quote editor' : 'Quotations'}</span>
      </header>
      <section className="qw-wizard quote-setup" aria-labelledby="quote-setup-heading">
        <div className="quote-setup-title">
          <WorkspaceMotionTitle id="quote-setup-heading" ref={heading} tabIndex={-1}>
            {editing ? 'Change client' : step === 0 ? 'Start a quotation' : 'Choose a client'}
          </WorkspaceMotionTitle>
          {!editing && <p>{step === 0 ? 'Start from a blank quote or use a saved template.' : 'Choose an existing client or enter their details below.'}</p>}
        </div>
        <OfflineDraftStatus draft={offline} compact />
        {children}
      </section>
    </div>
  );
}

export function QuoteActivity({ quote }) {
  const activity = quote.timeline?.length ? quote.timeline : [
    { message: 'Draft quote created.', at: quote.createdAt },
    ...(quote.sharedAt ? [{ message: 'Quote finalized and shared.', at: quote.sharedAt }] : []),
    ...(quote.acceptedAt ? [{
      message: quote.acceptedBy ? 'Quote accepted by ' + quote.acceptedBy + '.' : 'Quote accepted.',
      at: quote.acceptedAt,
    }] : []),
  ];
  return (
    <details className="quote-saved-activity">
      <summary>Timeline<ChevronDown size={16} aria-hidden="true" /></summary>
      <ol>
        {[...activity].reverse().map((event, index) => {
          const date = new Date(event.at || event.createdAt);
          return (
            <li key={event._id || index}>
              <span>{event.message || event.action}</span>
              {Number.isFinite(date.getTime()) && <time dateTime={date.toISOString()}>{date.toLocaleString('en-IN', {
                day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
              })}</time>}
            </li>
          );
        })}
      </ol>
    </details>
  );
}
