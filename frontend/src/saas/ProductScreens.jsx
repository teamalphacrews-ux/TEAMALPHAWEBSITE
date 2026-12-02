import { useEffect, useRef } from 'react';
import { Clapperboard, Expand, Layers3, Moon, Sun, Wallet } from 'lucide-react';
import { explorerAlt, explorerFiles, explorerScreens, explorerSizes, mountScreenExplorer } from './productScreenExplorer';
import './productScreens.css';
import './productScreenExplorer.css';

const icons = { overview: Layers3, finance: Wallet, production: Clapperboard };
const first = explorerScreens[0];
const initial = explorerFiles(first.id, false);

export default function ProductScreens() {
  const root = useRef(null);
  useEffect(() => mountScreenExplorer(root.current), []);

  return <div className="sos-demo sos-product-preview sos-screen-preview" ref={root}>
    <div className="sos-preview-tools">
      <div role="tablist" aria-label="Product demo screens">
        {explorerScreens.map(screen => {
          const active = screen === first;
          const Icon = icons[screen.id];
          return <button type="button" role="tab" key={screen.id} data-screen-tab={screen.id}
            id={'sos-demo-tab-' + screen.id} aria-selected={active} aria-controls="sos-demo-content" tabIndex={active ? 0 : -1}>
            <Icon size={18} aria-hidden="true" /><span>{screen.name}<small>{screen.label}</small></span>
          </button>;
        })}
      </div>
      <button type="button" className="sos-preview-theme" aria-label="Dark preview" aria-pressed="false">
        <Moon size={16} aria-hidden="true" className="explorer-moon" />
        <Sun size={16} aria-hidden="true" className="explorer-sun" /><span>Dark preview</span>
      </button>
    </div>
    <div className="sos-screen-feedback" role="status" aria-live="polite" aria-atomic="true">
      <span data-screen-status="">Overview · Daylight preview</span>
      <button type="button" data-screen-retry="" hidden>Try again</button>
    </div>
    <div className="sos-screen-panel" id="sos-demo-content" role="tabpanel" tabIndex={0} aria-labelledby="sos-demo-tab-overview" aria-busy="false">
      <picture className="sos-product-screen-image has-phone-source">
        <source media="(max-width: 600px)" srcSet={initial.mobile} width="780" height="1688" />
        <img src={initial.desktop} srcSet={initial.srcset} sizes={explorerSizes} width="1440" height="960"
          loading="lazy" decoding="async" alt={explorerAlt(first, false)} />
      </picture>
      <div className="sos-screen-caption">
        <div><p>{first.description}</p><span>Sample workspace</span></div>
        {['desktop', 'mobile'].map(device => <a key={device} className={'sos-screen-expand ' + device}
          href={device === 'mobile' ? initial.mobile : initial.desktop2x} target="_blank" rel="noreferrer">
          <Expand size={16} aria-hidden="true" />{device === 'mobile' ? 'Enlarge' : 'Enlarge screen'}
        </a>)}
      </div>
    </div>
  </div>;
}
