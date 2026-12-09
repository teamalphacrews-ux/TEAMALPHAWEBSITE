import { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { phoneGalleryScreens as screens } from './productPhoneCaptures';
import './productMobileGallery.css';

export default function ProductMobileGallery() {
  const [current, setCurrent] = useState(0);
  const [expanded, setExpanded] = useState(null);
  const rail = useRef(null);
  const dialog = useRef(null);
  const opener = useRef(null);

  const showScreen = index => rail.current.scrollTo({ left: index * rail.current.clientWidth });
  const trackScreen = ({ currentTarget }) => {
    const index = Math.round(currentTarget.scrollLeft / currentTarget.clientWidth);
    setCurrent(Math.max(0, Math.min(screens.length - 1, index)));
  };
  const open = (event, screen) => {
    opener.current = event.currentTarget;
    setExpanded(screen);
    dialog.current.showModal();
  };
  const close = () => dialog.current.close();

  return <section className="sos-mobile-section sos-mobile-gallery" id="on-the-go" aria-labelledby="sos-mobile-title">
    <div className="sos-container sos-mobile-gallery-layout">
      <div className="sos-mobile-copy">
        <h2 id="sos-mobile-title">Studio X OS <span>on your phone.</span></h2>
        <p>Swipe to explore the workspace. Tap a screenshot for a closer look.</p>
      </div>
      <div className="sos-mobile-gallery-toolbar">
        <button type="button" aria-label="Previous screenshot" disabled={current === 0} onClick={() => showScreen(current - 1)}>
          <ChevronLeft size={20} aria-hidden="true" />
        </button>
        <span role="status"><strong>{screens[current].name}</strong><small>{current + 1} of {screens.length}</small></span>
        <button type="button" aria-label="Next screenshot" disabled={current === screens.length - 1} onClick={() => showScreen(current + 1)}>
          <ChevronRight size={20} aria-hidden="true" />
        </button>
      </div>
      <ul className="sos-mobile-gallery-rail" aria-label="Studio X OS screenshots" ref={rail} onScroll={trackScreen}>
        {screens.map((screen, index) => <li key={screen.src}>
          <button type="button" className="sos-mobile-gallery-shot" tabIndex={index === current ? 0 : -1}
            aria-label={`Enlarge ${screen.name} screenshot`} aria-haspopup="dialog" onClick={event => open(event, screen)}>
            <img src={screen.src} alt={screen.alt} loading="lazy" decoding="async" width={screen.width} height={screen.height} />
          </button>
        </li>)}
      </ul>
    </div>
    <dialog ref={dialog} className="sos-mobile-gallery-dialog" aria-labelledby="sos-mobile-gallery-dialog-title" onClose={() => {
      setExpanded(null);
      opener.current?.focus({ preventScroll: true });
    }}>
      <div className="sos-mobile-gallery-dialog-bar">
        <h3 id="sos-mobile-gallery-dialog-title">{expanded?.name} screenshot</h3>
        <button type="button" aria-label="Close screenshot" onClick={close}><X size={20} aria-hidden="true" /></button>
      </div>
      {expanded && <img src={expanded.src} alt={expanded.alt} decoding="async" width={expanded.width} height={expanded.height} />}
    </dialog>
  </section>;
}
