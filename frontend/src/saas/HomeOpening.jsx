import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUpRight, Menu, X } from 'lucide-react';
import { PRODUCT_BRAND } from './productBrandAssets';
import { homeImage } from './homeScreens';

const chapters = [
  ['sos-main', 'Overview'], ['product-demo', 'Workspace'], ['on-the-go', 'Mobile'],
  ['smart-link', 'Client link'], ['plans', 'Plans'],
];

export function HomeBrand({ href = '#sos-main' }) {
  return <a className="xh-brand" href={href} aria-label="Studio X OS home">
    <img src={PRODUCT_BRAND.symbol} width="38" height="38" alt="" />Studio X OS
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

export function HomeScreens({ wide = false }) {
  return <div className="xh-ensemble">
    {wide && <img className="xh-print xh-far-left" src={homeImage('calendar', 'tablet')} alt="Studio shoot calendar" loading="lazy" width="820" height="1180" />}
    <img className="xh-print xh-near-left" src={homeImage('project', 'phone')} alt="A booked project, its schedule and delivery checklist" width="393" height="852" />
    {wide && <img className="xh-print xh-far-right" src={homeImage('tasks', 'tablet')} alt="Production tasks and upcoming deadlines" loading="lazy" width="820" height="1180" />}
    <img className="xh-print xh-near-right" src={homeImage('finance', 'phone')} alt="Studio finance and booking payments" width="393" height="852" />
    <div className="xh-handset">
      <img className="xh-display" src={homeImage('overview', 'phone', true)} fetchPriority="high" width="393" height="852" alt="Studio X OS Overview showing tasks, projects and payments in a sample studio" />
    </div>
  </div>;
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
