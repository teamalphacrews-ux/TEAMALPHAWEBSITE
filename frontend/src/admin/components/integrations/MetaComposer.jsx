import { useEffect, useRef, useState } from 'react';
import { Download, FileText, Paperclip, Send, X } from 'lucide-react';
import {
  acceptedMedia, downloadAttachment, fileBody, prepareAttachment, replyBody,
  consentPurposes, consentSources, eligibleConsentMessage, templateBody, templateCatalog,
  templatePreview, validTemplateValues,
} from '../../../utils/metaCommercial';
import './metaComposer.css';

export function DownloadAttachment({ api, threadId, messageId, locked }) {
  const task = useRef(null);
  const [state, setState] = useState('');
  useEffect(() => () => task.current?.abort(), [api]);
  async function save() {
    if (task.current || locked) return;
    const controller = new AbortController();
    task.current = controller;
    setState('loading');
    try {
      const data = await api('/threads/' + threadId + '/media/' + messageId, undefined, controller.signal);
      if (controller.signal.aborted) return;
      downloadAttachment(data);
      setState('');
    } catch {
      if (!controller.signal.aborted) setState('failed');
    } finally {
      task.current = null;
    }
  }
  return <>
    <button type="button" className="wa-media-download" disabled={locked || state === 'loading'} onClick={save}>
      <Download size={15} aria-hidden="true" />{state === 'loading' ? 'Downloading…' : 'Download attachment'}
    </button>
    {state === 'failed' && <p role="alert">Could not download this file. It may have expired.</p>}
  </>;
}

const emptyRecord = { source: '', purpose: '', localTime: '', messageId: '' };

function TemplateEditor({ api, row, connection, locked, submit, now }) {
  const [items, setItems] = useState(null);
  const [failed, setFailed] = useState(false);
  const [choice, select] = useState('');
  const [values, setValues] = useState([]);
  const [consent, setConsent] = useState(false);
  const [record, setRecord] = useState(emptyRecord);
  useEffect(() => {
    const controller = new AbortController();
    api('/templates', undefined, controller.signal).then(templateCatalog).then(result => {
      if (!controller.signal.aborted) setItems(result);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [api]);
  if (failed) return <p role="alert">Could not load templates. Close and reopen the template picker to try again.</p>;
  if (!items) return <p role="status">Loading approved templates…</p>;
  if (!items.length) return <p role="status">No approved utility templates with a text body are available for this studio.</p>;
  const template = items[choice];
  const preview = template && templatePreview(template.body, values);
  const { source, purpose, localTime, messageId } = record;
  const linked = source === 'whatsapp';
  const messages = row.messages.filter(m => eligibleConsentMessage(m, now));
  const selectedMessage = linked && messages.find(m => m.id === messageId);
  const obtainedAt = linked ? selectedMessage?.at : new Date(localTime).getTime();
  const evidence = { source, purpose, obtainedAt, ...(linked && { messageId }) };
  const build = confirmed => templateBody(row, connection, row.version, template, values, confirmed, evidence, now);
  const ready = !!build(true);

  function update(fields) {
    setRecord(current => ({ ...current, ...fields }));
    setConsent(false);
  }

  function choose(key) {
    select(key);
    setValues(Array(items[key]?.parameters || 0).fill(''));
    setRecord(emptyRecord);
    setConsent(false);
  }
  function send() {
    const body = build(consent);
    if (locked || !body) return;
    setConsent(false);
    submit(body);
  }
  return <div className="wa-template-composer wa-meta-template">
    <select aria-label="Approved template" value={choice} disabled={locked} onChange={event => choose(event.target.value)}>
      <option value="">Choose an approved utility template</option>
      {items.map(({ name, language }, i) => <option key={name + ':' + language} value={i}>{name} · {language}</option>)}
    </select>
    {template && <>
      <p className="wa-template-preview" aria-label="Template preview">{preview}</p>
      {values.map((value, i) => <label key={i}>Parameter {i + 1}
        <input type="text" maxLength={256} disabled={locked} value={value} autoComplete="off"
          onChange={event => {
            const next = event.target.value;
            setValues(current => current.map((v, index) => index === i ? next : v));
            setConsent(false);
          }} />
      </label>)}
      {!validTemplateValues(template, values) && values.every(value => value.trim()) && <p role="alert">
        Check the length, spaces and special characters in the parameters.
      </p>}
      <p>Check the original record of this client’s permission for WhatsApp updates.</p>
      <label className="wa-form-field">Opt-in source
        <select aria-label="Opt-in source" required value={source} disabled={locked}
          onChange={event => update({ source: event.target.value, localTime: '', messageId: '' })}>
          <option value="">Choose a source</option>
          {Object.entries(consentSources).map(([id, label]) =>
            <option key={id} value={id} disabled={id === 'whatsapp' && !messages.length}>{label}</option>)}
        </select>
      </label>
      <label className="wa-form-field">Update type
        <select aria-label="Update type" required value={purpose} disabled={locked}
          onChange={event => update({ purpose: event.target.value })}>
          <option value="">Choose an update</option>
          {Object.entries(consentPurposes).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      {linked ? <label className="wa-form-field">Opt-in message
        <select aria-label="Opt-in message" required value={messageId} disabled={locked}
          onChange={event => update({ messageId: event.target.value })}>
          <option value="">Choose the client’s message</option>
          {messages.map(m => <option key={m.id} value={m.id}>
            {new Date(m.at).toLocaleString()} · {m.text.length > 60 ? m.text.slice(0, 60) + '…' : m.text}
          </option>)}
        </select>
      </label> : <label className="wa-form-field">Opt-in date and time (local)
        <input type="datetime-local" aria-label="Opt-in date and time" autoComplete="off" required
          value={localTime} disabled={locked} onChange={event => update({ localTime: event.target.value })} />
      </label>}
      {selectedMessage && <p className="wa-template-preview" aria-label="Selected opt-in message">
        <bdi>{selectedMessage.text}</bdi>
      </p>}
      {!linked && localTime && (!Number.isSafeInteger(obtainedAt) || obtainedAt < 1e12 || obtainedAt > now) &&
        <p role="alert">Enter the date and time the client gave permission. Use a past time on this device.</p>}
      <div className="wa-composer-footer">
        <label className="wa-permission-check"><input type="checkbox" checked={consent} disabled={locked || !ready}
          onChange={event => setConsent(event.target.checked)} />The client opted in to this update.</label>
        <button className="studio-button primary" type="button" disabled={locked || !ready || !consent}
          onClick={send}><Send size={14} aria-hidden="true" />Send template</button>
      </div>
    </>}
  </div>;
}

function FileEditor({ file, connection, row, locked, submit, now }) {
  const [attachment, setAttachment] = useState(null);
  const [failed, setFailed] = useState(false);
  const [caption, setCaption] = useState('');
  useEffect(() => {
    let stale = false;
    prepareAttachment(file).then(result => {
      if (!stale) setAttachment(result);
    }).catch(() => {
      if (!stale) setFailed(true);
    });
    return () => { stale = true; };
  }, [file]);
  if (failed) return <p role="alert">Choose a valid JPG, PNG, PDF, MP4 or MP3 up to 5 MB. Check the file extension and name.</p>;
  if (!attachment) return <p role="status">Checking file…</p>;
  const build = at => fileBody(row, connection, row.version, attachment, caption, at);
  return <>
    <div className="wa-meta-file">
      <Paperclip size={16} aria-hidden="true" /><bdi>{attachment.filename}</bdi>
      <small>{file.size < 1024 * 1024 ? Math.ceil(file.size / 1024) + ' KB' : (file.size / (1024 * 1024)).toFixed(1) + ' MB'}</small>
    </div>
    {attachment.mime !== 'audio/mpeg' && <textarea aria-label="Caption (optional)" placeholder="Caption (optional)"
      disabled={locked} value={caption} maxLength={1024} onChange={event => setCaption(event.target.value)} />}
    <div className="wa-composer-footer">
      <small>Check the file and recipient before sending.</small>
      <button type="button" className="studio-button primary" disabled={locked || !build(now)}
        onClick={() => submit(build(Date.now()))}><Send size={14} aria-hidden="true" />Send file</button>
    </div>
  </>;
}

export default function MetaComposer({ api, row, connection, locked, policy, draft, edit, now, uncertain, clear, submit }) {
  const picker = useRef(null);
  const [selection, select] = useState(null);
  const allowFile = connection.canMedia === true && policy.allowed;
  const allowTemplates = connection.canTemplates === true;
  if (connection.canSend !== true || policy.blocked || (!policy.allowed && !allowTemplates)) return null;
  const client = row.name || row.phone || row.participant;
  if (uncertain) return <div className="wa-composer">
    <div className="wa-uncertain-action" role="alert">
      <p>Delivery is unconfirmed. Check WhatsApp before sending another reply.</p>
      <button className="studio-button" type="button" disabled={locked} onClick={clear}>I checked WhatsApp. Clear draft</button>
    </div>
  </div>;

  // A new message invalidates the file and the per-send template consent.
  // The text draft survives but must be edited against the new version.
  const current = selection?.version === row.version;
  const file = current && allowFile && selection.file;
  const template = current && allowTemplates && selection.template;
  const staleText = draft?.text && draft.version !== row.version;
  function send(body) {
    if (locked || !body) return;
    select(null);
    submit(body);
  }
  return <section className="wa-composer wa-meta-composer" aria-label="Compose a WhatsApp reply">
    <div className="wa-composer-heading">
      {file || template || !policy.allowed ? <strong>To {client}</strong> : <label htmlFor="meta-reply">Reply to {client}</label>}
      {file || template
        ? <button type="button" disabled={locked} onClick={() => select(null)}><X size={15} aria-hidden="true" />
          {file ? 'Remove file' : 'Close template'}</button>
        : <div className="wa-meta-tools">
          {allowFile && <>
            <input type="file" hidden ref={picker} accept={acceptedMedia} aria-label="Choose file" disabled={locked}
              onChange={event => {
                const next = event.target.files?.[0];
                event.target.value = '';
                if (next && !locked) select({ version: row.version, file: next });
              }} />
            <button type="button" disabled={locked} onClick={() => picker.current?.click()}>
              <Paperclip size={15} aria-hidden="true" />Attach file
            </button>
          </>}
          {allowTemplates && <button type="button" disabled={locked} onClick={() => select({ version: row.version, template: true })}>
            <FileText size={15} aria-hidden="true" />Template
          </button>}
        </div>}
    </div>
    {file ? <FileEditor file={file} connection={connection} row={row} locked={locked} submit={send} now={now} />
      : template ? <TemplateEditor api={api} connection={connection} row={row} locked={locked} submit={send} now={now} />
        : policy.allowed ? <>
          <textarea id="meta-reply" maxLength={4096} value={draft?.text || ''} disabled={locked}
            onChange={event => edit(event.target.value)} />
          <div className="wa-composer-footer">
            <small>{staleText ? 'Conversation changed. Review and edit your reply.' :
              allowFile ? 'JPG, PNG, PDF, MP4 or MP3 · Up to 5 MB' : 'Only send to an authorized test recipient.'}</small>
            <button className="studio-button primary" type="button" disabled={locked || !replyBody(row, draft, true, now)}
              onClick={() => send(replyBody(row, draft, true))}><Send size={14} aria-hidden="true" />Send reply</button>
          </div>
        </> : <p>Use an approved utility template for an update this client requested.</p>}
  </section>;
}
