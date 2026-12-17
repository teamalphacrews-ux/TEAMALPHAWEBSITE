import { useEffect, useId, useRef, useState } from 'react';
import {
  CheckCircle2, ChevronLeft, ChevronRight, Gift, Inbox, Megaphone, Plus, RefreshCw, X,
} from 'lucide-react';
import './platformSupport.css';

const kinds = { announcement: 'Announcement', offer: 'Offer' };
const filters = { open: 'Open', resolved: 'Resolved', all: 'All' };
const when = date => new Date(date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const stateOf = item => item.withdrawnAt ? 'Withdrawn' : Date.parse(item.expiresAt) <= Date.now() ? 'Expired' : 'Published';
const failure = error => error?.message || 'Something went wrong. Please try again.';

function Status({ label }) {
  return <span className="psStatus" data-state={label}>{label}</span>;
}

export function PriorityBadge() {
  return <span className="psStatus psProSupport" title="Pro tickets appear first among issues of equal severity.">
    Pro priority support
  </span>;
}

function SupportDialog({ title, busy, close, children }) {
  const modal = useRef(null);
  const heading = useRef(null);
  const id = useId();
  useEffect(() => {
    const element = modal.current;
    element.showModal();
    return () => element.close();
  }, []);
  useEffect(() => {
    modal.current.scrollTop = 0;
    heading.current.focus({ preventScroll: true });
  }, [title]);
  return <dialog ref={modal} aria-labelledby={id} onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <div className="dialog">
      <div className="between">
        <h2 ref={heading} id={id} tabIndex={-1}>{title}</h2>
        <button className="icon" aria-label="Close" disabled={busy} onClick={close}><X size={19}/></button>
      </div>
      {children}
    </div>
  </dialog>;
}

function Bulletin({ item }) {
  return <>
    <div className="psMessage">
      <small>{kinds[item.kind]}</small>
      <h3>{item.title}</h3>
      <p>{item.message}</p>
    </div>
    {item.createdAt && <small>Published {when(item.createdAt)}</small>}
    <small>{item.withdrawnAt ? 'Withdrawn ' + when(item.withdrawnAt) : item.expiresAt ? 'Expires ' + when(item.expiresAt) : 'No expiry date'}</small>
    {item.kind === 'offer' && <p>This offer is a message only. It won’t apply a discount or change billing.</p>}
  </>;
}

function SupportDetail({ item, request, close, onSuccess }) {
  const [reply, setReply] = useState('');
  const [draft, setDraft] = useState({ kind: 'announcement', title: '', message: '', expiresAt: '' });
  const [review, setReview] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const attempt = useRef(null);
  const saving = useRef(null);
  const isTicket = item.type === 'ticket';
  const isNew = item.type === 'new';
  const canResolve = isTicket && item.status === 'open';
  const canWithdraw = item.type === 'bulletin' && stateOf(item) === 'Published';
  const title = isTicket ? (canResolve ? 'Open ticket' : 'Resolved ticket')
    : !isNew ? kinds[item.kind] : review ? 'Publish to all users?' : 'New update';
  useEffect(() => () => saving.current?.abort(), []);

  async function submit(path, body, message) {
    if (saving.current) return;
    const controller = new AbortController();
    saving.current = controller;
    setError(''); setBusy(true);
    try {
      await request(path, { method: 'POST', body, signal: controller.signal });
    } catch (reason) {
      if (!controller.signal.aborted) {
        setError(failure(reason));
        setBusy(false);
        saving.current = null;
      }
      return;
    }
    if (!controller.signal.aborted) onSuccess(message);
  }

  function preview(event) {
    event.preventDefault();
    const expires = draft.expiresAt ? new Date(draft.expiresAt) : null;
    if (expires && !(expires.getTime() > Date.now())) return setError('Choose an expiry in the future.');
    const next = { kind: draft.kind, title: draft.title.trim(), message: draft.message.trim(),
      ...(expires && { expiresAt: expires.toISOString() }) };
    if (!next.title || !next.message) return setError('Enter a title and message.');
    setError(''); setReview(next);
  }

  function publish() {
    if (review.expiresAt && Date.parse(review.expiresAt) <= Date.now()) return setError('This update has expired. Edit the expiry before publishing.');
    // Reuse the same ID if a publish response is lost, including after returning to review.
    const signature = JSON.stringify(review);
    if (attempt.current?.signature !== signature) attempt.current = { signature, requestId: crypto.randomUUID() };
    submit('/help/bulletins', { ...review, requestId: attempt.current.requestId }, 'Update published to all users.');
  }

  return <SupportDialog title={title} busy={busy} close={close}>
    {isTicket && <>
      <h3>{item.subject}</h3>
      {item.prioritySupport && <PriorityBadge/>}
      <small>{[item.name, item.studio].filter(Boolean).join(' · ')}</small>
      <small>{item.email}</small>
      <div className="psMessage"><small>Opened {when(item.createdAt)}</small><p>{item.description}</p></div>
      {canResolve ? <label>Reply to the user
        <textarea value={reply} rows={5} required maxLength={4000} disabled={busy} onChange={event => setReply(event.target.value)} />
        <small>The user will see your reply in Studio X OS. This will close the ticket.</small>
      </label> : <div className="psMessage"><small>Resolved {when(item.resolvedAt || item.updatedAt)}</small><p>{item.reply}</p></div>}
    </>}
    {isNew && !review && <form onSubmit={preview}>
      <label>Type
        <select value={draft.kind} onChange={e => setDraft({ ...draft, kind: e.target.value })}>
          {Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label>Title<input required maxLength={100} value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })}/></label>
      <label>Message<textarea rows={5} maxLength={2000} required value={draft.message} onChange={e => setDraft({ ...draft, message: e.target.value })}/></label>
      <label>Expires at (optional)
        <input type="datetime-local" value={draft.expiresAt} onChange={e => setDraft({ ...draft, expiresAt: e.target.value })}/>
        <small>Local time · {Intl.DateTimeFormat().resolvedOptions().timeZone}</small>
      </label>
      <div className="actions">
        <button type="button" onClick={close}>Cancel</button>
        <button type="submit" className="primary" disabled={!draft.title.trim() || !draft.message.trim()}>Review update</button>
      </div>
    </form>}
    {review && <>
      <p>Everyone across all studios will see this in Studio X OS. No email will be sent.</p>
      <Bulletin item={review}/>
    </>}
    {item.type === 'bulletin' && <>
      <Bulletin item={item}/>
      {canWithdraw && <p>Withdrawing this update removes it from every studio.</p>}
    </>}
    {error && <p role="alert">{error}</p>}
    {(review || canResolve || canWithdraw) && <div className="actions">
      <button disabled={busy} onClick={review ? () => { setReview(null); setError(''); } : close}>{review ? 'Edit' : 'Cancel'}</button>
      {review && <button className="primary" disabled={busy} onClick={publish}>{busy ? 'Publishing…' : 'Publish to all users'}</button>}
      {canResolve && <button className="primary" disabled={busy || !reply.trim()} onClick={() => submit(
        '/help/tickets/' + encodeURIComponent(item.id) + '/resolve', { reply: reply.trim() }, 'Reply sent. Ticket resolved.'
      )}>{busy ? 'Sending…' : 'Reply and resolve'}</button>}
      {canWithdraw && <button className="psWithdraw" disabled={busy} onClick={() => submit(
        '/help/bulletins/' + encodeURIComponent(item.id) + '/withdraw', {}, 'Update withdrawn.'
      )}>{busy ? 'Withdrawing…' : 'Withdraw update'}</button>}
    </div>}
  </SupportDialog>;
}

function SupportList({ tickets, request, refresh, onChanged }) {
  const [query, setQuery] = useState({ status: 'open', page: 1 });
  const [result, setResult] = useState(null);
  const [selected, setSelected] = useState(null);
  const [notice, setNotice] = useState('');
  const loading = result?.query !== query;
  const data = !loading && result.data;
  const items = data && (tickets ? data.tickets : data.bulletins);
  const { page, status } = query;
  useEffect(() => {
    const controller = new AbortController();
    const endpoint = tickets ? '/help/tickets?status=' + query.status + '&page=' : '/help/bulletins?page=';
    request(endpoint + query.page, { signal: controller.signal }).then(response => {
      if (controller.signal.aborted) return;
      const lastPage = Math.max(1, Math.ceil(response.total / response.pageSize));
      if (query.page > lastPage) setQuery({ ...query, page: lastPage });
      else setResult({ query, data: response });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ query, error: failure(error) });
    });
    return () => controller.abort();
  }, [query, tickets, request, refresh]);

  function onSuccess(message) {
    setSelected(null);
    setNotice(message);
    setQuery({ ...query, page: selected.type === 'new' ? 1 : page });
    onChanged();
  }
  function update(changes) { setNotice(''); setQuery({ ...query, ...changes }); }

  return <div className="platformSupport">
    <div className="panel">
      <div className="between psToolbar">
        {tickets ? <div className="switch" role="group" aria-label="Ticket status">
          {Object.entries(filters).map(([value, label]) =>
            <button key={value} aria-pressed={status === value} onClick={() => update({ status: value, page: 1 })}>{label}</button>)}
        </div> : <button className="primary" onClick={() => setSelected({ type: 'new' })}><Plus size={17}/>New update</button>}
        <button className="icon" aria-label={tickets ? 'Refresh tickets' : 'Refresh updates'} onClick={() => update({})} disabled={loading}><RefreshCw size={17}/></button>
      </div>
      {notice && <div className="psNotice" role="status"><CheckCircle2 size={17}/>{notice}</div>}
      {loading ? <div className="empty" role="status">Loading {tickets ? 'tickets' : 'updates'}…</div>
        : result.error ? <div className="empty"><p role="alert">{result.error}</p><button onClick={() => update({})}>Try again</button></div>
        : !items.length ? <div className="psEmpty"><Inbox size={26}/><h2>{tickets ? (status === 'all' ? 'No tickets yet' : 'No ' + status + ' tickets') : 'No updates yet'}</h2>
          <p>{tickets ? 'Support requests from studio members will appear here.' : 'Publish offers and announcements to everyone in Studio X OS.'}</p></div>
        : items.map(item => {
          const Icon = item.kind === 'offer' ? Gift : Megaphone;
          return <button key={item.id} className="psRecord" onClick={() => setSelected({ ...item, type: tickets ? 'ticket' : 'bulletin' })}>
            {!tickets && <span className="eventIcon"><Icon size={18}/></span>}
            <span className="psText">
              <b>{tickets ? item.subject : item.title}</b>
              {tickets && item.prioritySupport && <PriorityBadge/>}
              <small>{tickets ? [item.name || item.email, item.studio].filter(Boolean).join(' · ') : kinds[item.kind]}</small>
            </span>
            <Status label={tickets ? filters[item.status] : stateOf(item)}/>
            <time dateTime={item.createdAt}>{when(item.createdAt)}</time>
            <ChevronRight className="psArrow" size={17}/>
          </button>;
        })}
      {!!items?.length && <div className="paginator between">
        <small>{(page - 1) * data.pageSize + 1}–{(page - 1) * data.pageSize + items.length} of {data.total}</small>
        <div className="tools">
          <button aria-label="Previous page" className="icon" disabled={page === 1} onClick={() => update({ page: page - 1 })}><ChevronLeft size={18}/></button>
          <button aria-label="Next page" className="icon" disabled={page * data.pageSize >= data.total} onClick={() => update({ page: page + 1 })}><ChevronRight size={18}/></button>
        </div>
      </div>}
    </div>
    {selected && <SupportDetail item={selected} request={request} onSuccess={onSuccess} close={() => setSelected(null)}/>}
  </div>;
}

export default function PlatformSupport({ section, request, refresh, onChanged }) {
  return <SupportList key={section} tickets={section === 'tickets'} request={request} refresh={refresh} onChanged={onChanged}/>;
}
