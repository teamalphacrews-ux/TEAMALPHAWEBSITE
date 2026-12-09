import { useRef, useState } from 'react';
import { ChevronDown, Clapperboard, Expand, Layers3, Monitor, Moon, Smartphone, Sun, X, Wallet } from 'lucide-react';
import ProductWorkspaceMockup from './ProductWorkspaceMockup';
import ProductFullPhoneCapture from './ProductFullPhoneCapture';
import { hasOriginalPhoneCaptures, workspacePhoneCaptures } from './productPhoneCaptures';
import { explorerScreens } from './productScreenExplorer';
import useProductPhoneWidth from './useProductPhoneWidth';
import './productMockupTour.css';

const icons = { overview: Layers3, finance: Wallet, production: Clapperboard };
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

function WorkspacePreview({ screen, device, theme, capture }) {
  if (capture) return <div className="sx-tour-stage sx-tour-photo-stage">
    <ProductFullPhoneCapture capture={capture} className="sx-tour-screenshot" loading="eager" />
  </div>;
  return <div className="sx-tour-stage" data-view={device}>
    {device !== 'phone' && <ProductWorkspaceMockup view={screen.id} device="desktop" theme={theme} className="sx-tour-desktop" />}
    {device !== 'desktop' && <ProductWorkspaceMockup view={screen.id} device="phone" theme={theme} className="sx-tour-phone" />}
  </div>;
}

export default function ProductScreens() {
  const phone = useProductPhoneWidth();
  const [active, setActive] = useState(0);
  const [device, setDevice] = useState('auto');
  const [theme, setTheme] = useState('light');
  const [expanded, setExpanded] = useState(false);
  const tabs = useRef([]);
  const dialog = useRef(null);
  const openButton = useRef(null);
  const screen = explorerScreens[active];
  const captures = workspacePhoneCaptures(screen.id);
  const phonePreview = device === 'phone' || (device === 'auto' && (phone || hasOriginalPhoneCaptures));
  const capture = phonePreview && (captures.find(item => item.theme === theme) || captures[0]);

  const toggleTheme = () => setTheme(value => value === 'dark' ? 'light' : 'dark');
  const controls = <TourControls device={device} onDevice={setDevice} theme={theme} onTheme={toggleTheme} showTheme={!capture || captures.length > 1} />;
  const moveTab = event => {
    const offsets = { ArrowLeft: -1, ArrowRight: 1 };
    let next;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = explorerScreens.length - 1;
    else if (offsets[event.key]) next = (active + offsets[event.key] + explorerScreens.length) % explorerScreens.length;
    else return;
    event.preventDefault();
    setActive(next);
    tabs.current[next]?.focus();
  };

  const openPreview = () => {
    dialog.current.showModal();
    setExpanded(true);
  };

  const caption = <div className="sx-tour-caption">
    <p>{screen.description}<small>{capture ? 'Full phone screenshot' : 'Interactive mockups with sample records'}</small></p>
    <button ref={openButton} type="button" className="sx-tour-expand" onClick={openPreview}>
      <Expand size={17} aria-hidden="true" />Expand preview
    </button>
  </div>;

  return <section className="sx-tour" aria-label="Workspace tour">
    <div className="sx-tour-tools">
      <div role="tablist" className="sx-tour-tabs" aria-label="Workspace screens" onKeyDown={moveTab}>
        {explorerScreens.map(({ id, name }, index) => {
          const Icon = icons[id];
          return <button type="button" role="tab" key={id} id={'sx-tour-tab-' + id}
            ref={node => { tabs.current[index] = node; }} tabIndex={index === active ? 0 : -1}
            aria-selected={index === active} aria-controls="sx-tour-panel" onClick={() => setActive(index)}>
            <Icon size={16} aria-hidden="true" />{name}
          </button>;
        })}
      </div>
      {phone ? <details className="sx-tour-display">
        <summary>Display options<ChevronDown size={15} aria-hidden="true" /></summary>
        {controls}
      </details> : controls}
    </div>
    <div id="sx-tour-panel" role="tabpanel" tabIndex={0} aria-labelledby={'sx-tour-tab-' + screen.id} data-capture={capture ? '' : undefined}>
      {capture && caption}
      <WorkspacePreview screen={screen} device={device} theme={theme} capture={capture} />
      {!capture && caption}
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
        <WorkspacePreview screen={screen} device={device} theme={theme} capture={capture} />
      </>}
    </dialog>
  </section>;
}
