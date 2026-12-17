import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Paperclip, RefreshCw, Send } from 'lucide-react';
import { saasRequest } from '../../../saas/api';
import StudioButton from './StudioButton';
import { previewFields, readEvidence, statuses, ticketFields, ticketPayload } from './supportTicket';

const date = value => new Date(value).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const replyFields = [['text', 'Your reply', 4000]];
const failure = error => error.status ? error.message : 'Connection interrupted. Please check your network and try again.';

function Evidence({ attachments }) {
  return attachments?.map((file, index) => <details key={index}>
    <summary>{file.name}</summary><p dir="auto">{file.text}</p>
  </details>);
}

function TicketEditor({ token, draft, action, setBusy, onSaved, onCancel, onRefresh, onExisting }) {
  const creating = action === 'submit';
  const [values, setValues] = useState(() => creating ? previewFields(draft) : { text: '' });
  const [attachment, setAttachment] = useState(null);
  const [reading, setReading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [expiredToken, setExpiredToken] = useState(null);
  const needsRefresh = creating && expiredToken !== null && expiredToken === draft.previewToken;
  const pending = useRef(null);
  const submission = useRef(null);
  const fileInput = useRef(null);
  const fields = creating ? ticketFields : replyFields;
  const label = creating ? 'Submit ticket' : action === 'reopen' ? 'Reopen ticket' : 'Send reply';
  const incomplete = creating ? !values.subject.trim() || !values.description.trim() : !values.text.trim();
  useEffect(() => () => pending.current?.abort(), []);

  async function attach(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    setError(''); setReading(true);
    try { setAttachment(await readEvidence(file)); }
    catch (problem) { setError(problem.message); }
    finally { setReading(false); }
  }

  async function runRequest(task) {
    if (pending.current || reading) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true); setSending(true); setError('');
    const timer = setTimeout(() => controller.abort(), 25000);
    try { await task(controller.signal); }
    catch (problem) {
      if (needsRefresh) setError(failure(problem));
      else if (creating && ([409, 410].includes(problem.status) || problem.code === 'preview_expired')) {
        setExpiredToken(draft.previewToken);
      } else setError(controller.signal.aborted || !problem.status
        ? 'We couldn’t confirm delivery. Check My tickets or retry here with the same details.'
        : failure(problem));
    } finally {
      clearTimeout(timer);
      pending.current = null;
      setBusy(false); setSending(false);
    }
  }

  function refreshPreview(event) {
    if (!event.isTrusted || !needsRefresh) return;
    return runRequest(async signal => {
      const data = await saasRequest('/help/issues/' + draft.issueId + '/preview', {
        method: 'POST', expectedToken: token, signal, body: {},
      });
      if (data.ticketId) return onExisting(data.ticketId);
      if (data.issueId !== draft.issueId || !data.previewToken || data.previewToken === expiredToken) throw new Error();
      // Keep this editor mounted so a new proof never overwrites reviewed details.
      onRefresh(data);
    });
  }

  function send(event) {
    // Only a real pointer, keyboard or assistive technology activation can submit.
    // No form submission, chat handler, automatic retry or effect invokes this.
    if (!event.isTrusted || incomplete || needsRefresh) return;
    return runRequest(async signal => {
      const path = creating ? '/help/tickets' : '/help/tickets/' + draft.id + '/' + action;
      const payload = {
        ...ticketPayload(values), attachments: attachment ? [attachment] : [],
        ...(creating ? { issueId: draft.issueId, previewToken: draft.previewToken } : {}),
      };
      const signature = JSON.stringify([path, payload]);
      if (submission.current?.signature !== signature) submission.current = { signature, requestId: crypto.randomUUID() };
      const data = await saasRequest(path, {
        method: 'POST', expectedToken: token, signal, submitTicket: creating,
        body: { ...payload, requestId: submission.current.requestId },
      });
      if (!data.ticket?.id) throw new Error();
      submission.current = null;
      setAttachment(null);
      if (!creating) setValues({ text: '' });
      onSaved(data.ticket, data.existing);
    });
  }

  return <div className="sx-ticket-form">
    {fields.map(([key, name, max]) => {
      const Input = key === 'subject' ? 'input' : 'textarea';
      const optional = creating && !['subject', 'description'].includes(key);
      return <label key={key} className="studio-field"><span>{name}{optional && <small> (optional)</small>}</span>
        <Input className="studio-input" autoComplete="off" dir="auto" disabled={sending} maxLength={max}
          rows={key === 'description' || key === 'text' ? 4 : 2} required={!optional}
          value={values[key]} onChange={event => { setValues({ ...values, [key]: event.target.value }); setError(''); }} />
      </label>;
    })}
    <p className="sx-support-note">Leave out passwords, sign-in codes, payment details and private client links.</p>
    {attachment ? <div className="sx-ticket-file">
      <p dir="auto">{attachment.text}</p>
      <StudioButton variant="ghost" type="button" disabled={sending} onClick={() => { setAttachment(null); setError(''); }}>Remove attachment</StudioButton>
    </div> : <div>
      <input type="file" hidden ref={fileInput} accept=".txt,text/plain" aria-label="Choose plain text attachment" onChange={attach} />
      <StudioButton type="button" variant="outline" icon={Paperclip} disabled={sending || reading} onClick={() => fileInput.current?.click()}>Attach text file</StudioButton>
      <small>Optional · One .txt file up to 8 KB. Review it before sending.</small>
    </div>}
    {error && <p className="sx-ticket-error" role="alert">{error}</p>}
    {needsRefresh && <>
      <p className="sx-support-note" role="alert">This preview has expired. Refresh it to keep your edits and review them before submitting.</p>
      <StudioButton type="button" icon={RefreshCw} loading={sending} loadingLabel="Refreshing preview"
        disabled={reading} onClick={refreshPreview}>Refresh preview</StudioButton>
    </>}
    {expiredToken && !needsRefresh && <p className="sx-support-note" role="status">Preview refreshed. Check your edits, then select Submit ticket.</p>}
    <div className="sx-ticket-actions">
      {creating && <StudioButton type="button" variant="ghost" disabled={sending} onClick={onCancel}>Discard draft</StudioButton>}
      <StudioButton type="button" variant="primary" icon={Send} disabled={incomplete || reading || needsRefresh} loading={sending && !needsRefresh}
        loadingLabel="Sending" onClick={send}>{label}</StudioButton>
    </div>
  </div>;
}

export function TicketPreview({ token, draft, setBusy, onSelect, onCancel, onRefresh }) {
  return <>
    <h3>Ticket preview</h3>
    <p className="sx-support-note">{draft.priority === 'urgent' && <strong>Urgent review. </strong>}
      Edit or remove details before sending this report to Studio X OS support. Your full chat is not attached.</p>
    <TicketEditor action="submit" token={token} draft={draft} setBusy={setBusy} onRefresh={onRefresh}
      onExisting={id => onSelect(id, undefined, true)}
      onSaved={(ticket, existing) => onSelect(ticket.id, ticket, existing)} onCancel={onCancel} />
  </>;
}

function TicketDetail({ ticket, token, setBusy, onSaved }) {
  const finished = ticket.status === 'resolved' || ticket.status === 'closed';
  return <>
    <div>
      <div className="sx-ticket-status"><strong>{statuses[ticket.status]}</strong> · {ticket.number}</div>
      <h3 dir="auto">{ticket.subject}</h3>
      <small>Opened {date(ticket.createdAt)}</small>
    </div>
    <article className="sx-ticket-message">
      <p dir="auto">{ticket.description}</p>
      {ticketFields.slice(2).map(([field, title]) => ticket[field] && <div key={field}>
        <strong>{title}</strong><p dir="auto">{ticket[field]}</p>
      </div>)}
      <Evidence attachments={ticket.attachments} />
    </article>
    {!!ticket.events?.length && <details>
      <summary>Progress history</summary>
      {ticket.events.map((event, index) => <p key={index}>{event.action} · {statuses[event.status]}<small>{date(event.createdAt)}</small></p>)}
    </details>}
    {ticket.reply && !ticket.messages?.length && <article className="sx-ticket-message"><strong>Studio X OS support</strong><p dir="auto">{ticket.reply}</p></article>}
    {ticket.messages?.map((message, index) => <article key={index} className="sx-ticket-message">
      <strong>{message.author === 'staff' ? 'Studio X OS support' : 'You'}</strong>
      <small>{date(message.createdAt)}</small>
      <p dir="auto">{message.text}</p>
      <Evidence attachments={message.attachments} />
    </article>)}
    {finished && <p className="sx-support-note">Still unresolved? Tell us what’s happening to reopen this ticket.</p>}
    <TicketEditor token={token} draft={ticket} action={finished ? 'reopen' : 'reply'} setBusy={setBusy} onSaved={onSaved} />
  </>;
}

export function SupportTickets({ token, initial, active, markTicketsRead, setBusy, onSelect }) {
  const { id } = initial;
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(initial.ticket ? { ticket: initial.ticket } : null);
  const [feedback, setFeedback] = useState(null);
  // Revisiting this ticket from chat keeps its reply draft but clears prior feedback.
  const notice = feedback?.selection === initial ? feedback.message
    : initial.existing ? 'This issue already has a ticket. Add a reply below.' : initial.ticket ? 'Ticket submitted.' : '';
  const setNotice = message => setFeedback({ selection: initial, message });
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [busy, setWorking] = useState(false);
  const read = useRef(null);
  const saving = value => {
    // A refresh started before this reply may return after the write.
    if (value) read.current?.abort();
    setWorking(value); setBusy(value);
  };
  const refresh = () => { setError(''); setNotice(''); setRevision(value => value + 1); };
  const navigate = next => { setResult(null); setPage(next); };

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    read.current = controller;
    const timer = setTimeout(() => {
      if (controller.signal.aborted) return;
      controller.abort(); setError('Loading took too long. Please retry.');
    }, 20000);
    const path = id ? '/help/tickets/' + id : '/help/tickets?page=' + page;
    saasRequest(path, { expectedToken: token, signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        if (id ? data.ticket?.id !== id : !Array.isArray(data.tickets)) throw new Error();
        setError(''); setResult(data);
        if (!id && page === 1) markTicketsRead(data.ticketUpdateAt);
      })
      .catch(problem => {
        if (controller.signal.aborted) return;
        if ([401, 403, 404].includes(problem.status)) setResult(null);
        setError(failure(problem));
      })
      .finally(() => clearTimeout(timer));
    return () => { controller.abort(); clearTimeout(timer); };
  }, [active, id, token, page, revision, markTicketsRead]);

  const pages = Math.ceil(result?.total / result?.pageSize);
  return <>
    <div className="sx-ticket-toolbar">
      {id ? <StudioButton type="button" variant="ghost" icon={ChevronLeft} disabled={busy} onClick={() => onSelect()}>All tickets</StudioButton> : <h3>My tickets</h3>}
      <StudioButton type="button" variant="icon" icon={RefreshCw} label={id ? 'Refresh ticket' : 'Refresh tickets'} disabled={busy} onClick={refresh} />
    </div>
    {notice && <p className="sx-support-note" role="status">{notice}</p>}
    {error && <p className="sx-ticket-error" role="alert">{error}</p>}
    {!result && !error && <p role="status">Loading support tickets…</p>}
    {result && (id ? <TicketDetail ticket={result.ticket} token={token} setBusy={saving} onSaved={ticket => {
      setError(''); setResult({ ticket }); setNotice('Reply added.');
    }} /> : <>
      {result.tickets.length ? <div>{result.tickets.map(ticket =>
        <button type="button" className="sx-ticket-select" key={ticket.id} onClick={() => onSelect(ticket.id)}>
          <span><small>{ticket.number} · {statuses[ticket.status]}</small><strong dir="auto">{ticket.subject}</strong>
            <small>Updated {date(ticket.updatedAt)}</small></span><ChevronRight size={17} aria-hidden="true" />
        </button>)}</div> : <p className="sx-support-note">No tickets yet. Ask StudioXOS for help with a problem.</p>}
      {(page > 1 || pages > 1) && <div className="sx-ticket-toolbar">
        <StudioButton type="button" label="Previous page" variant="icon" icon={ChevronLeft} disabled={page === 1} onClick={() => navigate(page - 1)} />
        <span>Page {page} of {Math.max(page, pages)}</span>
        <StudioButton type="button" label="Next page" variant="icon" icon={ChevronRight} disabled={page >= pages} onClick={() => navigate(page + 1)} />
      </div>}
      <p className="sx-support-note">Only your tickets in this workspace are shown. Resolved tickets are kept for 90 days.</p>
    </>)}
  </>;
}
