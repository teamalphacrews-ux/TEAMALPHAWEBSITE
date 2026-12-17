import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Gift, Megaphone, RefreshCw, Send } from 'lucide-react';
import { saasRequest } from '../../../saas/api';
import { OperationsError, OperationsLoading, OperationsModal } from '../operations/OperationsUI';
import StudioButton from './StudioButton';
import './platformHelp.css';

const sections = { bulletins: 'Updates', tickets: 'My tickets', report: 'Report issue' };
const date = value => new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const readableError = error => error.status ? error.message : 'Connection interrupted. Check your network and try again.';

function Bulletin({ item }) {
  const offer = item.kind === 'offer';
  const Icon = offer ? Gift : Megaphone;
  return <article className="sx-help-item">
    <div className="sx-help-meta"><Icon size={16} aria-hidden="true" />{offer ? 'Offer' : 'Announcement'} · {date(item.createdAt)}</div>
    <h3 dir="auto">{item.title}</h3>
    <p dir="auto">{item.message}</p>
    {item.expiresAt && <small>Ends {new Date(item.expiresAt).toLocaleString()}</small>}
  </article>;
}

function Ticket({ item }) {
  const [expanded, setExpanded] = useState(false);
  return <article className="sx-help-item">
    <button type="button" className="sx-ticket-heading" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      <span>
        <span className="sx-help-meta">{item.status === 'resolved' ? 'Resolved' : 'Open'} · {date(item.createdAt)}{item.reply && ' · Replied'}</span>
        <strong dir="auto">{item.subject}</strong>
      </span>
      <ChevronDown size={18} aria-hidden="true" />
    </button>
    {expanded && <>
      <p dir="auto">{item.description}</p>
      {item.reply && <div className="sx-help-reply"><strong>Studio X OS support</strong><p dir="auto">{item.reply}</p></div>}
    </>}
  </article>;
}

function Listing({ section, token, markRead }) {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null);
  const updates = section === 'bulletins';
  const reload = () => { setResult(null); setRevision(count => count + 1); };
  const changePage = next => { setResult(null); setPage(next); };

  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
      setResult({ error: 'Loading took too long. Please try again.' });
    }, 20000);
    saasRequest('/help/' + section + '?page=' + page, { expectedToken: token, signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        if (!Array.isArray(data[section])) throw new Error();
        if (section === 'bulletins' && page === 1) markRead(data.bulletins[0]?.createdAt);
        setResult(data);
      })
      .catch(error => { if (!controller.signal.aborted) setResult({ error: readableError(error) }); })
      .finally(() => clearTimeout(timeout));
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [section, token, page, revision, markRead]);

  if (!result) return <OperationsLoading label={updates ? 'Loading updates…' : 'Loading tickets…'} />;
  if (result.error) return <OperationsError onRetry={reload}>{result.error}</OperationsError>;

  const pages = Math.ceil(result.total / result.pageSize);
  const Row = updates ? Bulletin : Ticket;
  return <>
    <div className="sx-help-row">
      <h3>{updates ? 'Announcements & offers' : 'Your support tickets'}</h3>
      <StudioButton type="button" variant="icon" label={updates ? 'Refresh updates' : 'Refresh tickets'} icon={RefreshCw} onClick={reload} />
    </div>
    {result[section].length ? result[section].map(item => <Row key={item.id} item={item} />)
      : <p role="status" className="studio-muted">{updates ? 'No current announcements or offers.' : 'No tickets here yet. Use Report issue to get help.'}</p>}
    {(page > 1 || pages > 1) && <div className="sx-help-row">
      <StudioButton type="button" variant="icon" label="Previous page" icon={ChevronLeft} disabled={page === 1} onClick={() => changePage(page - 1)} />
      <span>Page {page} of {Math.max(pages, page)}</span>
      <StudioButton type="button" variant="icon" label="Next page" icon={ChevronRight} disabled={page >= pages} onClick={() => changePage(page + 1)} />
    </div>}
    <small>{updates
      ? 'The platform administrator can review your sign-in times and estimated daily activity for the last 30 days.'
      : 'Replies appear here. Resolved tickets stay available for 90 days.'}</small>
  </>;
}

const blank = { subject: '', description: '' };
export default function PlatformHelp({ initialSection, token, markRead, onClose, returnFocusRef, updatesOnly }) {
  const [section, setSection] = useState(initialSection);
  const [draft, setDraft] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const requestId = useRef(null);
  const pending = useRef(null);
  useEffect(() => () => pending.current?.abort(), []);
  const edit = event => {
    requestId.current = null;
    setError('');
    setDraft({ ...draft, [event.target.name]: event.target.value });
  };
  async function submit(event) {
    event.preventDefault();
    if (pending.current || !draft.subject.trim() || !draft.description.trim()) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true); setError('');
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 25000);
    try {
      // A timeout can happen after the server saved the issue. Retrying the same
      // draft must return that ticket rather than creating a duplicate.
      requestId.current ??= crypto.randomUUID();
      const { ticket } = await saasRequest('/help/tickets', {
        method: 'POST', expectedToken: token, signal: controller.signal,
        body: { subject: draft.subject.trim(), description: draft.description.trim(), requestId: requestId.current },
      });
      if (!ticket?.id) throw new Error();
      if (controller.signal.aborted) return;
      requestId.current = null;
      setDraft(blank); setSent(true); setSection('tickets');
    } catch (failure) {
      if (timedOut) setError('We couldn’t confirm delivery. Retry this report or check My tickets.');
      else if (!controller.signal.aborted) setError(readableError(failure));
    } finally {
      clearTimeout(timeout);
      pending.current = null;
      setBusy(false);
    }
  }

  if (updatesOnly) return <OperationsModal title="Studio X OS updates" className="sx-platform-help" onClose={onClose} returnFocusRef={returnFocusRef}>
    <Listing section="bulletins" token={token} markRead={markRead} />
  </OperationsModal>;

  return <OperationsModal title="Studio X OS support" className="sx-platform-help" onClose={onClose} busy={busy} returnFocusRef={returnFocusRef}>
    <div className="sx-help-tabs" role="group" aria-label="Support sections">
      {Object.entries(sections).map(([key, label]) => <button type="button" key={key} disabled={busy}
        aria-pressed={key === section} onClick={() => { setSent(false); setSection(key); }}>{label}</button>)}
    </div>
    {sent && <p role="status">Ticket submitted. Check here for a reply.</p>}
    {section !== 'report' ? <Listing key={section} section={section} token={token} markRead={markRead} /> :
      <form onSubmit={submit} className="sx-help-form">
        <label className="studio-field">Subject<input className="studio-input" placeholder="What went wrong?" name="subject" autoComplete="off" required maxLength={100} disabled={busy} value={draft.subject} onChange={edit} /></label>
        <label className="studio-field">Details<textarea className="studio-input" placeholder="Which page were you on? What happened and what did you expect?" name="description" rows={5} required maxLength={4000} disabled={busy} value={draft.description} onChange={edit} /></label>
        <p className="studio-muted">Your report goes to Studio X OS support. Leave out passwords, client information and payment details.</p>
        {error && <OperationsError>{error}</OperationsError>}
        <StudioButton type="submit" variant="primary" icon={Send} disabled={!draft.subject.trim() || !draft.description.trim()} loading={busy} loadingLabel="Sending ticket">Submit ticket</StudioButton>
      </form>}
  </OperationsModal>;
}
