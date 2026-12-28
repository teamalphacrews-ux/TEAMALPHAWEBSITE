import { useState } from 'react';
import { ArrowUpRight, CalendarDays, LayoutGrid, Link2 } from 'lucide-react';
import { heroImageSet, homeImage } from './homeScreens';
import { Lightbox } from './HomeGallery';
import useHydrated from './useHydrated';
import './heroStudioPreview.css';

const scenes = [
  {
    title: 'Overview',
    icon: LayoutGrid,
    wide: 'overview',
    phone: 'overview',
    heading: 'Your day at a glance',
    link: '#tour-overview',
    action: 'Explore overview',
  },
  {
    title: 'Shoot day',
    icon: CalendarDays,
    wide: 'calendar',
    phone: 'shoot',
    heading: 'From calendar to call sheet',
    link: '#tour-calendar',
    action: 'Explore calendar',
  },
  {
    title: 'Client link',
    icon: Link2,
    wide: 'smartLink',
    phone: 'clientDelivery',
    heading: 'One private link for every client',
    link: '#smart-link',
    action: 'Try the Smart Link demo',
  },
];

export default function HeroStudioPreview({ pageMode }) {
  const interactive = useHydrated();
  const [active, setActive] = useState(0);
  const [shot, setShot] = useState(null);
  const scene = scenes[active];

  function openImage(event, device) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setShot({ src: event.currentTarget.href, device, title: scene.title });
  }

  return (
    <div className="studio-hero-preview">
      <div className="studio-hero-devices" data-hero-scene={scene.wide}>
        <div className="studio-hero-field" />
        <a href={homeImage(scene.wide, 'desktop', pageMode)} className="studio-hero-desktop" aria-label={'Enlarge desktop preview of ' + scene.title}
          onClick={event => openImage(event, 'desktop')}>
          <span className="studio-hero-chrome">
            <img src="/assets/studio-x-os/symbol-color-144-20261108.webp" width="18" height="18" alt="" />
            <span>{scene.title}</span>
            <span className="studio-hero-sample">Sample workspace</span>
          </span>
          <img key={scene.wide} className="studio-hero-screen" src={homeImage(scene.wide, 'desktop', pageMode)}
            srcSet={heroImageSet(scene.wide, 'desktop', pageMode)}
            sizes="(max-width: 899px) min(79vw, 600px), min(43vw, 696px)"
            fetchPriority={active === 0 ? 'high' : undefined} width="2160" height="1350" alt="" />
        </a>
        <a href={homeImage(scene.phone, 'phone', pageMode)} className="studio-hero-phone" aria-label={'Enlarge phone preview of ' + scene.title}
          onClick={event => openImage(event, 'phone')}>
          <img key={scene.phone} className="studio-hero-screen" src={homeImage(scene.phone, 'phone', pageMode)}
            srcSet={heroImageSet(scene.phone, 'phone', pageMode)}
            sizes="(max-width: 899px) min(23vw, 175px), min(13vw, 196px)"
            fetchPriority="low" decoding="async" width="786" height="1704" alt="" />
        </a>
      </div>
      {shot && <Lightbox {...shot} mode={pageMode} close={() => setShot(null)}/>}

      <div className="studio-hero-controls">
        <div className="studio-hero-scenes" role="group" aria-label="Sample workspace views">
          {scenes.map(({ title, icon, link }, index) => {
            const Icon = icon;
            const label = <><Icon size={15} aria-hidden="true" /><span>{title}</span></>;
            return !interactive
              ? <a key={title} href={link} data-active={index === active}>{label}</a>
              : <button type="button" key={title} aria-pressed={index === active} data-active={index === active}
                  onClick={() => setActive(index)}>{label}</button>;
          })}
        </div>
        <div className="studio-hero-caption" aria-live="polite" aria-atomic="true">
          <a href={scene.link} aria-label={scene.heading + ' — ' + scene.action}>
            {scene.heading} <ArrowUpRight size={15} aria-hidden="true" />
          </a>
        </div>
      </div>
    </div>
  );
}
