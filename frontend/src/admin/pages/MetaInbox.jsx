import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, BadgeCheck, CalendarDays, Check, CheckCheck, CircleAlert, Clock3, Contact,
  FileText, Inbox, Megaphone, Paperclip, LockKeyhole, MessageCircle, Moon, NotebookPen, RefreshCw, Reply,
  Search, Send, Settings2, ShieldCheck, Sparkles, Star, Sun, UserRound, X,
} from 'lucide-react';
import { whatsappRequestId } from '../../utils/whatsappData';
import { conversationKey, filterThreads, localRequest, messageDraft, readInboxPages, replyState, reviewKey, threadAction } from '../../utils/metaInbox';
import { Attachment, Campaigns } from '../components/integrations/MetaTools';
import MetaSetup from '../components/integrations/MetaSetup';
import './metaInbox.css';

const money = n => Number.isFinite(n) ? '₹' + n.toLocaleString('en-IN') : 'Not provided';
const stamp = ms => ms ? new Date(ms).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '';
const dateLabel = date => date ? new Date(date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Date pending';
const title = item => item.name || item.client?.name || item.phone || 'WhatsApp contact';
const clean = value => String(value || '').replaceAll('_', ' ');
const stages = {
  Enquiry: ['quote', 'Review quote'], Quoted: ['accept', 'Simulate acceptance'],
  Accepted: ['advance', 'Simulate advance'], Booked: ['edit', 'Start editing'], Editing: ['deliver', 'Mark delivered'],
};

function Dialog({ children, label, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    el.showModal();
    return () => el.close();
  }, []);
  return <dialog aria-label={label} ref={ref} onCancel={event => { event.preventDefault(); onClose(); }}>{children}</dialog>;
}

function Avatar({ thread }) {
  const name = title(thread);
  const letters = name.split(/\s+/).filter(w => /\p{L}/u.test(w)).slice(0, 2).map(w => w[0]).join('');
  return <span aria-hidden="true" className={'mc-avatar mc-tone-' + name.charCodeAt(0) % 4}>{letters.toUpperCase() || <UserRound size={17} />}</span>;
}

function Conversations({ data, current, choose, loadMore }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All');
  const [count, setCount] = useState(30);
  const list = filterThreads(data.threads, query, filter, data.now);
  return <aside className="mc-list" aria-label="Conversations">
    <div className="mc-list-head">
      <div className="mc-row">
        <h2>Inbox <span>{list.length}</span></h2>
        <select aria-label="Filter conversations" value={filter} onChange={e => setFilter(e.target.value)}>
          {['All', 'Unread', 'Priority', 'Unassigned', 'Due', 'Snoozed', 'Resolved', 'Failed'].map(x => <option key={x}>{x}</option>)}
        </select>
      </div>
      <label className="mc-search"><Search size={15} />
        <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search clients, city or label" aria-label="Search conversations" />
      </label>
    </div>
    <div className="mc-list-body">
      {list.slice(0, count).map(t => {
        const last = t.messages.at(-1);
        return <button key={t.id} className="mc-contact" onClick={() => choose(t.id)} aria-current={t.id === current ? 'true' : undefined}>
          <Avatar thread={t} />
          <span className="mc-summary">
            <span><strong>{title(t)}</strong>{t.client?.priority && <Star size={12} fill="currentColor" aria-label="Priority" />}<time>{stamp(last?.at)}</time></span>
            <span><small>{last?.text || clean(last?.kind) || 'No messages'}</small>{t.unread > 0 && <b aria-label={t.unread + ' unread'}>{t.unread}</b>}</span>
            <span><em>{t.status === 'resolved' ? 'Resolved' : t.client?.stage || 'Open'}</em>{t.snoozeUntil > data.now ? 'Snoozed' : t.source}</span>
          </span>
        </button>;
      })}
      {!list.length && <p className="mc-empty">No matching conversations</p>}
      {list.length > count ? <button onClick={() => setCount(count + 30)}>Show more</button>
        : data.nextCursor && <button onClick={() => { setCount(count + 60); loadMore(); }}>Load older conversations</button>}
    </div>
  </aside>;
}

function Client({ data, thread, action, busy, close }) {
  const c = thread.client || {};
  const [note, setNote] = useState('');
  const [label, setLabel] = useState('');
  const [confirm, setConfirm] = useState(null);
  const next = stages[c.stage];
  const revision = c.quoteRevision;
  const reviewed = reviewKey(data, thread);
  const outdated = confirm && confirm.reviewed !== reviewed;
  const disabled = busy || !data.connection.connected;
  const details = [
    ['Event date', dateLabel(c.date)], ['Venue', c.venue || c.city || 'Pending'],
    ['Coverage', c.services?.join(' & ') || 'Pending'], ['Calendar', c.availability || 'Unknown'],
    ...(data.actor.owner ? [['Budget', money(c.budget)]] : []), ['Source', thread.source || 'WhatsApp'],
  ];
  if (data.actor.owner && c.stage && c.stage !== 'Enquiry') {
    details.push(['Quote', money(c.quoteTotal)], ['Balance', money(c.balance)], ['Receipts', c.receipts || 0]);
  }
  return <section className="mc-client" aria-label="Client details">
    <div className="mc-row"><h2>Client details</h2>
      {close && <button className="mc-icon" onClick={close} aria-label="Close details"><X size={17} /></button>}
    </div>
    <div className="mc-group">
      <div className="mc-row"><strong>{c.stage || 'Conversation'}</strong>{c.priority && <span className="mc-gold"><Star size={13} /> Priority</span>}</div>
      {c.priorityReason && <p>{c.priorityReason}</p>}
      {(thread.handoff || c.humanRequired) && <p className="mc-warn">Staff follow-up requested</p>}
      <dl className="mc-fields">{details.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
      {!!c.review?.length && <p className="mc-alert">Review {c.review.join(', ')}</p>}
      {data.actor.owner && !thread.blocked && !thread.identityReview && <>
        {next && <button className="mc-primary" disabled={disabled}
          onClick={() => setConfirm({ action: next[0], label: next[1], revision, reviewed })}><FileText size={15} />{next[1]}</button>}
        {['Accepted', 'Booked', 'Editing', 'Delivered'].includes(c.stage) && <button disabled={disabled}
          onClick={() => setConfirm({ action: 'link', label: 'Share Smart Link', reviewed })}>Share Smart Link</button>}
        {confirm && <Dialog label={confirm.label} onClose={() => setConfirm(null)}>
          <div className="mc-stack"><h2>{confirm.label}</h2>
            <p className="mc-warn">Simulation · No real messages or payments</p>
            <dl className="mc-fields">
              <div><dt>Recipient</dt><dd>{title(thread)} · {thread.phone || thread.participant}</dd></div>
              <div><dt>Wedding</dt><dd>{dateLabel(c.date)}</dd></div>
              <div><dt>Quote v{revision}</dt><dd>{money(c.quoteTotal)}</dd></div>
              {confirm.action === 'advance' && <div><dt>Test payment</dt><dd>{money(c.advanceAmount)}</dd></div>}
            </dl>
            {outdated && <p className="mc-alert">This conversation changed. Cancel and review again.</p>}
            <div className="mc-actions"><button onClick={() => setConfirm(null)}>Cancel</button>
              <button className="mc-primary" disabled={disabled || outdated}
                onClick={() => { setConfirm(null); action(confirm.action, confirm.action === 'quote' ? { revision: confirm.revision } : {}, confirm.reviewed); }}>
                {confirm.action === 'quote' ? 'Approve and simulate send' : 'Confirm simulation'}
              </button></div>
          </div>
        </Dialog>}
      </>}
    </div>
    <div className="mc-group">
      {thread.reminderAt > 0 && <p role="status">Follow up {dateLabel(thread.reminderAt)} · {stamp(thread.reminderAt)}</p>}
      <label>Assigned to
        <select disabled={busy} value={thread.assignee || ''} onChange={e => action('assign', { assignee: e.target.value })}>
          <option value="">Unassigned</option>
          {data.agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </label>
      <div className="mc-actions">
        <button disabled={busy} onClick={() => action('snooze')}><Clock3 size={14} />Snooze</button>
        {['Enquiry', 'Quoted'].includes(c.stage) && !thread.blocked &&
          <button disabled={disabled || !thread.consent?.marketing || !!thread.reminderAt} title="Requires marketing consent" onClick={() => action('remind')}><CalendarDays size={14} />{thread.reminderAt ? 'Scheduled' : 'Follow up'}</button>}
      </div>
      {thread.snoozeUntil > data.now && <p>Snoozed until {dateLabel(thread.snoozeUntil)} · {stamp(thread.snoozeUntil)}</p>}
      {!!thread.labels?.length && <p>{thread.labels.join(' · ')}</p>}
      <form className="mc-actions" onSubmit={async e => { e.preventDefault(); if (await action('label', { text: label.trim() })) setLabel(''); }}>
        <input aria-label="Client label" placeholder="Add label" maxLength={30} value={label} onChange={e => setLabel(e.target.value)} />
        <button disabled={busy || !label.trim()}>Add</button>
      </form>
    </div>
    {data.actor.owner && <div className="mc-group">
      <h3><ShieldCheck size={14} />Written permission</h3>
      {['utility', 'marketing'].map(scope => <label key={scope}>
        <input type="checkbox" checked={!!thread.consent?.[scope]} disabled={busy}
          onChange={e => action('consent', { scope, granted: e.target.checked, source: 'written' })} />
        {scope === 'utility' ? 'Booking updates' : 'Marketing messages'}
      </label>)}
      {thread.blocked ? <p>Client opted out</p> : <button disabled={busy} onClick={() => action('block')}>Record opt-out</button>}
    </div>}
    <div className="mc-group mc-notes">
      <h3><LockKeyhole size={14} />Team notes</h3>
      {thread.notes?.map((n, i) => <p key={n.at + '-' + i}>{n.text}<small>{data.agents.find(a => a.id === n.by)?.name || 'Staff'} · {stamp(n.at)}</small></p>)}
      <textarea aria-label="Private team note" placeholder="Visible only to your team" rows={2} maxLength={1000} value={note} onChange={e => setNote(e.target.value)} />
      <button disabled={busy || !note.trim()} onClick={async () => { if (await action('note', { text: note.trim() })) setNote(''); }}><NotebookPen size={14} />Save note</button>
    </div>
  </section>;
}

function Conversation({ api, data, thread, action, send, busy, draft, update, back, details, offline }) {
  const history = useRef(null);
  const sticky = useRef(true);
  const [language, setLanguage] = useState('en');
  const [preview, setPreview] = useState(null);
  async function previewClient(token) {
    try {
      const result = await api('POST', '/threads/' + encodeURIComponent(thread.id) + '/client-preview', { token });
      setPreview({ ...result, reviewed: reviewKey(data, thread) });
    } catch (e) { setPreview({ error: e.message || 'This link is unavailable.' }); }
  }
  const [attaching, setAttaching] = useState(false);
  const [picker, setPicker] = useState(false);
  const latest = thread.messages.at(-1)?.id;
  useEffect(() => {
    const el = history.current;
    if (sticky.current) el.scrollTop = el.scrollHeight;
  }, [latest]);

  const policy = replyState(thread, data.now);
  const stale = draft.version !== undefined && draft.version !== thread.version;
  const body = messageDraft(draft, thread, data.now, data.templates);
  const blocked = busy || offline || !data.features?.send || !data.connection.connected || policy.blocked;
  const reply = thread.messages.find(m => m.id === draft.replyTo);
  const approved = data.templates.filter(t => t.status.toLowerCase() === 'approved');
  const submit = async () => {
    if (!body || blocked || draft.uncertain) return;
    sticky.current = true;
    await send(body, draft);
  };
  const fill = text => update({ text, version: thread.version });
  return <article className="mc-thread" aria-label="Conversation">
    <div className="mc-chat-head">
      <button className="mc-back mc-icon" onClick={back} aria-label="Back to inbox"><ArrowLeft size={18} /></button>
      <Avatar thread={thread} />
      <div><h2>{title(thread)}</h2><p>{thread.phone || 'WhatsApp contact'}</p></div>
      <button disabled={busy || offline} onClick={() => action(thread.status === 'resolved' ? 'reopen' : 'resolve')}>
        <Check size={15} />{thread.status === 'resolved' ? 'Reopen' : 'Resolve'}</button>
      <button className="mc-details mc-icon" onClick={details} aria-label="Client details"><Contact size={18} /></button>
    </div>
    <div className="mc-history" ref={history} onScroll={e => {
      const el = e.currentTarget;
      sticky.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    }}>
      {thread.messages.map((m, i) => {
        const out = m.direction === 'out';
        const link = out && data.actor.owner && m.text?.match(/^Demo Client Smart Link · valid for 24 hours · #\/demo-client\/([A-Za-z0-9_-]{43})$/);
        const context = thread.messages.find(x => x.id === m.replyTo);
        return <div className="mc-line" key={m.id}>
          {(!i || dateLabel(m.at) !== dateLabel(thread.messages[i - 1]?.at)) && <span className="mc-date">{dateLabel(m.at)}</span>}
          <div className={out ? 'mc-bubble mc-out' : 'mc-bubble'}>
            {m.origin === 'history' && <small>Imported conversation</small>}
            {m.origin === 'echo' && <small>From phone</small>}
            {context && <blockquote>{context.text}</blockquote>}
            {m.kind && m.kind !== 'text' && <small>{clean(m.kind)}</small>}
            {link ? <button onClick={() => previewClient(link[1])}>Preview Client Smart Link</button>
              : <p>{m.text || 'Attachment unavailable in simulation'}</p>}
            <div>{!out && policy.allowed && !draft.media && <button aria-label="Reply to this message" onClick={() => update({ ...draft, template: undefined, replyTo: m.id, version: draft.version ?? thread.version })}><Reply size={14} /></button>}
              <time>{stamp(m.at)}</time>
              {out && <span>{['read', 'delivered'].includes(m.status) ? <CheckCheck size={13} /> : null}
                {m.status === 'unknown' ? 'Unconfirmed' : clean(m.status)}</span>}</div>
          </div>
        </div>;
      })}
      {!thread.messages.length && <p className="mc-empty">No messages yet</p>}
    </div>
    {preview && <Dialog label="Client Smart Link preview" onClose={() => setPreview(null)}>
      <div className="mc-stack">
        <div className="mc-row"><h2>Client Smart Link</h2><button aria-label="Close preview" onClick={() => setPreview(null)}><X size={16} /></button></div>
        {preview.error || preview.reviewed !== reviewKey(data, thread)
          ? <p className="mc-alert" role="alert">{preview.error || 'The client record changed. Open the latest link to review again.'}</p> : <>
          <p className="mc-warn">Simulation · Private preview for {title(thread)}</p>
          <dl className="mc-fields">
            <div><dt>Wedding</dt><dd>{dateLabel(preview.eventDate)}</dd></div>
            <div><dt>Stage</dt><dd>{preview.stage}</dd></div>
            <div><dt>Quote</dt><dd>{preview.quoteNumber}</dd></div>
            <div><dt>Invoice</dt><dd>{preview.invoiceNumber}</dd></div>
            <div><dt>Total</dt><dd>{money(preview.totalPaise / 100)}</dd></div>
            <div><dt>Balance</dt><dd>{money(preview.balancePaise / 100)}</dd></div>
          </dl>
          <button disabled={busy} onClick={async () => { if (await action('revokeLink', {}, preview.reviewed)) setPreview(null); }}>Revoke demo link</button>
        </>}
      </div>
    </Dialog>}
    <div className="mc-compose">
      <div className="mc-tools">
        <span className={policy.allowed ? 'mc-good' : 'mc-gold'}><Clock3 size={13} />{policy.label}</span>
        {data.actor.owner && policy.allowed && <button className="mc-attach" disabled={blocked || !!draft.uncertain || !!draft.text || !!draft.template} aria-label="Attach a test file" onClick={() => setAttaching(true)}><Paperclip size={15} /></button>}
        {!policy.blocked && <button disabled={blocked || !!draft.media} onClick={() => setPicker(true)}><FileText size={14} />Templates</button>}
      </div>
      {attaching && <Dialog label="Choose a test attachment" onClose={() => setAttaching(false)}>
        <Attachment api={api} threadId={thread.id} now={data.now} close={() => setAttaching(false)}
          select={asset => {
            update({ media: { simulation: true, filename: asset.filename, caption: asset.caption, grantId: asset.grantId, expiresAt: asset.expiresAt }, version: thread.version });
            setAttaching(false);
          }} />
      </Dialog>}
      {picker && <Dialog label="Message templates" onClose={() => setPicker(false)}>
        <div className="mc-stack">
          <div className="mc-row"><h2>Message templates</h2><button className="mc-icon" onClick={() => setPicker(false)} aria-label="Close templates"><X size={17} /></button></div>
          {policy.allowed && !draft.uncertain && <>
            <h3>Quick replies</h3>
            {['Could you share the wedding date and venue?', 'Which events and services would you like us to cover?'].map(text =>
              <button key={text} className="mc-template" onClick={() => { fill(text); setPicker(false); }}>{text}</button>)}
          </>}
          <h3>Approved templates</h3>
          <p>Record written permission in Client details first. Templates with unfilled variables are unavailable.</p>
          {approved.map(t => <button key={t.name + t.language} className="mc-template" disabled={/{{/.test(t.body) || !!draft.uncertain || !thread.consent?.[t.category.toLowerCase()]}
            onClick={() => { update({ template: t, version: thread.version }); setPicker(false); }}>
            <strong>{clean(t.name)}</strong><small>{t.language} · {t.category}{!thread.consent?.[t.category.toLowerCase()] ? ' · Permission required' : ''}</small><span>{t.body}</span>
          </button>)}
          {!approved.length && <p>No approved templates</p>}
        </div>
      </Dialog>}
      {draft.uncertain && <p className="mc-alert" role="alert">Check the previous attempt before composing another message. <button onClick={() => update({})}>Checked · clear draft</button></p>}
      {stale && !draft.uncertain && <p className="mc-warn">This chat changed. <button onClick={() => update({ ...draft, version: thread.version })}>Reviewed · keep draft</button></p>}
      {(reply || draft.template || draft.media) && <div className="mc-reply"><span>{draft.media ? (draft.media.expiresAt <= data.now ? 'Attachment expired' : draft.media.filename) : reply?.text || clean(draft.template?.name)}</span><button className="mc-icon" aria-label="Clear selection" onClick={() => update({ text: draft.text, version: draft.version })}><X size={14} /></button></div>}
      <div className="mc-input">
        <textarea rows={2} maxLength={4096} aria-label="Client reply" placeholder={policy.allowed ? 'Write a reply…' : policy.label}
          disabled={blocked || !policy.allowed || !!draft.media || !!draft.template || !!draft.uncertain}
          value={draft.media?.caption || draft.template?.body || draft.text || ''} onChange={e => update({ ...draft, text: e.target.value, version: draft.version ?? thread.version })}
          onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') submit(); }} />
        <div className="mc-actions">
          {policy.allowed && !draft.uncertain && !draft.media && data.features?.ai && thread.client?.stage === 'Enquiry' && !thread.client.humanRequired && !thread.handoff && <>
            <button disabled={blocked || !!draft.text || !!draft.template} title="Draft a reply for review" onClick={async () => {
              const r = await action('suggest', { language });
              if (r?.suggestion) fill(r.suggestion);
            }}><Sparkles size={14} />Suggest</button>
            <select aria-label="Suggestion language" disabled={blocked} value={language} onChange={e => setLanguage(e.target.value)}>
              <option value="en">EN</option><option value="kn">ಕನ್ನಡ</option><option value="hi">हिन्दी</option>
            </select>
          </>}
          <button className="mc-primary" onClick={submit} disabled={blocked || !body || !!draft.uncertain}><Send size={15} />Simulate send</button>
        </div>
      </div>
    </div>
  </article>;
}

export default function MetaInbox({ api = localRequest, initialSetup = false, theme, standalone = true, replay = false }) {
  const [data, setData] = useState(replay?.simulation === true ? replay : null);
  const [target, setTarget] = useState('');
  const [open, setOpen] = useState(Boolean(replay));
  const [drafts, setDrafts] = useState({});
  const [panel, setPanel] = useState(initialSetup ? 'setup' : '');
  const [override, setOverride] = useState('');
  const dark = (override || theme || (standalone ? 'dark' : '')) === 'dark';
  const [error, setError] = useState('');
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const pages = useRef(1);
  const pending = useRef(false);

  const refresh = useCallback(async () => {
    const request = ++generation.current;
    try {
      const response = await readInboxPages(api, pages.current);
      if (request !== generation.current) return;
      setData(response);
      setTarget(before => response.threads.some(t => t.id === before) ? before : response.threads[0]?.id || '');
      setOffline(false);
    } catch (e) {
      if (request === generation.current) {
        pages.current = 1;
        setData(null);
        setOffline(true);
        setError(e.message || 'Check access to your simulated workspace.');
      }
    }
  }, [api]);
  useEffect(() => {
    const invalidate = () => { ++generation.current; };
    const update = () => { if (document.visibilityState !== 'hidden' && !pending.current) refresh(); };
    update();
    const timer = setInterval(update, 9000);
    document.addEventListener('visibilitychange', update);
    window.addEventListener('online', update);
    return () => {
      invalidate();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('online', update);
    };
  }, [refresh]);

  const selected = data?.threads.find(t => t.id === target) || data?.threads[0];
  const key = conversationKey(data, selected);
  const account = JSON.stringify([data?.studio.id, data?.actor.id]);
  const update = draft => setDrafts(old => ({ ...old, [key]: draft }));
  const mutate = async (id, route, payload) => {
    if (pending.current || offline) return;
    pending.current = true;
    ++generation.current;
    setBusy(true);
    setError('');
    try {
      const response = await api('POST', '/threads/' + encodeURIComponent(id) + '/' + route, payload);
      await refresh();
      return response || {};
    } catch (e) {
      setError(e.message || 'Action unsuccessful. Review the conversation.');
      await refresh();
      return null;
    } finally {
      setBusy(false);
      pending.current = false;
    }
  };
  const action = (name, fields, reviewed) => {
    const payload = threadAction(data, selected, name, fields, reviewed);
    if (!payload) {
      setError('This conversation changed. Review the current client and try again.');
      return null;
    }
    return mutate(selected.id, 'action', payload);
  };
  const send = async (body, draft) => {
    if (pending.current || offline) return;
    const result = await mutate(selected.id, 'send', { ...body, requestId: whatsappRequestId() });
    if (!result || ['unknown', 'uncertain'].includes(result.status || result.message?.status)) update({ ...draft, uncertain: true });
    else update({});
  };
  const close = () => setPanel('');
  const owner = data?.actor.owner;
  const clientProps = { data, thread: selected, action, busy: busy || offline };
  const mode = override || theme || (standalone ? 'dark' : '');
  return <div className={'mc-shell' + (standalone ? ' mc-demo' : '')} data-mode={mode}>
    <header className="mc-banner">
      <span className="mc-logo"><MessageCircle size={23} /></span>
      <div><h1>WhatsApp <span>Business</span></h1>
        <p>{data ? [data.studio.name, data.connection.displayPhone || 'Disconnected'].join(' · ') : 'StudioXOS Connect'}</p></div>
      <span className="mc-warn"><ShieldCheck size={14} />{replay ? 'Read-only replay' : 'Simulation'}</span>
      <div className="mc-buttons">
        {owner && data.features?.campaigns && data.connection.connected && <button className="mc-icon" aria-label="Campaigns and budget" title="Campaigns and budget" onClick={() => setPanel('campaigns')}><Megaphone size={16} /></button>}
        {standalone && <button className="mc-icon" aria-label="Switch theme" onClick={() => setOverride(dark ? 'light' : 'dark')}>{dark ? <Sun size={17} /> : <Moon size={17} />}</button>}
        <button className="mc-icon" disabled={busy} onClick={() => { setError(''); refresh(); }} aria-label="Refresh inbox"><RefreshCw size={16} /></button>
        {owner && <button className="mc-icon" onClick={() => setPanel('setup')} aria-label="Manage connection"><Settings2 size={18} /></button>}
      </div>
    </header>
    {error && <p className="mc-alert" role="alert"><CircleAlert size={15} />{error}<button aria-label="Dismiss alert" onClick={() => setError('')}><X size={15} /></button></p>}
    {!data ? <div className="mc-empty" role="status">{offline ? 'Inbox unavailable. Refresh to retry.' : 'Opening inbox…'}</div>
      : !data.connection.connected ? <div className="mc-empty">
        <Inbox size={32} /><h2>Connect a test sender</h2>
        {owner ? <button className="mc-primary" onClick={() => setPanel('setup')}>Connect WhatsApp Business</button> : <p>Ask the studio owner to connect this inbox.</p>}
      </div> : <div className={'mc-board' + (open ? ' mc-active' : '')}>
        <Conversations data={data} current={selected?.id} loadMore={() => { pages.current++; refresh(); }} choose={id => {
          if (busy) return;
          setTarget(id);
          setOpen(true);
          close();
          if (data.threads.find(t => t.id === id)?.unread) mutate(id, 'action', { action: 'read' });
        }} />
        {selected ? <>
          <Conversation api={api} key={key} {...clientProps} offline={offline} send={send} draft={drafts[key] || {}} update={update}
            back={() => setOpen(false)} details={() => setPanel('details')} />
          <div className="mc-profile"><Client key={key} {...clientProps} /></div>
        </> : <div className="mc-empty">New client messages will appear here.</div>}
      </div>}
    {data?.usage && <footer><span><BadgeCheck size={14} />{offline ? 'Offline · sending paused' : 'Local demo · no charges'}</span>
      <span>{data.usage.delivered} delivered · {data.usage.failed} failed · {data.usage.unknown} unconfirmed</span>
    </footer>}
    {panel === 'campaigns' && owner && data.features?.campaigns && data.connection.connected && <Dialog label="Campaigns and budget" onClose={close}>
      <Campaigns key={account} api={api} data={data} close={close} refresh={refresh} />
    </Dialog>}
    {panel === 'setup' && owner && <Dialog label="Manage WhatsApp Business" onClose={close}>
      <MetaSetup key={account} api={api} connection={data.connection} studio={data.studio} onClose={close} refresh={refresh} />
    </Dialog>}
    {panel === 'details' && selected && <Dialog label="Client details" onClose={close}>
      <Client key={key} {...clientProps} close={close} />
    </Dialog>}
  </div>;
}
