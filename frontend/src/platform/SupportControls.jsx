import { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';

export function DateStamp({ value }) {
  return <time dateTime={value}>{new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time>;
}

export function Select({ label, value, choices, name, change, disabled }) {
  return <label>{label}
    <select name={name} value={value} onChange={event => change(event.target.value)} disabled={disabled}>
      {Object.entries(choices).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
    </select>
  </label>;
}

export function HelpDialog({ title, close, busy, children }) {
  const ref = useRef(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useEffect(() => {
    ref.current.scrollTop = 0;
    ref.current.querySelector('h2').focus({ preventScroll: true });
  }, [title]);
  return <dialog ref={ref} aria-labelledby={id} onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
    <div className="psDialogHeader between">
      <h2 id={id} tabIndex={-1}>{title}</h2>
      <button className="icon" onClick={close} disabled={busy} aria-label="Close"><X size={19}/></button>
    </div>
    <div className="dialog">{children}</div>
  </dialog>;
}

export function LoadState({ result }) {
  if (!result.error) return <div className="empty" role="status">Loading…</div>;
  return <div className="empty"><p role="alert">{result.error}</p><button onClick={result.retry}>Try again</button></div>;
}
