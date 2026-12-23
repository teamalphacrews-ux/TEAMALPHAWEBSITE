import { createElement, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Maximize2, Moon, Monitor, Smartphone, Sun, Tablet, X, ZoomIn, ZoomOut } from 'lucide-react';
import { homeImage, screenGroups, screens } from './homeScreens';
import useHydrated from './useHydrated';
import './homeGallery.css';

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

function Capture({ src, title, device }) {
  const [failed, setFailed] = useState(false);
  const [width, height] = sizes[device];
  if (failed) return <button className="xh-retry" onClick={() => setFailed(false)}>Reload {title} preview</button>;
  return <img width={width} height={height} loading="lazy" src={src} alt={title + ' on ' + device + ' in a sample studio'}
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

function Screen({ current, device, dark, step }) {
  const [open, setOpen] = useState(false);
  const start = useRef(null);
  const [key, title] = current;
  const shot = { src: homeImage(key, device, dark), device, title };
  return <>
    <div className="xh-capture" data-device={device} onTouchStart={event => {
      start.current = event.touches.length === 1 ? event.touches[0] : null;
    }} onTouchEnd={event => {
      if (!step || !start.current || event.touches.length) return;
      const end = event.changedTouches[0];
      const delta = start.current.clientX - end.clientX;
      if (Math.abs(delta) > Math.max(45, Math.abs(start.current.clientY - end.clientY) * 1.6)) step(Math.sign(delta));
      start.current = null;
    }}>
      <Capture key={shot.src} {...shot} />
      <button type="button" className="xh-expand" aria-label={'Expand ' + title + ' screenshot'} onClick={() => setOpen(true)}>
        <Maximize2 size={18} aria-hidden="true"/>
      </button>
    </div>
    {open && <Lightbox {...shot} close={() => setOpen(false)} />}
  </>;
}

export function WorkspaceGallery() {
  const [index, setIndex] = useState(0);
  const [device, setDevice] = useDevice();
  // Old shared links opened the standalone preferences and reminders chapters.
  useEffect(() => {
    function openChapter() {
      const key = { '#features': 'settings', '#reminders': 'set-notifications' }[location.hash];
      if (!key) return;
      setIndex(screens.findIndex(([id]) => id === key));
      document.getElementById('product-demo')?.scrollIntoView();
    }
    openChapter();
    window.addEventListener('hashchange', openChapter);
    return () => window.removeEventListener('hashchange', openChapter);
  }, []);
  const [night, setNight] = useState(false);
  const current = screens[index];
  const [key, title, caption] = current;
  const canSwitch = key !== 'publicInvoice';
  const dark = night && canSwitch;
  const step = amount => setIndex(i => (i + amount + screens.length) % screens.length);

  return <section className="xh-gallery xh-section" id="product-demo" aria-labelledby="xh-workspace">
    <div className="xh-wrap" id="for-photographers">
      <h2 id="xh-workspace">Inside the workspace.</h2>
      <p className="xh-lead">See how a photography studio in India tracks enquiries, schedules shoots and delivers albums.</p>
      <div className="xh-tools" id="workflow">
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
        <button className="xh-tone" disabled={!canSwitch} aria-label={canSwitch ? 'Show ' + (dark ? 'light' : 'dark') + ' preview' : 'Uses document appearance'}
          onClick={() => setNight(!night)}>{dark ? <Sun size={19}/> : <Moon size={19}/>}</button>
      </div>
      <Screen current={current} step={step} device={device} dark={dark}/>
      <div className="xh-caption">
        <p aria-live="polite" aria-atomic="true"><strong>{title}. </strong>{caption}</p>
        <div className="xh-advance">
          <span>{index + 1} / {screens.length}</span>
          <button aria-label="Previous screenshot" onClick={() => step(-1)}><ChevronLeft /></button>
          <button aria-label="Next screenshot" onClick={() => step(1)}><ChevronRight /></button>
        </div>
      </div>
    </div>
  </section>;
}

const clientSteps = [
  ['smartLink', 'Overview'], ['clientQuote', 'Quote'], ['clientInvoice', 'Invoice'],
  ['clientPayments', 'Payments'], ['clientDelivery', 'Delivery'],
];

export function ClientGallery() {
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
    <Screen current={clientSteps[index]} step={step} device={device === 'desktop' ? 'tablet' : 'phone'} dark={false}/>
  </section>;
}
