import { useState, useSyncExternalStore } from 'react';
import PhoneTourStage from './PhoneTourStage';
import usePhoneTourScroll from './usePhoneTourScroll';
import { captureMode, heroImageSet, homeImage } from './homeScreens';
import './homeMobile.css';
import { ChapterTitle } from './FutureChapter';
const commercial = import.meta.env.VITE_STUDIO_DEPLOYMENT === 'commercial';

const buildViews = pageMode => [
  ['overview', 'Overview', 'Check today’s sessions and deadlines before heading out.'],
  ['finance', 'Finance', 'See what’s paid and what’s still due while you’re on location.'],
  ['project', 'Projects', 'Find the couple’s brief and the crew assigned to their wedding.'],
  ['tasks', 'Production', 'Check which films and albums are waiting for review.'],
  ['smartLink', 'Client link', 'See the latest progress from your client’s perspective.'],
].map(([id, label, description]) => ({
  id, label, description, capture: {
    src: homeImage(id, 'phone', commercial ? pageMode : true),
    alt: description, width: 786, height: 1704,
    mode: pageMode, theme: commercial && captureMode(id, pageMode) === 'light' ? 'light' : 'dark',
  },
}));

const pinQuery = '(max-width: 700px) and (min-height: 705px) and (prefers-reduced-motion: no-preference)';
const isPinned = () => matchMedia(pinQuery).matches;
const serverPinned = () => false;

function watchPin(onChange) {
  const query = matchMedia(pinQuery);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

export default function HomeMobile({ pageMode }) {
  const views = buildViews(pageMode);
  const [selected, setSelected] = useState(0);
  const pinned = useSyncExternalStore(watchPin, isPinned, serverPinned);
  const { runway, pin, jump } = usePhoneTourScroll(pinned, views.length, setSelected);
  return <section id="on-the-go" className="xh-mobile" ref={runway} data-pinned={pinned} aria-labelledby="xh-phone-title">
    <div ref={pin} className="xh-wrap xh-mobile-stage">
      <div>
        {commercial ? <div data-scene="">
          <ChapterTitle headingId="xh-phone-title" number="03" label="Mobile workspace"
            title={['Your wedding day', 'schedule.']}
            description={['Check the venue, call time and crew', 'between the ceremony and reception.']}/>
        </div> : <h2 id="xh-phone-title">On location. <br/>Still in sync.</h2>}
        <p aria-live="polite">{views[selected].description}</p>
        <div className="xh-steps" role="group" aria-label="Mobile tour">
          {views.map(({ id, label }, i) => <button type="button" key={id} aria-pressed={i === selected}
            onClick={() => jump.current ? jump.current(i) : setSelected(i)}>{label}</button>)}
        </div>
        {commercial && <div className="fx-footnote">Works in your browser on phone, tablet and desktop.</div>}
      </div>
      {commercial ? <div className="fx-devices" data-scene="">
        <div className="fx-other-devices" aria-hidden="true">
          <img src={homeImage('overview', 'desktop', pageMode)} srcSet={heroImageSet('overview', 'desktop', pageMode)}
            sizes="min(85vw, 800px)" alt="" width="1440" height="900" loading="lazy"/>
          <img src={homeImage('calendar', 'tablet', pageMode)} alt="" width="820" height="1180" loading="lazy"/>
        </div>
        <PhoneTourStage screens={views} selected={selected} theme="dark" />
      </div> : <PhoneTourStage screens={views} selected={selected} theme="dark" />}
    </div>
  </section>;
}
