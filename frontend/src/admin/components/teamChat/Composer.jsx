import { createElement, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Bold, CalendarPlus, Camera, Code, FileText, Images, Italic, MapPin, Mic, Plus,
  ContactRound, ListTodo, SendHorizontal, Smile, Sticker, Strikethrough, X } from 'lucide-react';
import { OperationsModal } from '../operations/OperationsUI';
import StudioButton from '../common/StudioButton';
import { useMemberColor } from './chatColors';
import { IconButton } from './ChatControls';
import { EmojiDialog } from './MessageTools';
import { chatRequest, failureText } from './chatData';

const attachments = [
  ['photo', 'Photo or video', Images], ['camera', 'Camera', Camera], ['file', 'Document', FileText],
  ['voice', 'Voice message', Mic], ['meeting', 'Create meeting', CalendarPlus], ['task', 'Assign task', ListTodo],
  ['location', 'Location', MapPin], ['teammate', 'Teammate', ContactRound], ['sticker', 'Stickers', Sticker],
];

export function ShareDialog({ close, open, canAssignTask }) {
  return <OperationsModal title="Share in chat" className="tc-sheet" onClose={close}>
    <div className="tc-add-grid">{attachments.filter(([mode]) => mode !== 'task' || canAssignTask).map(([mode, label, icon]) =>
      <button type="button" key={mode} onClick={() => open(mode)}>
        <span>{createElement(icon, { size: 22 })}</span>{label}
      </button>)}</div>
  </OperationsModal>;
}

export function LocationDialog({ room, send, close }) {
  const [point, setPoint] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [locating, setLocating] = useState(false);
  function locate() {
    if (!navigator.geolocation) return setError('Location is unavailable on this browser.');
    setLocating(true);
    setError('');
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      setPoint([coords.latitude.toFixed(5), coords.longitude.toFixed(5)].join(','));
      setLocating(false);
    }, () => {
      setLocating(false);
      setError('Couldn’t get your location. Check your browser permissions and try again.');
    }, { timeout: 12000, maximumAge: 0 });
  }
  async function submit() {
    setBusy(true);
    try {
      await send({ text: 'Location · https://maps.google.com/?q=' + point });
      close();
    } catch (err) { setError(failureText(err)); }
    finally { setBusy(false); }
  }
  return <OperationsModal title="Share location" className="tc-sheet" onClose={close} busy={busy}
    description={'Everyone in ' + room.title + ' can see the map link. This shares one location and won’t track you.'}
    footer={<><StudioButton variant="ghost" disabled={busy} onClick={close}>Cancel</StudioButton>
      {point ? <StudioButton variant="primary" loading={busy} onClick={submit}>Send location</StudioButton> :
        <StudioButton variant="primary" loading={locating} onClick={locate}>Get current location</StudioButton>}</>}>
    <p>{point || 'Review your coordinates before sending.'}</p>
    {error && <p role="alert">{error}</p>}
  </OperationsModal>;
}

// No text leaves this device until the person sends. Typing expires on the
// server if the tab disappears before its final stop request.
function useTyping(room) {
  const last = useRef(0);
  const stop = useCallback(() => {
    if (!last.current) return;
    last.current = 0;
    chatRequest('post', '/typing', { data: { room, active: false } }).catch(() => {});
  }, [room]);
  useEffect(() => stop, [stop]);
  return [value => {
    if (!value.trim()) return stop();
    if (Date.now() - last.current < 3000) return;
    last.current = Date.now();
    chatRequest('post', '/typing', { data: { room, active: true } }).catch(() => {});
  }, stop];
}

const styles = [['*', 'Bold', Bold], ['_', 'Italic', Italic], ['~', 'Strikethrough', Strikethrough], ['`', 'Code', Code]];
export default function Composer({ room, onSend, drafts, reply, clearReply, inputRef, open, phone, canAssignTask }) {
  const quoted = useMemberColor(reply?.authorId);
  const [text, setText] = useState(() => drafts.get(room.key) || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [emoji, setEmoji] = useState(false);
  const [selection, setSelection] = useState(false);
  const caret = useRef(null);
  const [typing, stop] = useTyping(room.key);
  function update(value) {
    setText(value);
    drafts.set(room.key, value);
    typing(value);
    setError('');
  }
  function insert(value, wrap = false) {
    const field = inputRef.current;
    const [start, end] = caret.current || [field.selectionStart, field.selectionEnd];
    const result = wrap ? value + text.slice(start, end) + value : value;
    const next = text.slice(0, start) + result + text.slice(end);
    if (next.length > 4000) return setError('Messages can be up to 4,000 characters.');
    update(next);
    caret.current = [start + result.length, start + result.length];
    setSelection(false);
  }
  function focus() {
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      if (caret.current) el.setSelectionRange(...caret.current);
      caret.current = null;
    });
  }
  async function submit(event) {
    event.preventDefault();
    if (!text.trim() || busy || emoji) return;
    setBusy(true);
    setError('');
    stop();
    try {
      await onSend({ text: text.trim(), ...(reply && { replyTo: reply.id }) });
      drafts.delete(room.key);
      setText('');
      clearReply();
      setSelection(false);
      if (window.matchMedia('(pointer: fine)').matches) focus();
    } catch (err) { setError(failureText(err)); }
    finally { setBusy(false); }
  }
  useLayoutEffect(() => {
    const el = inputRef.current;
    el.style.height = 'auto';
    el.style.height = Math.min(128, el.scrollHeight) + 'px';
  }, [inputRef, text]);

  return <>
    <form className="tc-compose" onSubmit={submit} aria-label="Compose a message">
      {error && <p role="alert">{error}</p>}
      {reply && <div className="tc-reply" style={room.kind !== 'dm' ? quoted : undefined}><span className="tc-crop"><strong>Reply to {reply.author}</strong>
        {' '}{reply.text || reply.attachment?.name}</span>
        <IconButton label="Cancel reply" icon={X} onClick={clearReply} /></div>}
      {selection && !busy && <div className="tc-format">{styles.map(([symbol, label, icon]) =>
        <IconButton label={label} icon={icon} key={label} onMouseDown={e => e.preventDefault()}
          onClick={() => { insert(symbol, true); focus(); }} />)}</div>}
      <div className="tc-write" role="group" aria-label="Message tools">
        <IconButton icon={Plus} label="Attach" disabled={busy} aria-haspopup="dialog" onClick={() => open('share')} />
        <div className="tc-message-field">
          <IconButton icon={phone ? Sticker : Smile} label="Add emoji" disabled={busy} aria-haspopup="dialog" onClick={() => {
            caret.current = [inputRef.current.selectionStart, inputRef.current.selectionEnd];
            setEmoji(true);
          }} />
          <textarea ref={inputRef} rows={1} maxLength={4000} value={text} readOnly={busy} aria-label="Message"
            placeholder="Message" onChange={e => update(e.target.value)} onBlur={stop}
            onSelect={e => setSelection(e.target.selectionStart !== e.target.selectionEnd)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing &&
                (event.ctrlKey || event.metaKey || window.matchMedia('(pointer: fine)').matches)) submit(event);
            }} />
        </div>
        {canAssignTask && !text.trim() && <IconButton icon={ListTodo} label="Assign task" disabled={busy}
          aria-haspopup="dialog" onClick={() => open('task')} />}
        {!text.trim() && <IconButton icon={Camera} label="Camera" disabled={busy} onClick={() => open('camera')} />}
        {text.trim() ? <button className="tc-send" aria-label="Send message" disabled={busy} type="submit"><SendHorizontal size={20} /></button> :
          <button className="tc-send" aria-label="Voice message" type="button" title="Voice message"
            onClick={() => open('voice')}><Mic size={20} /></button>}
      </div>
    </form>
    {emoji && <EmojiDialog onPick={insert} onClose={() => { setEmoji(false); focus(); }} />}
  </>;
}
