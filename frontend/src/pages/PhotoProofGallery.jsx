import { useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Heart, Images, Maximize2, Minimize2, X } from 'lucide-react';
import { proofHost, proofMessage, proofNumber, proofStep, swipeStep, toggleProof } from '../utils/photoProofs';
import './photoProofGallery.css';

// The same image element stays mounted as the dialog moves between the
// delivery page and the top layer. No prefetch, persistent draft or tracking.
export default function PhotoProofGallery({ task, onDraft }) {
  const photos = task.photoProofs;
  const host = proofHost(task.url, photos);
  const [opened, open] = useState(false);
  const [expanded, expand] = useState(false);
  const [selection, setSelection] = useState({ current: 0, picked: [], reviewing: false });
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState([]);
  const [notice, setNotice] = useState('');
  const dialog = useRef(null);
  const launch = useRef(null);
  const resize = useRef(null);
  const strip = useRef(null);
  const start = useRef(null);
  const { current, picked, reviewing } = selection;
  const Resize = expanded ? Minimize2 : Maximize2;

  useLayoutEffect(() => {
    const panel = dialog.current;
    if (!panel) return;
    if (expanded) panel.showModal();
    else panel.show();
    resize.current.focus({ preventScroll: true });
    return () => panel.close();
  }, [opened, expanded, host]);

  useLayoutEffect(() => {
    const row = strip.current;
    const button = row?.querySelector('[aria-current=true]');
    if (!button) return;
    // Scroll just the strip, without recentering the entire client workspace.
    const item = button.getBoundingClientRect(), bounds = row.getBoundingClientRect();
    if (item.left < bounds.left || item.right > bounds.right)
      row.scrollLeft += item.left - bounds.left - (bounds.width - item.width) / 2;
  }, [current, reviewing, opened, expanded, picked]);

  if (!host) return null;
  const sequence = reviewing ? picked : photos.map((_, i) => i);
  const favourite = picked.includes(current);
  const unavailable = failed.includes(current);
  const update = next => {
    if (next.current !== current) setLoaded(false);
    setSelection(next);
    setNotice('');
  };
  const choose = index => update({ ...selection, current: index });
  const step = by => choose(proofStep(sequence, current, by));
  const toggle = () => {
    if (!loaded && !favourite) return;
    update(toggleProof(selection));
  };
  const close = () => {
    expand(false);
    open(false);
    setLoaded(false);
    setNotice('');
    requestAnimationFrame(() => launch.current?.focus({ preventScroll: true }));
  };
  const keyDown = event => {
    if (event.altKey || event.metaKey || event.ctrlKey || event.isComposing) return;
    switch (event.key) {
      case 'ArrowLeft': step(-1); break;
      case 'ArrowRight': step(1); break;
      case 'Home': choose(sequence[0]); break;
      case 'End': choose(sequence.at(-1)); break;
      case 's': case 'S': if (!event.repeat) toggle(); break;
      case 'Escape': if (!event.repeat) { if (expanded) expand(false); else close(); } break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  };
  const addToDraft = () => {
    const accepted = onDraft(proofMessage(task.title, picked));
    if (accepted) expand(false);
    setNotice(accepted ? 'Selection added to your draft. Review it before sending.' :
      'Shorten your existing message before adding your selection.');
  };
  return <section className="sx-proof-viewer" aria-label="Photo previews">
    {!opened ? <>
      <button ref={launch} type="button" className="cp-button secondary" onClick={() => open(true)}>
        <Images size={17} aria-hidden="true" /> View {photos.length} {photos.length === 1 ? 'photo' : 'photos'}
      </button>
      <small>{picked.length > 0 && picked.length + ' selected · '}Previews load from {host} when opened.</small>
    </> : <dialog ref={dialog} className="sx-proof-panel" data-full={expanded || undefined}
      aria-label={'Photo previews for ' + task.title} onKeyDown={keyDown}
      onCancel={event => { event.preventDefault(); expand(false); }}>
      <div className="sx-proof-toolbar sx-proof-top">
        <strong aria-live="polite" aria-atomic="true">
          Photo {proofNumber(current)} of {proofNumber(photos.length - 1)}
        </strong>
        <button type="button" ref={resize} aria-label={expanded ? 'Exit full screen' : 'Full screen'}
          title={expanded ? 'Exit full screen' : 'Full screen'} onClick={() => expand(!expanded)}>
          <Resize size={19} aria-hidden="true" />
        </button>
        <button type="button" aria-label="Close previews" title="Close previews" onClick={close}><X size={20} aria-hidden="true" /></button>
      </div>
      <div className="sx-proof-stage"
        onTouchStart={event => { start.current = event.touches.length === 1 ? event.touches[0] : null; }}
        onTouchCancel={() => { start.current = null; }}
        onTouchEnd={event => {
          const origin = start.current, end = event.changedTouches[0];
          start.current = null;
          if (!origin || !end || event.touches.length) return;
          const move = swipeStep(end.clientX - origin.clientX, end.clientY - origin.clientY);
          if (move && sequence.length > 1) step(move);
        }}>
        {unavailable ? <div>
          <p role="status">Preview unavailable. Open the delivery to see the originals.</p>
          <button type="button" onClick={() => setFailed(old => old.filter(index => index !== current))}>Retry preview</button>
        </div> : <>
          {!loaded && <span role="status">Loading photo…</span>}
          <img key={current} referrerPolicy="no-referrer" decoding="async" draggable={false} aria-busy={!loaded}
            alt={task.title + ', photo ' + proofNumber(current)}
            onLoad={() => setLoaded(true)} onError={() => { setLoaded(false); setFailed(old => [...old, current]); }}
            src={photos[current]} />
        </>}
      </div>
      <div className="sx-proof-toolbar sx-proof-navigation">
        <button type="button" disabled={sequence.length === 1} aria-keyshortcuts="ArrowLeft" aria-label="Previous photo"
          onClick={() => step(-1)}><ChevronLeft size={22} aria-hidden="true" /></button>
        <button type="button" aria-pressed={favourite} disabled={!loaded && !favourite}
          aria-keyshortcuts="S" onClick={toggle}>
          <Heart size={16} fill={favourite ? 'currentColor' : 'none'} aria-hidden="true" /> {favourite ? 'Selected' : 'Select photo'}
        </button>
        <button type="button" disabled={sequence.length === 1} aria-keyshortcuts="ArrowRight" aria-label="Next photo"
          onClick={() => step(1)}><ChevronRight size={22} aria-hidden="true" /></button>
      </div>
      <div className="sx-proof-review">
        <div className="sx-proof-toolbar">
          <span aria-live="polite">{picked.length} selected</span>
          <button type="button" disabled={!picked.length} aria-pressed={reviewing}
            onClick={() => {
              update({ current: favourite || reviewing ? current : picked[0], picked, reviewing: !reviewing });
            }}>{reviewing ? 'Show all photos' : 'Review selected'}</button>
        </div>
        <div className="sx-proof-strip" role="group" aria-label="Jump to a photo" ref={strip}>
          {sequence.map(i => <button key={i} type="button" aria-label={'Photo ' + proofNumber(i) + (picked.includes(i) ? ', selected' : '')}
            aria-current={i === current ? 'true' : undefined} onClick={() => choose(i)}>
            {proofNumber(i)}{picked.includes(i) && <Heart size={12} fill="currentColor" aria-hidden="true" />}
          </button>)}
        </div>
      </div>
      <div className="sx-proof-footer">
        {picked.length > 0 && onDraft && <button type="button" className="sx-proof-draft" onClick={addToDraft}>Add selection to message</button>}
        {notice && <p role="status">{notice}</p>}
        {!expanded && <small>{picked.length ? 'Selected photos · ' + picked.map(proofNumber).join(', ') +
          '. Selections clear when you leave or refresh.' : 'Swipe or use the arrow keys to browse. Press S to select a photo.'}</small>}
      </div>
    </dialog>}
  </section>;
}
