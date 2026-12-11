import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import ProductFullPhoneCapture from './ProductFullPhoneCapture';
import ProductWorkspaceMockup from './ProductWorkspaceMockup';
import { hasOriginalPhoneCaptures, useChapterPhoneCapture } from './productPhoneCaptures';
import './productWorkbench.css';

const mediaQuery = '(max-width: 850px), (max-height: 760px), (prefers-reduced-motion: reduce)';
const capabilities = [
  { name: 'People', screen: 'team', theme: 'light', caption: 'Team members and their workspace roles', phone: 'project', phoneCaption: 'Assigned crew in the project overview', title: 'People, in the right place.', copy: 'Contacts, team invitations and owner, administrator and staff roles. Give each person their own access to your studio workspace.' },
  { name: 'Your view', screen: 'overview', theme: 'dark', caption: 'Today’s schedule and studio priorities', phone: 'overview', phoneCaption: 'Studio overview', title: 'A view that feels like you.', copy: 'Arrange your overview, hide cards you don’t need and bring them back later. Choose day or dark mode and set a comfortable text size.' },
  { name: 'Your brand', screen: 'studio-brand', theme: 'light', caption: 'Document logo, accent color and typography', phone: 'settings', phoneCaption: 'Studio profile and brand settings', title: 'Your name on the experience.', copy: 'Studio profile, logo, business details and document templates. Present quotes, invoices and client updates with your studio’s identity.' },
  { name: 'Your studio', screen: 'settings', theme: 'dark', caption: 'Settings for the sample workspace', phone: 'navigation', phoneCaption: 'Studio menu and workspace controls', title: 'Space for your own business.', copy: 'Separate studio workspaces keep business records together. Invite your team as you grow, with a plan based on the seats you need.' },
];
const clamp = value => Math.max(0, Math.min(1, value));

export function CapabilityArt({ index }) {
  const { screen, theme, caption, phone, phoneCaption } = capabilities[index];
  const capture = useChapterPhoneCapture(phone, screen, theme, caption);
  return (
    <figure className="sos-workbench-art">
      {capture ? <ProductFullPhoneCapture capture={capture} /> : <ProductWorkspaceMockup view={screen} theme={theme} className="sos-chapter-preview" />}
      <figcaption className="sos-workbench-caption">{hasOriginalPhoneCaptures ? phoneCaption : `${caption} · Sample preview`}</figcaption>
    </figure>
  );
}

export default function ProductWorkbench({ scrollDriven = true }) {
  const root = useRef(null), runway = useRef(null), pin = useRef(null), viewport = useRef(null), rail = useRef(null), panels = useRef([]);
  const [compactViewport, setCompactViewport] = useState(() => typeof window === 'undefined' || window.matchMedia(mediaQuery).matches);
  const compact = hasOriginalPhoneCaptures || !scrollDriven || compactViewport;
  const [active, setActive] = useState(0);
  const activeRef = useRef(0), navigation = useRef(null);
  useEffect(() => {
    if (!scrollDriven) return;
    const media = window.matchMedia(mediaQuery);
    const update = () => setCompactViewport(media.matches);
    update(); media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [scrollDriven]);
  useEffect(() => {
    const element = root.current;
    navigation.current = null;
    if (compact) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const bounds = runway.current.getBoundingClientRect();
      const top = parseFloat(getComputedStyle(pin.current).top) || 0;
      const stageHeight = pin.current.offsetHeight;
      const width = viewport.current.clientWidth;
      const distance = Math.max(0, rail.current.scrollWidth - width);
      const progress = clamp((top - bounds.top) / Math.max(1, bounds.height - stageHeight));
      const focusedPanel = panels.current.findIndex(node => node?.contains(document.activeElement));
      const locked = focusedPanel >= 0 && document.activeElement?.matches(':focus-visible');
      const position = locked ? focusedPanel / 3 : progress;
      const pending = navigation.current;
      if (pending && !pending.until) pending.until = performance.now() + 1800;
      const next = pending && performance.now() < pending.until ? pending.index : Math.round(position * 3);
      if (pending && (Math.abs(progress - pending.index / 3) < .008 || performance.now() >= pending.until)) navigation.current = null;
      element.style.setProperty('--workbench-shift', `${-position * distance}px`);
      element.style.setProperty('--workbench-progress', position.toFixed(4));
      if (next !== activeRef.current) { activeRef.current = next; setActive(next); }
    };
    const schedule = () => { if (!frame && !document.hidden) frame = requestAnimationFrame(update); };
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    resize?.observe(runway.current); resize?.observe(viewport.current);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    document.addEventListener('visibilitychange', schedule);
    element.addEventListener('focusin', schedule); element.addEventListener('focusout', schedule);
    update();
    return () => {
      cancelAnimationFrame(frame); resize?.disconnect();
      window.removeEventListener('scroll', schedule); window.removeEventListener('resize', schedule);
      document.removeEventListener('visibilitychange', schedule);
      element.removeEventListener('focusin', schedule); element.removeEventListener('focusout', schedule);
      element.style.removeProperty('--workbench-shift'); element.style.removeProperty('--workbench-progress');
    };
  }, [compact]);
  const choose = index => {
    const next = Math.max(0, Math.min(3, index));
    activeRef.current = next; setActive(next);
    if (compact) return;
    const bounds = runway.current.getBoundingClientRect();
    const top = parseFloat(getComputedStyle(pin.current).top) || 0;
    navigation.current = { index: next, until: 0 };
    window.scrollTo({ top: window.scrollY + bounds.top - top + next / 3 * (bounds.height - pin.current.offsetHeight), behavior: 'smooth' });
  };
  const keys = event => {
    if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? 3 : (active + (event.key === 'ArrowRight' ? 1 : 3)) % 4;
    choose(next);
    event.currentTarget.querySelectorAll('button')[next]?.focus({ preventScroll: true });
  };
  return <section ref={root} className="sos-workbench sos-container" id="features" aria-labelledby="sos-workbench-heading" data-workbench={compact ? 'tabbed' : 'pinned'}>
    <header className="sos-section-heading"><h2 id="sos-workbench-heading">Make the workspace<br /><span>your own.</span></h2><p>Explore team access, overview preferences, studio branding and separate workspaces.</p></header>
    <div className="sos-workbench-runway" ref={runway}>
      <div className="sos-workbench-pin" ref={pin}>
        <div className="sos-workbench-controls">
          <div className="sos-workbench-tabs" role="tablist" aria-label="Explore studio capabilities" onKeyDown={keys}>
            {capabilities.map((item,index) => <button key={item.name} type="button" role="tab" id={'workbench-tab-'+index} aria-selected={active === index} aria-controls={'workbench-panel-'+index} tabIndex={active === index ? 0 : -1} onClick={()=>choose(index)}>{item.name}</button>)}
          </div>
          <div className="sos-workbench-arrows"><button type="button" aria-label="Previous capability" disabled={active===0} onClick={()=>choose(active-1)}><ArrowLeft size={18}/></button><button type="button" aria-label="Next capability" disabled={active===3} onClick={()=>choose(active+1)}><ArrowRight size={18}/></button></div>
        </div>
        <div className="sos-workbench-viewport" ref={viewport}>
          <div className="sos-workbench-rail" ref={rail}>
            {capabilities.map((item,index) => <div key={item.name} ref={node=>{panels.current[index]=node;}} className={'sos-workbench-plate plate-'+index} id={'workbench-panel-'+index} role="tabpanel" aria-labelledby={'workbench-tab-'+index} aria-hidden={active !== index || undefined} hidden={compact && active !== index} inert={active !== index} tabIndex={active === index ? 0 : -1}>
              <div className="sos-workbench-copy">
                <h3>{item.title}</h3>
                <p>{item.copy}</p>
              </div>
              <CapabilityArt index={index} />
            </div>)}
          </div>
        </div>
      </div>
    </div>
  </section>;
}
