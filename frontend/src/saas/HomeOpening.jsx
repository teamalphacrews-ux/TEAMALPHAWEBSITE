import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUpRight, Maximize2, Menu, X } from 'lucide-react';
import { homeImage, openingHandsetSizes, openingImageSet } from './homeScreens';
import { Lightbox } from './HomeGallery';

const chapters = [
  ['sos-main', 'Overview'], ['product-demo', 'Workspace'], ['on-the-go', 'Mobile'],
  ['smart-link', 'Client link'], ['plans', 'Plans'],
];

export function HomeBrand({ href = '#sos-main', symbolOnly = false }) {
  return <a className="xh-brand" href={href} aria-label="Studio X OS home">
    <img src="/assets/studio-x-os/symbol-color-144-20261108.webp" width="38" height="38" alt="" />{!symbolOnly && 'Studio X OS'}
  </a>;
}

export function HomeNav() {
  const [section, setSection] = useState('sos-main');
  const [open, setOpen] = useState(false);
  const menu = useRef(null);
  const toggle = useRef(null);
  useEffect(() => {
    const targets = chapters.map(([id]) => document.getElementById(id));
    const track = () => setSection(targets.findLast(el => el && el.getBoundingClientRect().top <= 112)?.id || 'sos-main');
    const initial = requestAnimationFrame(() => {
      if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
      track();
    });
    window.addEventListener('scroll', track, { passive: true });
    window.addEventListener('resize', track);
    return () => {
      window.removeEventListener('scroll', track);
      window.removeEventListener('resize', track);
      cancelAnimationFrame(initial);
    };
  }, []);
  useEffect(() => {
    if (!open) return;
    const close = event => {
      if (event.key === 'Escape') {
        setOpen(false);
        toggle.current?.focus();
      } else if (event.type !== 'keydown' && !menu.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener('keydown', close);
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    return () => {
      document.removeEventListener('keydown', close);
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
    };
  }, [open]);
  return <>
    <a className="xh-skip" href="#sos-main">Skip to content</a>
    <header className="xh-head xh-wrap" ref={menu}>
      <HomeBrand />
      <button className="xh-menu" ref={toggle} aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open}
        aria-controls="xh-links" onClick={() => setOpen(!open)}>{open ? <X /> : <Menu />}</button>
      <nav id="xh-links" aria-label="Site" data-open={open} onClick={() => setOpen(false)}>
        <a href="#integrations">Integrations</a>
        <a href="/studio-os/docs">Guides</a>
        <a href="#questions">FAQs</a>
      </nav>
      <a className="xh-login" href="/studio-os/login">Sign in</a>
      <a className="xh-btn" href="/signup">Get started <ArrowUpRight size={15} /></a>
    </header>
    <nav className="xh-bar" aria-label="Explore Studio X OS">
      {chapters.map(([id, name]) => <a key={id} href={'#' + id} aria-current={id === section ? 'location' : undefined}>{name}</a>)}
    </nav>
  </>;
}

const openingScreens = [
  { key: 'overview', title: 'Overview', alt: 'Today’s tasks, projects and payments', dark: true },
  { key: 'project', title: 'Projects', alt: 'A booked project, its schedule and delivery checklist', position: 'near-left' },
  { key: 'finance', title: 'Finance', alt: 'Studio finance and booking payments', position: 'near-right' },
  { key: 'calendar', title: 'Calendar', alt: 'Studio shoot calendar', position: 'far-left', tablet: true },
  { key: 'tasks', title: 'Tasks', alt: 'Production tasks and upcoming deadlines', position: 'far-right', tablet: true },
];

function openingShot(screen) {
  const device = screen.tablet ? 'tablet' : 'phone';
  return { device, title: screen.title, src: homeImage(screen.key, device, screen.dark) };
}

function openingSources(screen, sizes) {
  return { srcSet: openingImageSet(screen.key, screen.tablet ? 'tablet' : 'phone', screen.dark), sizes };
}

export function HomeScreens({ wide = false }) {
  const [phone, setPhone] = useState(() => wide && !import.meta.env.SSR && window.matchMedia('(max-width: 700px)').matches);
  const [selected, setSelected] = useState(openingScreens[0]);
  const [preview, setPreview] = useState(null);
  useEffect(() => {
    if (!wide) return;
    const media = window.matchMedia('(max-width: 700px)');
    const resize = () => setPhone(media.matches);
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, [wide]);

  const current = phone ? selected : openingScreens[0];
  const sideScreens = wide ? openingScreens.slice(1) : openingScreens.slice(1, 3);
  return <>
    <div className="xh-ensemble">
      {!phone && sideScreens.map(screen => {
        const shot = openingShot(screen);
        const className = 'xh-print xh-' + screen.position;
        const sizes = wide ? (screen.tablet ? 'min(20vw, 216px)' : 'min(17vw, 185px)') : '148px';
        const image = <img key={screen.key} className={wide ? undefined : className} src={shot.src} alt={screen.alt}
          {...openingSources(screen, sizes)} loading={wide && !screen.tablet && !import.meta.env.SSR ? 'eager' : 'lazy'}
          width={screen.tablet ? 820 : 393} height={screen.tablet ? 1180 : 852} />;
        return wide ? <button key={screen.key} className={className} type="button" aria-label={'Enlarge ' + screen.title}
          onClick={() => setPreview(shot)}>{image}</button> : image;
      })}
      <div className="xh-handset">
        <img className="xh-display" src={openingShot(current).src} {...openingSources(current, wide ? openingHandsetSizes : '170px')}
          loading={wide ? 'eager' : 'lazy'} fetchPriority={wide ? 'high' : undefined} width="393" height="852" alt={current.alt} />
        {wide && <button type="button" className="xh-open-shot" aria-label={'Enlarge ' + current.title}
          onClick={() => setPreview(openingShot(current))}><Maximize2 size={16} aria-hidden="true" /></button>}
      </div>
    </div>
    {(phone || (wide && import.meta.env.SSR)) && <div className="xh-shot-picker" role="group" aria-label="Studio previews">
      {openingScreens.slice(0, 3).map(screen => <button key={screen.key} type="button" aria-pressed={screen === current}
        onClick={() => setSelected(screen)}>{screen.title}</button>)}
    </div>}
    {preview && <Lightbox {...preview} close={() => setPreview(null)} />}
  </>;
}

export function HomeHeadline() {
  return <>Your photography studio.<br/>All in one place.</>;
}

export function HomeHero() {
  return <section className="xh-hero" id="workspace" aria-labelledby="xh-title">
    <h1 id="xh-title"><HomeHeadline/></h1>
    <p>From the first enquiry to the final delivery.</p>
    <HomeScreens wide/>
    <a className="xh-btn xh-big" href="#product-demo">Explore the workspace <ArrowDown size={17}/></a>
  </section>;
}
