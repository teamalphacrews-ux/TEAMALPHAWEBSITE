import { lazy, Suspense, useId, useRef, useState } from 'react';
import { ChartNoAxesColumn, CheckCircle2, Circle, Plus, Square, SquareCheck, X } from 'lucide-react';
import StudioButton from '../common/StudioButton';
import { useStudioPreferences } from '../common/StudioPreferences';
import { OperationsModal } from '../operations/OperationsUI';
import { failureText } from './chatData';
import './messageTools.css';

const EmojiPicker = lazy(() => import('emoji-picker-react').catch(() => ({
  default: () => <p role="alert">Emoji couldn’t load. Use your device keyboard or reload Team chat.</p>,
})));
const noImage = () => '';

export function EmojiDialog({ onPick, onClose }) {
  const { resolvedTheme } = useStudioPreferences();
  return <OperationsModal title="Choose emoji" className="tc-emoji-dialog" onClose={onClose}
    footer={<StudioButton type="button" variant="primary" onClick={onClose}>Done</StudioButton>}>
    <Suspense fallback={<p role="status">Loading emoji…</p>}>
      <EmojiPicker theme={resolvedTheme} width="100%" height="var(--tc-picker-height)"
        emojiStyle="native" getEmojiUrl={noImage} previewConfig={{ showPreview: false }}
        searchPlaceholder="Search emoji" autoFocusSearch={false} skinTonesDisabled={false}
        onEmojiClick={({ emoji }) => onPick(emoji)} />
    </Suspense>
  </OperationsModal>;
}

const marks = { '*': 'strong', _: 'em', '~': 's' };
// Match whole URLs before punctuation in paths and keep inline code literal.
// Nesting is bounded and message text is rendered only through React text nodes.
function formatText(text, depth = 0) {
  const parts = [];
  const pattern = /`([^`\n]+)`|(https:\/\/[^\s<>"`]+)|(^|[\s([“"'])([*_~])(?=\S)([^\n]*?\S)\4(?=$|[\s.,!?;:)\]”"'])/giu;
  let cursor = 0;
  for (const match of text.matchAll(pattern)) {
    const [raw, code, url, prefix, marker, body] = match;
    if (match.index > cursor) parts.push(text.slice(cursor, match.index));
    cursor = match.index + raw.length;
    if (code) {
      parts.push(<code key={match.index}>{code}</code>);
    } else if (url) {
      const link = url.replace(/[.,!;:]+$/, '').replace(/\)$/, end => url.includes('(') ? end : '');
      try {
        const target = new URL(link);
        if (target.protocol === 'https:' && !target.username && !target.password && !link.includes('\\')) {
          parts.push(<a key={match.index} href={target.href} target="_blank" rel="noopener noreferrer">{link}</a>, url.slice(link.length));
          continue;
        }
      } catch { /* Malformed URLs stay as plain text. */ }
      parts.push(url);
    } else {
      const Tag = marks[marker];
      parts.push(prefix, <Tag key={match.index}>{depth < 2 ? formatText(body, depth + 1) : body}</Tag>);
    }
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

const onlyEmoji = /^(?:\s*(?:\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]?(?:\u200D\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]?)*|\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3)){1,6}\s*$/u;
export function MessageText({ text = '' }) {
  return onlyEmoji.test(text) ? <p className="tc-text tc-emoji-text">{text}</p> :
    <p className="tc-text">{formatText(text)}</p>;
}

function usePollAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  async function run(action) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (err) {
      setError(failureText(err));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return { busy, error, setError, run };
}

export function PollDialog({ onSend, onClose }) {
  const formId = useId();
  const [rows, setRows] = useState([0, 1]);
  const lastId = useRef(1);
  const { busy, error, setError, run } = usePollAction();

  function submit(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = data.get('question').trim();
    const options = data.getAll('option').map(value => value.trim());
    if (!text || text.length > 200) return setError('Enter a question up to 200 characters long.');
    if (options.length < 2 || options.length > 10 || options.some(value => !value || value.length > 100))
      return setError('Enter 2 to 10 options, each up to 100 characters. Remove any empty rows.');
    if (new Set(options.map(value => value.normalize('NFKC').toLowerCase())).size !== options.length)
      return setError('Give each option a different name.');
    return run(async () => {
      await onSend({ text, poll: { options, multiple: data.has('multiple') } });
      onClose();
    });
  }

  function addOption() {
    const id = ++lastId.current;
    setRows([...rows, id]);
    requestAnimationFrame(() => document.getElementById(formId + '-' + id)?.focus());
  }

  return <OperationsModal title="Create poll" className="tc-poll-dialog" busy={busy} onClose={onClose}
    footer={<>
      <StudioButton type="button" variant="ghost" disabled={busy} onClick={onClose}>Cancel</StudioButton>
      <StudioButton type="submit" form={formId} variant="primary" loading={busy}>Send poll</StudioButton>
    </>}>
    <form className="tc-poll-form" id={formId} onSubmit={submit} onChange={() => setError('')}>
      <label className="studio-field">Question
        <textarea name="question" className="studio-input" rows={2} maxLength={200} disabled={busy}
          placeholder="When should we meet?" required />
      </label>
      <fieldset disabled={busy}>
        <legend>Options</legend>
        {rows.map((id, index) => <div key={id} className="tc-poll-row">
          <input id={formId + '-' + id} name="option" aria-label={'Option ' + (index + 1)} className="studio-input"
            placeholder={'Option ' + (index + 1)} maxLength={100} required />
          {rows.length > 2 && <StudioButton type="button" variant="icon" icon={X} label={'Remove option ' + (index + 1)}
            onClick={() => { setError(''); setRows(rows.filter(row => row !== id)); }} />}
        </div>)}
        {rows.length < 10 && <StudioButton type="button" variant="ghost" icon={Plus} onClick={addOption}>Add option</StudioButton>}
      </fieldset>
      <label className="tc-multiple"><input type="checkbox" name="multiple" disabled={busy} />Allow multiple answers</label>
      {error && <p role="alert">{error}</p>}
    </form>
  </OperationsModal>;
}

export function PollCard({ item, own, writable, onUpdate }) {
  const { text, poll } = item;
  const { busy, error, run } = usePollAction();
  const [confirm, setConfirm] = useState(false);
  const active = writable && !poll.closed;
  const instruction = active ? (poll.multiple ? 'Choose one or more' : 'Choose one') :
    (poll.multiple ? 'Multiple answers' : 'Single answer');
  const questionId = useId();
  const update = values => active && run(async () => {
    await onUpdate(values);
    setConfirm(false);
  });
  return <section className="tc-poll" aria-labelledby={questionId} aria-busy={busy}>
    <strong id={questionId}>{text}</strong>
    <div className="tc-poll-meta">
      <ChartNoAxesColumn size={16} aria-hidden="true" />
      {poll.closed ? 'Poll closed' : instruction}
      <span aria-live="polite">{poll.voters} {poll.voters === 1 ? 'voter' : 'voters'}</span>
    </div>
    {poll.options.map(({ text: label, count, mine }, index) => {
      const Icon = poll.multiple ? (mine ? SquareCheck : Square) : (mine ? CheckCircle2 : Circle);
      const percent = poll.voters ? Math.min(100, count / poll.voters * 100) : 0;
      return <button key={index} type="button" className="tc-poll-choice" aria-pressed={mine}
        disabled={!active || busy} onClick={() => update({ vote: index })}>
        <Icon size={19} aria-hidden="true" />
        <span>{label}</span>
        <span className="tc-poll-count">{count}<span className="sr-only">{count === 1 ? ' vote' : ' votes'}</span></span>
        <span aria-hidden="true" className="tc-poll-track"><span style={{ width: percent + '%' }} /></span>
      </button>;
    })}
    {error && <p role="alert">{error}</p>}
    {own && active && <div className="tc-poll-end">
      {confirm ? <>
        <span>End voting for everyone?</span>
        <button type="button" disabled={busy} onClick={() => setConfirm(false)}>Cancel</button>
        <button type="button" disabled={busy} onClick={() => update({ closed: true })}>End poll</button>
      </> : <button type="button" disabled={busy} onClick={() => setConfirm(true)}>End poll</button>}
    </div>}
  </section>;
}
