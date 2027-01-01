import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, RefreshCw, Search } from 'lucide-react';
import { commercialClient, commercialInbox, connectionStatus, metaNotice, subscriberBuild } from '../../../utils/metaCommercial';
import { filterThreads, replyState } from '../../../utils/metaInbox';
import { whatsappMessageStatus, whatsappRequestId } from '../../../utils/whatsappData';
import MetaConnection from './MetaConnection';
import MetaComposer, { DownloadAttachment } from './MetaComposer';

const name = row => row.name || row.phone || row.participant;
const stamp = at => new Date(at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export default function MetaCommercial({ user, token, role, base, initialSetup }) {
  const studioId = user.workspace?.id || user.workspace?._id;
  const api = useMemo(() => commercialClient({ base, role, token, studioId, subscriber: subscriberBuild() }),
    [base, role, token, studioId]);
  const [verified, setVerified] = useState(null);
  const connection = verified?.api === api ? verified.connection : null;
  function update(value) { setVerified({ api, connection: value }); }
  const [revision, reload] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api('/connection', undefined, controller.signal).then(connectionStatus).then(result => {
      if (!controller.signal.aborted) setVerified({ api, connection: result });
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
    <MetaConnection api={api} connection={connection} studioName={user.workspace?.name} owner={role === 'owner'} initialSetup={!revision && initialSetup}
      update={update} refresh={refresh} />
    {connection.connected && (connection.subscriberMode && connection.canReadInbox !== true ?
      <p role="status">Renew your studio subscription to access WhatsApp conversations.</p> :
      <Inbox key={JSON.stringify([studioId, user._id || user.id, role,
        connection.connectionRevision, connection.connectedAt, connection.displayPhone])}
      api={api} user={user} connection={connection} />)}
  </>;
}

function Inbox({ api, user, connection }) {
  const canSend = connection.canSend === true;
  const canMarkRead = connection.canMarkRead === true;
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
  const read = useRef(null);
  const action = useRef(null);
  const log = useRef(null);
  const followLatest = useRef(true);
  const row = page.rows.find(item => item.id === selected);
  const draft = drafts[selected];
  const policy = row && replyState(row, now);
  const last = row?.messages.at(-1)?.id;
  const locked = busy || loading;
  useEffect(() => {
    let paused = false;
    async function load() {
      if (paused || read.current || action.current) return;
      const controller = new AbortController();
      read.current = controller;
      try {
        const result = await commercialInbox(api, user, request.pages, controller.signal, connection);
        if (controller.signal.aborted) return;
        setPage(result);
        setNow(Date.now());
      } catch (error) {
        if (controller.signal.aborted) return;
        // Access may have been revoked. Hide the previous snapshot until
        // an explicit refresh succeeds, keeping draft text in memory only.
        paused = true;
        setPage({ rows: [], more: false });
        setError(metaNotice(error, 'Unable to load conversations. Refresh the inbox.'));
      } finally {
        if (read.current === controller) read.current = null;
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    function tick() {
      if (document.hidden) {
        if (connection.subscriberMode) {
          read.current?.abort();
          read.current = null;
        }
        return;
      }
      setNow(Date.now());
      if (connection.subscriberMode && window.navigator?.onLine !== false) load();
    }
    if (!connection.subscriberMode || !document.hidden) load();
    const timer = setInterval(tick, 15000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      paused = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      read.current?.abort();
      read.current = null;
    };
  }, [api, user, request, connection]);
  useEffect(() => () => { action.current?.abort(); action.current = null; }, [api]);
  useEffect(() => { followLatest.current = true; }, [selected]);
  useEffect(() => {
    if (log.current && followLatest.current) log.current.scrollTop = log.current.scrollHeight;
  }, [selected, last]);

  function refresh(more = false) {
    read.current?.abort();
    setLoading(true); setError('');
    setRequest(previous => ({ pages: previous.pages + (more ? 1 : 0) }));
  }
  function edit(text) {
    setDrafts(current => ({ ...current, [row.id]: { text, version: row.version } }));
  }

  async function submit(message) {
    if (locked || action.current || !row || message === null) return;
    const send = message !== undefined;
    if (!send && !canMarkRead) return;
    if (send && (!canSend || uncertain[row.id] || message.version !== row.version)) return;
    const body = send ? { ...message, requestId: whatsappRequestId() } : {};
    const controller = new AbortController();
    read.current?.abort();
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
      if (outcome?.id && ['accepted', 'sent', 'delivered', 'read'].includes(outcome.status)) {
        if (body.text) edit('');
      } else if (outcome?.status === 'failed') setError('WhatsApp could not send this reply. Review the conversation before retrying.');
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
            {canMarkRead && row.unread > 0 && <div><button disabled={locked} onClick={() => submit()}>Mark as read</button></div>}
          </div>
          <div className="wa-messages" ref={log} role="log" aria-label="Recent messages"
            onScroll={({ currentTarget: el }) => { followLatest.current = el.scrollHeight - el.clientHeight - el.scrollTop < 48; }}>
            {row.messages.map(message => <article key={message.id} className={'wa-message' + (message.direction === 'out' ? ' outbound' : '')}>
              {message.kind === 'template' && <span className="wa-template-label">Utility template</span>}
              <p>{message.text || 'Non-text message'}</p>
              {connection.canMedia === true && message.attachment === true && message.direction === 'in' &&
                <DownloadAttachment api={api} threadId={row.id} messageId={message.id} locked={locked} />}
              <div><time>{stamp(message.at)}</time>
                <span>{message.direction === 'in' ? 'Received' : whatsappMessageStatus(message)}</span></div>
            </article>)}
          </div>
          <MetaComposer key={row.id} api={api} row={row} connection={connection} policy={policy} draft={draft}
            edit={edit} now={now} locked={locked} submit={submit} uncertain={uncertain[selected]} clear={() => {
              edit(''); setUncertain(current => ({ ...current, [selected]: false }));
            }} />
        </> : <p className="wa-empty">Choose a conversation to read the latest messages.</p>}
      </div>
    </section>
  </>;
}
