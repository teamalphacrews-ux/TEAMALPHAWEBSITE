import { useState, useSyncExternalStore } from 'react';
import PhoneTourStage from './PhoneTourStage';
import usePhoneTourScroll from './usePhoneTourScroll';
import { homeImage } from './homeScreens';
import './homeMobile.css';

const views = [
  ['overview', 'Overview', 'Check today’s sessions and deadlines before heading out.'],
  ['finance', 'Finance', 'See what’s paid and what’s still due while you’re on location.'],
  ['project', 'Projects', 'Find the shoot schedule, crew and client details on the way.'],
  ['tasks', 'Production', 'Check which edits are waiting for review.'],
  ['smartLink', 'Client link', 'See the latest progress from your client’s perspective.'],
].map(([id, label, description]) => ({
  id, label, description, capture: {
    src: homeImage(id, 'phone', true), alt: description, theme: 'dark', width: 786, height: 1704,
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

export default function HomeMobile() {
  const [selected, setSelected] = useState(0);
  const pinned = useSyncExternalStore(watchPin, isPinned, serverPinned);
  const { runway, pin, jump } = usePhoneTourScroll(pinned, views.length, setSelected);
  return <section id="on-the-go" className="xh-mobile" ref={runway} data-pinned={pinned} aria-labelledby="xh-phone-title">
    <div ref={pin} className="xh-wrap xh-mobile-stage">
      <div>
        <h2 id="xh-phone-title">On location. <br/>Still in sync.</h2>
        <p aria-live="polite">{views[selected].description}</p>
        <div className="xh-steps" role="group" aria-label="Mobile tour">
          {views.map(({ id, label }, i) => <button type="button" key={id} aria-pressed={i === selected}
            onClick={() => jump.current ? jump.current(i) : setSelected(i)}>{label}</button>)}
        </div>
      </div>
      <PhoneTourStage screens={views} selected={selected} theme="dark" />
    </div>
  </section>;
}
