import { useEffect, useRef, useState } from 'react';
import { Clapperboard, Expand, Folder, Link2, Layers3, Monitor, Moon, Smartphone, Sun, X, Wallet } from 'lucide-react';
import ProductWorkspaceMockup from './ProductWorkspaceMockup';
import ProductFullPhoneCapture from './ProductFullPhoneCapture';
import { hasOriginalPhoneCaptures, workspacePhoneCaptures } from './productPhoneCaptures';
import { explorerScreens, phoneTourScreens } from './productScreenExplorer';
import useProductPhoneWidth from './useProductPhoneWidth';
import ProductTourOverview from './ProductTourOverview';
import PhoneTourStage from './PhoneTourStage';
import usePhoneTourScroll from './usePhoneTourScroll';
import './productMockupTour.css';
import './productPhoneTour.css';

const icons = { overview: Layers3, finance: Wallet, production: Clapperboard, projects: Folder, 'client-link': Link2 };
const devices = [['auto', 'Auto'], ['desktop', 'Desktop', Monitor], ['phone', 'iPhone', Smartphone]];

function TourControls({ device, onDevice, theme, onTheme, showTheme }) {
  return <div className="sx-tour-options">
    <div role="group" aria-label="Mockup device" className="sx-tour-devices">
      {devices.map(([id, label, Icon]) => <button key={id} type="button" aria-pressed={device === id}
        onClick={() => onDevice(id)}>{Icon && <Icon size={14} aria-hidden="true" />}{label}</button>)}
    </div>
    {showTheme && <button type="button" className="sx-tour-theme" aria-pressed={theme === 'dark'} aria-label="Dark preview" onClick={onTheme}>
      {theme === 'dark' ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
      <span>{theme === 'dark' ? 'Daylight' : 'Dark'}</span>
    </button>}
  </div>;
}

function WorkspacePreview({ screen, device, theme, capture, framed }) {
  if (capture) return <div className="sx-tour-stage sx-tour-photo-stage">
    <ProductFullPhoneCapture capture={capture} framed={framed} className="sx-tour-screenshot" loading="eager" />
  </div>;
  return <div className="sx-tour-stage" data-view={device}>
    {device !== 'phone' && <ProductWorkspaceMockup view={screen.view || screen.id} device="desktop" theme={theme} className="sx-tour-desktop" />}
    {device !== 'desktop' && <ProductWorkspaceMockup view={screen.view || screen.id} device="phone" theme={theme} className="sx-tour-phone" />}
  </div>;
}

export default function ProductScreens() {
  const phone = useProductPhoneWidth();
  return <WorkspaceTour key={phone ? 'phone' : 'wide'} phone={phone} />;
}

function WorkspaceTour({ phone }) {
  const screens = phone ? phoneTourScreens : explorerScreens;
  const [active, select] = useState(0);
  const { runway, pin, jump } = usePhoneTourScroll(phone, screens.length, select);
  const selectTab = index => phone && jump.current ? jump.current(index) : select(index);
  const [device, setDevice] = useState('auto');
  const [theme, setTheme] = useState('light');
  const [expanded, setExpanded] = useState(false);
  const tabs = useRef([]);
  const dialog = useRef(null);
  const openButton = useRef(null);
  const screen = screens[active];
  const captures = workspacePhoneCaptures(screen.id);
  const phonePreview = device === 'phone' || (device === 'auto' && (phone || hasOriginalPhoneCaptures));
  const phoneCapture = captures.find(item => item.theme === theme) || captures[0];
  const capture = phonePreview && phoneCapture;
  const inlineCapture = phone ? phoneCapture : capture;

  useEffect(() => {
    const next = screens[active + 1];
    if (!phone || !next || navigator.connection?.saveData || !window.IntersectionObserver) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      const captures = workspacePhoneCaptures(next.id);
      const image = new Image();
      image.src = (captures.find(item => item.theme === theme) || captures[0]).src;
      image.decode?.().catch(() => {});
      observer.disconnect();
    });
    observer.observe(pin.current);
    return () => observer.disconnect();
  }, [phone, screens, active, theme, pin]);
  const toggleTheme = () => setTheme(value => value === 'dark' ? 'light' : 'dark');
  const controls = <TourControls device={device} onDevice={setDevice} theme={theme} onTheme={toggleTheme} showTheme={!capture || captures.length > 1} />;
  const moveTab = event => {
    const offsets = { ArrowLeft: -1, ArrowRight: 1 };
    let next;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = screens.length - 1;
    else if (offsets[event.key]) next = (active + offsets[event.key] + screens.length) % screens.length;
    else return;
    event.preventDefault();
    selectTab(next);
    tabs.current[next]?.focus();
  };

  const openPreview = () => {
    dialog.current.showModal();
    setExpanded(true);
  };

  const caption = <div className="sx-tour-caption">
    <p>{screen.description}{!phone && <small>{capture ? 'Full phone screenshot' : 'Interactive mockups with sample records'}</small>}</p>
    <button ref={openButton} type="button" className="sx-tour-expand" onClick={openPreview}>
      <Expand size={17} aria-hidden="true" />Expand preview
    </button>
  </div>;

  return <><section ref={runway} className={phone ? 'sx-tour sx-phone-tour' : 'sx-tour'} aria-label="Workspace tour">
    <div ref={pin} className={phone ? 'sx-phone-tour-pin' : undefined}>
    <div className="sx-tour-tools">
      <div role="tablist" className="sx-tour-tabs" aria-label="Workspace screens" onKeyDown={moveTab}>
        {screens.map(({ id, name }, index) => {
          const Icon = icons[id];
          return <button type="button" role="tab" key={id} id={'sx-tour-tab-' + id}
            ref={node => { tabs.current[index] = node; }} tabIndex={index === active ? 0 : -1}
            aria-selected={index === active} aria-controls="sx-tour-panel" onClick={() => selectTab(index)}>
            <Icon size={16} aria-hidden="true" />{name}
          </button>;
        })}
      </div>
      {!phone && controls}
    </div>
    <div id="sx-tour-panel" role="tabpanel" tabIndex={0} aria-labelledby={'sx-tour-tab-' + screen.id} data-capture={inlineCapture ? '' : undefined}>
      {!phone && inlineCapture && caption}
      {phone ? <PhoneTourStage screens={screens} selected={active} theme={theme} expanded={expanded} />
        : <WorkspacePreview screen={screen} device={device} theme={theme} capture={inlineCapture} framed={false} />}
      {(phone || !inlineCapture) && caption}
    </div>
    {phone && <div className="sx-phone-tour-navigation">
      <span>Scroll to explore</span><a href="#after-workspace-tour">Skip tour</a>
    </div>}
    </div>
    <dialog ref={dialog} className="sx-tour-dialog" aria-labelledby="sx-tour-dialog-title" data-capture={capture ? '' : undefined} onClose={() => {
      setExpanded(false);
      openButton.current?.focus({ preventScroll: true });
    }}>
      <div className="sx-tour-dialog-heading">
        <h2 id="sx-tour-dialog-title">{screen.name} preview</h2>
        <button type="button" aria-label="Close preview" onClick={() => dialog.current.close()}><X size={20} aria-hidden="true" /></button>
      </div>
      {expanded && <>
        {controls}
        {phone && screen.id === 'overview' && phonePreview
          ? <ProductTourOverview active={expanded} capture={capture} framed={false} className="sx-tour-screenshot" />
          : <WorkspacePreview screen={screen} device={device} theme={theme} capture={capture} framed={false} />}
      </>}
    </dialog>
  </section>{phone && <div id="after-workspace-tour" tabIndex={-1} />}</>;
}
