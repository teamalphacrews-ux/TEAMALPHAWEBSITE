import { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, LockKeyhole, Paperclip, Send } from 'lucide-react';
import { assignment, assignmentOf, priorities, readAttachment, statuses, ticketChanges } from './supportConsoleData';
import { useSupportData, useSupportSubmit } from './useSupportData';
import { DateStamp, HelpDialog, LoadState, Select } from './SupportControls';
import { PriorityBadge } from './PlatformSupport';

function Attachments({ files }) {
  return files?.map((file, i) => <details key={i}>
    <summary><Paperclip size={15}/> {file.name}</summary>
    <p dir="auto">{file.text}</p>
  </details>);
}

function TicketHistory({ ticket }) {
  const { name, email, studio, createdAt, description, attachments, messages, notes, events, history } = ticket;
  return <>
    <h3>{ticket.subject}</h3>
    {ticket.prioritySupport && <PriorityBadge/>}
    <small>{[name, studio].filter(Boolean).join(' · ')}</small>
    <small>{email}</small>
    <div className="psMessage"><DateStamp value={createdAt}/><p dir="auto">{description}</p>
      {Object.entries({ impact: 'Impact', expected: 'Expected', actual: 'What happened', steps: 'Steps tried', errorRef: 'Error reference' })
        .map(([key, label]) => ticket[key] && <p key={key}><b>{label}</b><br/>{ticket[key]}</p>)}
      <Attachments files={attachments}/>
    </div>
    {Boolean(history?.length || events?.length) && <details>
      <summary>Issue history</summary>
      {history?.map((line, i) => <p key={i}>{line}</p>)}
      {events?.map((event, i) => <div key={i} className="psHistory">
        <span>{event.action.replaceAll('_', ' ')}{event.status && ' · ' + statuses[event.status]}</span>
        <DateStamp value={event.createdAt}/>
      </div>)}
    </details>}
    {messages?.map((message, i) => <div className="psMessage" key={i}>
      <b>{message.author === 'member' ? (name || 'Member') : 'Support'}</b>
      <DateStamp value={message.createdAt}/><p dir="auto">{message.text}</p>
      <Attachments files={message.attachments}/>
    </div>)}
    {!messages?.length && ticket.reply && <div className="psMessage"><b>Support</b><p>{ticket.reply}</p></div>}
    {!!notes?.length && <details className="psPrivate">
      <summary><LockKeyhole size={14}/> Private notes ({notes.length})</summary>
      {notes.map((note, i) => <div className="psMessage" key={i}><DateStamp value={note.createdAt}/><p>{note.text}</p></div>)}
    </details>}
  </>;
}

function TicketComposer({ ticket, saving }) {
  const [draft, setDraft] = useState({
    mode: 'reply', reply: '', note: '', attachment: null,
    status: ticket.status, priority: ticket.priority, assignment: assignmentOf(ticket),
  });
  const [reading, setReading] = useState(false);
  const attempt = useRef(null);
  const { busy, submit, setError, error } = saving;
  const patch = fields => setDraft(prev => ({ ...prev, ...fields }));
  const privateNote = draft.mode === 'note';
  const changes = ticketChanges(ticket, draft);
  const closeLabel = { resolved: 'Reply and resolve', closed: 'Reply and close' }[changes?.status];
  const label = privateNote ? 'Save note' : closeLabel || (changes?.reply ? 'Send reply' : 'Save changes');
  const endState = draft.status !== ticket.status && ['resolved', 'closed'].includes(draft.status);

  async function attach(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError(''); setReading(true); patch({ attachment: null });
    try { patch({ attachment: await readAttachment(file) }); }
    catch (reason) { setError(reason.message); }
    finally { setReading(false); }
  }
  function send(event) {
    event.preventDefault();
    if (!changes || reading || busy) return;
    const signature = JSON.stringify(changes);
    if (attempt.current?.signature !== signature) attempt.current = { signature, id: crypto.randomUUID() };
    submit('/help/tickets/' + encodeURIComponent(ticket.id) + '/update',
      { requestId: attempt.current.id, ...changes },
      privateNote ? 'Private note saved.' : changes.reply ? 'Reply sent.' : 'Ticket updated.');
  }
  return <form onSubmit={send}>
    <fieldset disabled={busy || reading}>
      <div className="psControls">
        <Select label="Assignment" name="assignment" value={draft.assignment} choices={assignment} change={value => patch({ assignment: value })}/>
        <Select label="Priority" name="priority" value={draft.priority} choices={priorities} change={value => patch({ priority: value })}/>
      </div>
      <div className="switch" role="group" aria-label="Message visibility">
        {['reply', 'note'].map(mode => <button key={mode} type="button" aria-pressed={draft.mode === mode}
          onClick={() => { setError(''); patch({ mode }); }}>
          {mode === 'note' ? <><LockKeyhole size={15}/>Private note</> : 'Reply'}
        </button>)}
      </div>
      {privateNote ? <label className="psPrivate">Private note for support staff
        <textarea name="note" required rows={4} maxLength={4000} value={draft.note} onChange={e => patch({ note: e.target.value })}/>
        <small>Only staff can see this. The user’s ticket status stays unchanged.</small>
      </label> : <>
        <Select label="Status" name="status" value={draft.status} choices={statuses} change={value => patch({ status: value })}/>
        <label>Reply to the user{endState && ' (required)'}
          <textarea name="reply" rows={4} maxLength={4000} required={endState} value={draft.reply} onChange={e => patch({ reply: e.target.value })}/>
          <small>Replies and attachments are visible to this user. Never include sensitive information.</small>
        </label>
        {draft.attachment ? <>
          <Attachments files={[draft.attachment]}/>
          <button type="button" className="quiet" onClick={() => patch({ attachment: null })}>Remove attachment</button>
        </> : <label>Attach a text file (up to 8 KB)
          <input type="file" accept=".txt,text/plain" onChange={attach}/>
        </label>}
      </>}
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button type="submit" className="primary" disabled={!changes}>
          {!privateNote && changes?.reply && <Send size={16}/>}{busy ? 'Saving…' : label}
        </button>
      </div>
    </fieldset>
  </form>;
}

function TicketDialog({ selected, request, close, onSuccess }) {
  const result = useSupportData(request, '/help/tickets/' + encodeURIComponent(selected.id));
  const saving = useSupportSubmit(request, onSuccess);
  return <HelpDialog title={selected.number || 'Support ticket'} busy={saving.busy} close={close}>
    {result.data ? <>
      <TicketHistory ticket={result.data.ticket}/>
      <TicketComposer ticket={result.data.ticket} saving={saving}/>
    </> : <LoadState result={result}/>}
  </HelpDialog>;
}

export default function TicketInbox({ request, refresh, onChanged }) {
  const [query, setQuery] = useState({ status: 'all', priority: 'all', assignment: 'all', page: 1 });
  const [selected, setSelected] = useState(null);
  const [notice, setNotice] = useState('');
  const result = useSupportData(request, '/help/tickets?' + new URLSearchParams(query), refresh);
  const data = result.data;
  function filter(fields) {
    setNotice('');
    setQuery({ ...query, page: 1, ...fields });
  }
  function saved(message) { setSelected(null); setNotice(message); onChanged(); }

  return <section className="panel">
    <div className="psControls psFilters">
      <Select label="Status" name="status" value={query.status} choices={{ all: 'All statuses', ...statuses }} change={status => filter({ status })}/>
      <Select label="Priority" name="priority" value={query.priority} choices={{ all: 'All priorities', ...priorities }} change={priority => filter({ priority })}/>
      <Select label="Assignment" name="assignment" value={query.assignment} choices={{ all: 'Everyone', ...assignment }} change={value => filter({ assignment: value })}/>
    </div>
    {notice && <div role="status" className="psNotice">{notice}</div>}
    {!data ? <LoadState result={result}/> : <>
      {data.tickets.length === 0 && <div className="psEmpty"><h2>No matching tickets</h2>
        <button className="quiet" onClick={() => filter({ status: 'all', priority: 'all', assignment: 'all' })}>Show all tickets</button></div>}
      {data.tickets.map(ticket => <button className="psRecord psInboxRow" key={ticket.id} onClick={() => setSelected(ticket)}>
        <span className="psText">
          {ticket.prioritySupport && <PriorityBadge/>}
          <small>{[ticket.number, ticket.studio, ticket.name || ticket.email].filter(Boolean).join(' · ')}</small>
          <b>{ticket.subject}</b>
        </span>
        <span className="psTags">
          <span className="psStatus" data-state={ticket.priority}>{priorities[ticket.priority]}</span>
          <span className="psStatus" data-state={statuses[ticket.status]}>{statuses[ticket.status]}</span>
        </span>
        <span className="psWhen"><small>{assignment[assignmentOf(ticket)]}</small><DateStamp value={ticket.updatedAt || ticket.createdAt}/></span>
        <ChevronRight className="psArrow" size={17}/>
      </button>)}
      {(data.total > 0 || query.page > 1) && <div className="paginator between">
        <small>{data.total} {data.total === 1 ? 'ticket' : 'tickets'} · Page {query.page}</small>
        <div className="tools">
          <button aria-label="Previous page" className="icon" disabled={query.page === 1} onClick={() => filter({ page: query.page - 1 })}><ChevronLeft size={18}/></button>
          <button aria-label="Next page" className="icon" disabled={query.page * data.pageSize >= data.total} onClick={() => filter({ page: query.page + 1 })}><ChevronRight size={18}/></button>
        </div>
      </div>}
    </>}
    {selected && <TicketDialog selected={selected} close={() => setSelected(null)} request={request} onSuccess={saved}/>}
  </section>;
}
