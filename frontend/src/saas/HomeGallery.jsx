import { createElement, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, Gift, ChevronDown, ChevronLeft, ChevronRight, Layers3, Maximize2, Moon, Monitor, Smartphone, Sun, Tablet, X, ZoomIn, ZoomOut } from 'lucide-react';
import { captureMode, commercialScreenGroups, hasVisionCapture, heroImageSet, homeImage, screenGroups as legacyGroups } from './homeScreens';
import './homeGallery.css';
import ProductFullPhoneCapture from './ProductFullPhoneCapture';
import './clientPhoneDemo.css';
import { ChapterTitle } from './FutureChapter';
import useHydrated from './useHydrated';

const commercial = import.meta.env.VITE_STUDIO_DEPLOYMENT === 'commercial';
const screenGroups = commercial ? commercialScreenGroups : legacyGroups;
const screens = screenGroups.flatMap(([, items]) => items);
const previewModes = {
  vision: { icon: Layers3, label: 'default' },
  light: { icon: Sun, label: 'light' },
  dark: { icon: Moon, label: 'dark' },
};
const sizes = { desktop: [1440, 900], tablet: [820, 1180], phone: [393, 852] };
const devices = { desktop: Monitor, tablet: Tablet, phone: Smartphone };
const autoDevice = () => window.innerWidth <= 640 ? 'phone' : window.innerWidth <= 1024 ? 'tablet' : 'desktop';

function useDevice() {
  const interactive = useHydrated();
  const [device, setDevice] = useState(null);
  useEffect(() => {
    const media = [matchMedia('(max-width: 640px)'), matchMedia('(max-width: 1024px)')];
    const adapt = () => setDevice(autoDevice());
    media.forEach(m => m.addEventListener('change', adapt));
    return () => media.forEach(m => m.removeEventListener('change', adapt));
  }, []);
  return [device ?? (interactive ? autoDevice() : 'desktop'), setDevice];
}

function Capture({ src, srcSet, sizes: sourceSize, title, device, mode }) {
  const [failed, setFailed] = useState(false);
  const [width, height] = sizes[device];
  const modeName = previewModes[mode] ? ' (' + previewModes[mode].label + ' mode)' : '';
  if (failed) return <button className="xh-retry" onClick={() => setFailed(false)}>Reload {title} preview</button>;
  return <img width={width} height={height} loading="lazy" src={src} srcSet={srcSet} sizes={sourceSize}
    alt={title + ' on ' + device + ' in a sample studio' + modeName}
    draggable={false} onError={() => setFailed(true)} />;
}

export function Lightbox({ close, ...shot }) {
  const dialog = useRef(null);
  const [large, setLarge] = useState(false);
  useLayoutEffect(() => {
    const el = dialog.current;
    const opener = document.activeElement;
    el.showModal();
    return () => {
      el.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return <dialog className="xh-viewer" aria-label={shot.title} ref={dialog} onCancel={close}
    onClick={event => { if (event.target === dialog.current) close(); }}>
    <div>
      <strong>{shot.title}</strong>
      <button aria-label={large ? 'Fit to window' : 'Zoom in'} onClick={() => setLarge(!large)}>{large ? <ZoomOut/> : <ZoomIn/>}</button>
      <button aria-label="Close preview" onClick={close}><X/></button>
    </div>
    <figure data-large={large} onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <Capture {...shot} />
    </figure>
  </dialog>;
}

function Screen({ current, device, mode = false, step }) {
  const [open, setOpen] = useState(false);
  const start = useRef(null);
  const [key, title] = current;
  const shot = { src: homeImage(key, device, mode), device, title, mode };
  const srcSet = heroImageSet(key, device, mode);
  const captureSize = device === 'phone'
    ? 'min(90vw, 315px)'
    : '(max-width: 1024px) min(88vw, 720px), min(92vw, 1210px)';
  return <>
    <div className="xh-capture" data-scene="" data-device={device} onTouchStart={event => {
      start.current = event.touches.length === 1 ? event.touches[0] : null;
    }} onTouchEnd={event => {
      if (!step || !start.current || event.touches.length) return;
      const end = event.changedTouches[0];
      const delta = start.current.clientX - end.clientX;
      if (Math.abs(delta) > Math.max(45, Math.abs(start.current.clientY - end.clientY) * 1.6)) step(Math.sign(delta));
      start.current = null;
    }}>
      <Capture key={shot.src} {...shot} srcSet={srcSet} sizes={srcSet ? captureSize : undefined} />
      <button type="button" className="xh-expand" aria-label={'Expand ' + title + ' screenshot'} onClick={() => setOpen(true)}>
        <Maximize2 size={18} aria-hidden="true"/>
      </button>
    </div>
    {open && <Lightbox {...shot} close={() => setOpen(false)} />}
  </>;
}

export function WorkspaceSpotlight({ screen, pageMode }) {
  const [device] = useDevice();
  const current = screens.find(([id]) => id === screen);
  return <div className="fx-spotlight">
    <Screen current={current} device={device} mode={pageMode}/>
  </div>;
}

// Keep the complete screen catalogue available alongside the six stops.
const journey = [
  ['enquiries', 'Enquiry', 'Review the couple’s request'],
  ['quotes', 'Quote', 'Review a wedding package'],
  ['invoices', 'Invoice', 'Check the balance and due date'],
  ['shoot', 'Shoot day', 'Find the venue and call sheet'],
  ['tasks', 'Editing', 'Check the next edit deadline'],
  ['clientDelivery', 'Delivery', 'See what the couple receives'],
];

// Keep the simulation out of the initial homepage bundle. The screenshot
// catalogue below stays available even if the optional module cannot load.
function SampleBooking() {
  const hydrated = useHydrated();
  const launcher = useRef(null);
  const [Tour, setTour] = useState(null);
  const [status, setStatus] = useState('ready');
  async function open() {
    setStatus('loading');
    try {
      const module = await import('./WeddingWalkthrough');
      setTour(() => module.default);
      setStatus('ready');
    } catch { setStatus('error'); }
  }
  function close() {
    setTour(null);
    requestAnimationFrame(() => launcher.current?.focus());
  }
  if (!hydrated) return null;
  if (Tour) return <Tour close={close}/>;
  return <div className="fx-centered">
    <button ref={launcher} type="button" className="fx-cta" onClick={open} disabled={status === 'loading'}>
      {status === 'loading' ? 'Opening sample…' : 'Try a sample wedding'}<ArrowRight size={18} aria-hidden="true"/>
    </button>
    {status === 'error' && <p role="alert">The sample couldn’t load. Try again or explore the screens below.</p>}
  </div>;
}

export function WorkspaceGallery({ mode, onModeChange }) {
  const [index, setIndex] = useState(() => commercial ? screens.findIndex(([id]) => id === journey[0][0]) : 0);
  const [device, setDevice] = useDevice();
  // Old shared links opened the standalone preferences and reminders chapters.
  useEffect(() => {
    function openChapter() {
      const key = location.hash.startsWith('#tour-') ? location.hash.slice(6)
        : { '#features': 'settings', '#reminders': 'set-notifications' }[location.hash];
      if (!key) return;
      const target = screens.findIndex(([id]) => id === key);
      if (target < 0) return;
      setIndex(target);
      document.getElementById('workflow')?.scrollIntoView();
    }
    // Back/forward and re-selecting the current link must both restore its screen.
    const reselect = event => {
      if (event.target.closest?.('a[href^="#tour-"]')?.hash === location.hash) openChapter();
    };
    openChapter();
    window.addEventListener('hashchange', openChapter);
    document.addEventListener('click', reselect);
    return () => {
      window.removeEventListener('hashchange', openChapter);
      document.removeEventListener('click', reselect);
    };
  }, []);
  const current = screens[index];
  const [key, title, caption] = current;
  const canSwitch = key !== 'publicInvoice';
  const appearance = commercial ? captureMode(key, mode) : mode === 'dark' && canSwitch;
  const cycle = commercial && hasVisionCapture(key) ? ['vision', 'light', 'dark'] : ['light', 'dark'];
  const activeMode = commercial ? appearance : (appearance ? 'dark' : 'light');
  const nextMode = cycle[(cycle.indexOf(activeMode) + 1) % cycle.length];
  const { icon: ModeIcon, label } = previewModes[nextMode];
  const modeLabel = canSwitch ? 'Show ' + label + ' preview' : 'Uses document appearance';
  const step = amount => setIndex(i => (i + amount + screens.length) % screens.length);

  return <section className="xh-gallery xh-section" id="product-demo" aria-labelledby="xh-workspace">
    <div className="xh-wrap" id="for-photographers">
      {commercial ? <div className="fx-centered" data-scene="">
        <ChapterTitle headingId="xh-workspace" number="01" label="Workspace tour"
          title={['One wedding.', 'Six steps to delivery.']}
          description={['Follow Anika and Rohan’s booking from their first enquiry to album delivery.', 'Choose a step to see the studio or client view.']} />
      </div> : <>
      <h2 id="xh-workspace">Inside the workspace.</h2>
      <p className="xh-lead">See how a photography studio in India tracks enquiries, schedules shoots and delivers albums.</p></>}
      {commercial && <SampleBooking/>}
      {commercial && <div className="fx-targets" aria-hidden="true">
        {screens.map(([id]) => <span key={id} id={'tour-' + id}/>)}
      </div>}
      <div id="workflow" className={commercial ? 'fx-workflow' : undefined}>
        {commercial && <div className="fx-journey" role="group" aria-label="Wedding workflow">
          {journey.map(([id, label, detail], i) => <button key={id} type="button" aria-pressed={id === key}
            onClick={() => setIndex(screens.findIndex(([screen]) => screen === id))}>
            <span aria-hidden="true">0{i + 1}</span>
            <strong>{label}</strong>
            <small>{detail}</small>
          </button>)}
        </div>}
        <div className="xh-tools">
          <div className="xh-chooser">
            <select aria-label="Choose a workspace screen" value={key} onChange={e => setIndex(screens.findIndex(([k]) => k === e.target.value))}>
              {screenGroups.map(([group, items]) => <optgroup label={group} key={group}>
                {items.map(([id, label]) => <option value={id} key={id}>{label}</option>)}
              </optgroup>)}
            </select><ChevronDown aria-hidden="true" size={17}/>
          </div>
          <div className="xh-devices" role="group" aria-label="Device preview">
            {Object.entries(devices).map(([name, Icon]) => <button key={name} type="button" title={name} aria-label={'Show ' + name + ' view'}
              aria-pressed={device === name} onClick={() => setDevice(name)}>{createElement(Icon, {size: 19})}</button>)}
          </div>
          <button className="xh-tone" disabled={!canSwitch} aria-label={modeLabel} title={modeLabel}
            onClick={() => onModeChange(nextMode)}><ModeIcon size={19}/></button>
        </div>
        <Screen current={current} step={step} device={device} mode={appearance}/>
        <div className="xh-caption">
          <p aria-live="polite" aria-atomic="true"><strong>{title}. </strong>{caption}</p>
          <div className="xh-advance">
            <span>{index + 1} / {screens.length}</span>
            <button aria-label="Previous screenshot" onClick={() => step(-1)}><ChevronLeft /></button>
            <button aria-label="Next screenshot" onClick={() => step(1)}><ChevronRight /></button>
          </div>
        </div>
      </div>
    </div>
  </section>;
}

const clientSteps = [
  ['smartLink', 'Overview', 'overview'], ['clientQuote', 'Quote', 'quotation'],
  ['clientInvoice', 'Invoice', 'invoice'], ['clientPayments', 'Payments', 'payments'],
  ['clientDelivery', 'Delivery', 'delivery'],
];

function ClientPhoneDemo({ pageMode, onModeChange }) {
  const phone = useRef(null);
  const [Demo, setDemo] = useState(null);
  const [section, setSection] = useState('gift');
  const [expanded, setExpanded] = useState(false);
  const enter = useCallback(() => setSection('overview'), []);
  const current = clientSteps.find(([, , id]) => id === section) || clientSteps[0];
  const shot = { src: homeImage(current[0], 'phone', pageMode), title: current[1], device: 'phone', mode: pageMode };

  // Keep the client UI out of the initial public bundle and static renderer.
  // If it can't load, the existing five sample captures remain explorable.
  useEffect(() => {
    let cancelled = false;
    const load = () => import('./ClientPhoneScreen').then(module => {
      if (!cancelled) setDemo(() => module.default);
    }).catch(() => {
      if (!cancelled) setSection(current => current === 'gift' ? 'overview' : current);
    });
    if (!window.IntersectionObserver) load();
    else {
      const observer = new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting) {
          observer.disconnect();
          load();
        }
      }, { rootMargin: '500px' });
      observer.observe(phone.current);
      return () => { cancelled = true; observer.disconnect(); };
    }
    return () => { cancelled = true; };
  }, []);

  const select = id => {
    setSection(id);
    const bounds = phone.current.getBoundingClientRect();
    if (bounds.top < 64 || bounds.bottom > window.innerHeight) {
      phone.current.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    }
  };

  return <section className="xh-client xh-wrap xh-section fx-client-demo" id="smart-link" aria-labelledby="xh-client-title">
    <div>
      <div data-scene="">
        <ChapterTitle headingId="xh-client-title" number="02" label="Client Smart Link"
          title={['One link for', 'the couple.']}
          description={[Demo && section === 'gift' ? 'Tap the gift to see what Anika and Rohan receive.' : 'See the Smart Link Anika and Rohan receive.',
            'They can review a quote, find their next payment and check the progress of their photos, film and album.']}/>
      </div>
      <div className="xh-steps" role="group" aria-label="Client Smart Link views">
        {clientSteps.map(([key, name, id]) =>
          <button key={key} type="button" aria-pressed={section === id} onClick={() => select(id)}>{name}</button>)}
      </div>
      <p className="fx-demo-caption">Sample project · No sign-in or payment required</p>
    </div>
    <div className="fx-demo-stage" data-scene="">
      <div className="fx-demo-frame" id="client-demo" ref={phone}>
        <ProductFullPhoneCapture framed="always" capture={{ ...shot, theme: pageMode }} className="fx-demo-phone">
          {Demo ? <Demo section={section} onSection={setSection} onEnter={enter}
            mode={pageMode} onModeChange={onModeChange}/> : <Capture key={shot.src} {...shot}/>}
        </ProductFullPhoneCapture>
      </div>
      <div className="fx-demo-tools">
        {Demo && section !== 'gift' &&
          <button type="button" onClick={() => select('gift')}><Gift size={17} aria-hidden="true"/>Replay gift</button>}
        {section !== 'gift' && <button type="button" aria-label={'Expand ' + shot.title + ' screenshot'}
          onClick={() => setExpanded(true)}><Maximize2 size={16} aria-hidden="true"/>Enlarge {shot.title.toLowerCase()}</button>}
      </div>
    </div>
    {expanded && <Lightbox {...shot} close={() => setExpanded(false)}/>}
  </section>;
}

export function ClientGallery(props) {
  return commercial ? <ClientPhoneDemo {...props}/> : <LegacyClientGallery/>;
}

function LegacyClientGallery() {
  const [device] = useDevice();
  const [index, setIndex] = useState(() => clientSteps.findIndex(([id]) => id === 'clientPayments'));
  const step = n => setIndex(i => (i + n + clientSteps.length) % clientSteps.length);
  return <section className="xh-client xh-wrap xh-section" id="smart-link" aria-labelledby="xh-client-title">
    <div>
      <h2 id="xh-client-title">One link for<br/>your clients.</h2>
      <p className="xh-lead">Your clients can accept a quote, find their invoice and follow the edit through the same private Smart Link. No account required.</p>
      <div className="xh-steps" role="group" aria-label="Client Smart Link views">
        {clientSteps.map(([key, name], i) => <button key={key} aria-pressed={i === index} onClick={() => setIndex(i)}>{name}</button>)}
      </div>
    </div>
    <Screen current={clientSteps[index]} step={step} device={device === 'desktop' ? 'tablet' : 'phone'}/>
  </section>;
}
