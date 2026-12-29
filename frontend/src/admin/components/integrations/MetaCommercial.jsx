import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, RefreshCw, Search, Send } from 'lucide-react';
import { commercialClient, commercialInbox, connectionStatus, metaNotice, replyBody } from '../../../utils/metaCommercial';
import { filterThreads, replyState } from '../../../utils/metaInbox';
import { whatsappMessageStatus, whatsappRequestId } from '../../../utils/whatsappData';
import MetaConnection from './MetaConnection';

const name = row => row.name || row.phone || row.participant;
const stamp = at => new Date(at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export default function MetaCommercial({ user, token, role, base, initialSetup }) {
  const api = useMemo(() => commercialClient({ base, role, token }), [base, role, token]);
  const [connection, update] = useState(null);
  const [revision, reload] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api('/connection', undefined, controller.signal).then(connectionStatus).then(result => {
      if (!controller.signal.aborted) update(result);
    }).catch(error => {
      if (!controller.signal.aborted) setError(metaNotice(error, 'Could not verify WhatsApp Business for this studio.'));
    });
    return () => controller.abort();
  }, [api, revision]);
  function refresh() {
    setError(''); update(null); reload(value => value + 1);
  }
  if (!connection) return <section className="studio-card wa-web-entry">
    <p role="status">{error || 'Checking WhatsApp Business…'}</p>
    {error && <button className="studio-button" onClick={refresh}>Try again</button>}
  </section>;
  return <>
    <MetaConnection api={api} connection={connection} owner={role === 'owner'} initialSetup={!revision && initialSetup}
      update={update} refresh={refresh} />
    {connection.connected && <Inbox key={JSON.stringify([connection.connectedAt, connection.displayPhone])}
      api={api} user={user} canSend={connection.canSend === true} />}
  </>;
}

function Inbox({ api, user, canSend }) {
  const [page, setPage] = useState({ rows: [], more: false });
  const [request, setRequest] = useState({ pages: 1 });
  const [query, setQuery] = useState('');
  const [selected, choose] = useState('');
  const [drafts, setDrafts] = useState({});
  const [uncertain, setUncertain] = useState({});
  const [now, setNow] = useState(Date.now);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const action = useRef(null);
  const log = useRef(null);
  const row = page.rows.find(item => item.id === selected);
  const draft = drafts[selected];
  const policy = row && replyState(row, now);
  const last = row?.messages.at(-1)?.id;
  const locked = busy || loading;
  useEffect(() => {
    const controller = new AbortController();
    commercialInbox(api, user, request.pages, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setPage(result);
      setNow(Date.now());
    }).catch(error => {
      if (controller.signal.aborted) return;
      setPage({ rows: [], more: false });
      setError(metaNotice(error, 'Unable to load conversations. Refresh the inbox.'));
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [api, user, request]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => { clearInterval(timer); action.current?.abort(); };
  }, [api]);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [selected, last]);

  function refresh(more = false) {
    setLoading(true); setError('');
    setRequest(previous => ({ pages: previous.pages + (more ? 1 : 0) }));
  }
  function edit(text) {
    setDrafts(current => ({ ...current, [row.id]: { text, version: row.version } }));
  }

  async function submit(send) {
    if (locked || action.current || !row) return;
    const body = send ? replyBody(row, draft, canSend) : {};
    if (!body || (send && uncertain[row.id])) return;
    if (send) body.requestId = whatsappRequestId();
    const controller = new AbortController();
    action.current = controller;
    setBusy(true);
    let outcome;
    try {
      outcome = await api('/threads/' + row.id + (send ? '/send' : '/read'), body, controller.signal);
    } catch { /* No automatic retries, including a lost response. */ }
    if (controller.signal.aborted) return;
    action.current = null;
    setBusy(false);
    refresh();
    if (send) {
      if (outcome?.id && ['accepted', 'sent', 'delivered', 'read'].includes(outcome.status)) edit('');
      else if (outcome?.status === 'failed') setError('WhatsApp could not send this reply. Review the conversation before retrying.');
      else setUncertain(current => ({ ...current, [row.id]: true }));
    } else if (outcome?.ok !== true) setError('Could not mark this conversation as read.');
  }

  const visible = filterThreads(page.rows, query, 'All', now);
  return <>
    {error && <p role="alert" className="studio-error">{error}</p>}
    <section className={'wa-workspace' + (row ? ' has-selection' : '')} aria-label="WhatsApp Business inbox">
      <aside className="wa-inbox" aria-label="Shared conversations">
        <div className="wa-inbox-heading"><h2>Conversations</h2>
          <button type="button" className="studio-button" disabled={locked} onClick={() => refresh()}><RefreshCw size={14} />Refresh</button>
        </div>
        <label className="wa-search"><Search size={16} /><input type="search" aria-label="Search loaded conversations"
          placeholder="Search loaded chats" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <div className="wa-conversation-list" aria-busy={loading}>
          {visible.map(item => <button key={item.id} type="button" disabled={busy}
            className={'wa-conversation-row' + (selected === item.id ? ' selected' : '')}
            aria-current={selected === item.id || undefined} onClick={() => choose(item.id)}>
            <span className="wa-conversation-copy">
              <span><strong>{name(item)}</strong>{item.unread > 0 && <span>{item.unread} unread</span>}</span>
              <small>{item.messages.at(-1)?.text || 'No text preview'}</small>
            </span>
          </button>)}
          {loading && <p className="wa-empty" role="status">Loading conversations…</p>}
          {!loading && !visible.length && !error && <p className="wa-empty">{query ? 'No matching conversations' : 'No conversations yet'}</p>}
          {page.more && <button type="button" className="studio-button wa-load-more" disabled={locked}
            onClick={() => refresh(true)}>Load older conversations</button>}
        </div>
      </aside>
      <div className="wa-thread">
        {row ? <>
          <div className="wa-thread-heading">
            <button className="studio-button wa-back" aria-label="Back to conversations" onClick={() => choose('')} disabled={busy}><ArrowLeft size={16} /></button>
            <div><h2>{name(row)}</h2><p>{row.phone || row.participant}</p></div>
            <button className="studio-button" disabled={locked} onClick={() => refresh()} aria-label="Refresh messages"><RefreshCw size={14} /></button>
          </div>
          <div className="wa-context-bar"><span className="wa-window-status">{canSend ? policy.label : 'Replies disabled'}</span>
            {row.unread > 0 && <div><button disabled={locked} onClick={() => submit(false)}>Mark as read</button></div>}
          </div>
          <div className="wa-messages" ref={log} role="log" aria-label="Recent messages">
            {row.messages.map(message => <article key={message.id} className={'wa-message' + (message.direction === 'out' ? ' outbound' : '')}>
              <p>{message.text || 'Non-text message'}</p>
              <div><time>{stamp(message.at)}</time>
                <span>{message.direction === 'in' ? 'Received' : whatsappMessageStatus(message)}</span></div>
            </article>)}
          </div>
          {canSend && policy.allowed && <div className="wa-composer">
            <div className="wa-composer-heading"><label htmlFor="meta-reply">Reply to {name(row)}</label></div>
            <textarea id="meta-reply" maxLength={4096} value={draft?.text || ''} disabled={locked || !!uncertain[selected]}
              onChange={event => edit(event.target.value)} />
            {uncertain[selected] && <div className="wa-uncertain-action" role="alert">
              <p>Delivery is unconfirmed. Check WhatsApp before sending another reply.</p>
              <button className="studio-button" disabled={locked} onClick={() => {
                edit(''); setUncertain(current => ({ ...current, [selected]: false }));
              }}>I checked WhatsApp. Clear draft</button>
            </div>}
            <div className="wa-composer-footer">
              <small>{draft?.text && draft.version !== row.version ? 'Conversation changed. Review and edit your reply.' : 'Only send to an authorized test recipient.'}</small>
              <button className="studio-button primary" disabled={locked || !!uncertain[selected] || !replyBody(row, draft, canSend, now)}
                onClick={() => submit(true)}><Send size={14} />Send reply</button>
            </div>
          </div>}
        </> : <p className="wa-empty">Choose a conversation to read the latest messages.</p>}
      </div>
    </section>
  </>;
}
