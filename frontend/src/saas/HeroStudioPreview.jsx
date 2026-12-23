import { useState } from 'react';
import { ArrowUpRight, CalendarDays, LayoutGrid, Link2 } from 'lucide-react';
import { heroImageSet, homeImage } from './homeScreens';
import useHydrated from './useHydrated';
import './heroStudioPreview.css';

const scenes = [
  {
    title: 'Overview',
    icon: LayoutGrid,
    wide: 'overview',
    phone: 'project',
    heading: 'The whole studio at a glance',
    description: 'See today’s shoots, open tasks and upcoming payments.',
    link: '#tour-overview',
    action: 'Explore overview',
  },
  {
    title: 'Shoot day',
    icon: CalendarDays,
    wide: 'calendar',
    phone: 'shoot',
    heading: 'From calendar to call sheet',
    description: 'Review upcoming sessions and check the shoot-day details on your phone.',
    link: '#tour-calendar',
    action: 'Explore calendar',
  },
  {
    title: 'Smart Link',
    icon: Link2,
    wide: 'smartLink',
    phone: 'clientDelivery',
    heading: 'One private link for every client',
    description: 'Give clients one place for their quote, payments and delivery updates.',
    link: '#smart-link',
    action: 'Try the Smart Link demo',
  },
];

export default function HeroStudioPreview({ pageMode }) {
  const interactive = useHydrated();
  const [active, setActive] = useState(0);
  const scene = scenes[active];

  return (
    <div className="studio-hero-preview">
      <div className="studio-hero-devices" data-hero-scene={scene.wide} aria-hidden="true">
        <div className="studio-hero-field" />
        <div className="studio-hero-desktop">
          <div className="studio-hero-chrome">
            <img src="/assets/studio-x-os/symbol-color-144-20261108.webp" width="18" height="18" alt="" />
            <span>{scene.title}</span>
            <span className="studio-hero-sample">Sample workspace</span>
          </div>
          <img key={scene.wide} className="studio-hero-screen" src={homeImage(scene.wide, 'desktop', pageMode)}
            srcSet={heroImageSet(scene.wide, 'desktop', pageMode)}
            sizes="(max-width: 960px) min(77vw, 585px), min(41vw, 666px)"
            fetchPriority={active === 0 ? 'high' : undefined} width="2160" height="1350" alt="" />
        </div>
        <div className="studio-hero-phone">
          <img key={scene.phone} className="studio-hero-screen" src={homeImage(scene.phone, 'phone', pageMode)}
            srcSet={heroImageSet(scene.phone, 'phone', pageMode)}
            sizes="(max-width: 960px) min(22vw, 164px), min(12vw, 186px)"
            fetchPriority="low" decoding="async" width="786" height="1704" alt="" />
        </div>
      </div>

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
        <div className="studio-hero-caption">
          <div aria-live="polite" aria-atomic="true">
            <strong>{scene.heading}</strong>
            <p>{scene.description}</p>
          </div>
          <a href={scene.link} aria-label={scene.action}>
            <span>{scene.action}</span><ArrowUpRight size={17} aria-hidden="true" />
          </a>
        </div>
      </div>
    </div>
  );
}
