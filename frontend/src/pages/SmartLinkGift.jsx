import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, Sparkles } from 'lucide-react';
import { eventWish, rememberWelcome } from '../utils/smartLinkWelcome';
import { resolveStudioImage } from '../utils/settingsDefaults';
import { API_BASE_URL } from '../utils/apiConfig';
import { KeepsakeHeart, WrappedGift } from './SmartLinkGiftArt';
import './smartLinkGift.css';

const wishDuration = 5200;
const defaultMark = '/assets/studio-x-os/mark-20261104.webp';
const confetti = Array.from({ length: 48 }, (_, i) => {
  const angle = i * 2.39996;
  return {
    '--x': Math.round(Math.cos(angle) * (80 + i % 7 * 16)) + 'px',
    '--y': Math.round(Math.sin(angle) * 68 - 138 - i % 5 * 19) + 'px',
    '--spin': (i % 2 ? -1 : 1) * (240 + i * 9) + 'deg',
    '--lag': (i * 47 % 230) + 'ms',
    '--duration': (1550 + i * 61 % 920) + 'ms',
  };
});

function Constellation() {
  return (
    <svg className="sl-constellation" viewBox="0 0 720 480" aria-hidden="true" focusable="false" fill="none">
      <defs>
        <linearGradient id="gift-orbit" x2="1" y2=".35">
          <stop stopColor="currentColor" stopOpacity="0" /><stop offset=".33" stopColor="currentColor" />
          <stop offset=".72" stopColor="currentColor" stopOpacity=".08" /><stop offset="1" stopColor="currentColor" />
        </linearGradient>
      </defs>
      <g stroke="url(#gift-orbit)" transform="rotate(-18 360 240)">
        <ellipse cx="360" cy="240" rx="315" ry="117" opacity=".43" />
        <ellipse cx="360" cy="240" rx="332" ry="124" opacity=".22" />
        <ellipse cx="360" cy="240" rx="347" ry="131" opacity=".11" />
      </g>
      {Array.from({ length: 48 }, (_, i) => {
        const angle = i * 2.39996;
        const x = 360 + Math.cos(angle) * (187 + i % 8 * 21);
        const y = 240 + Math.sin(angle) * (115 + i % 5 * 27);
        return <circle key={i} cx={x} cy={y} r={i % 6 === 0 ? 2.6 : 1.4} fill="currentColor" opacity={.25 + i % 5 * .15} />;
      })}
      {[[184, 133, 1.1], [514, 72, .8], [563, 238, .92], [224, 362, .66], [123, 264, .5], [467, 383, .43]].map(([x, y, scale], i) =>
        <g key={x} transform={'translate(' + x + ' ' + y + ') scale(' + scale + ')'}>
          <path style={{ animationDelay: -i * .37 + 's' }} fill="currentColor" d="M0 -17Q1 -1 13 0 1 1 0 17 -1 1 -13 0 -1 -1 0 -17Z" />
        </g>
      )}
    </svg>
  );
}

export default function SmartLinkGift({ quote, storageKey, finished, onEnter }) {
  const [stage, setStage] = useState('wrapped');
  const ongoing = stage === 'opening';
  const wishing = stage === 'wish';
  const root = useRef(null);
  const proceed = useRef(null);
  const name = quote.clientName?.trim();
  const studio = quote.studio;
  const [wish, setWish] = useState('');
  const skip = () => {
    rememberWelcome(storageKey);
    onEnter();
  };
  const unwrap = () => {
    if (stage !== 'wrapped') return;
    rememberWelcome(storageKey);
    setWish(eventWish(quote.title, finished));
    setStage(window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'wish' : 'opening');
  };

  useLayoutEffect(() => {
    // The public phone demo has its own document. Leave focus on the
    // homepage if the visitor has already moved on from the phone.
    const owner = root.current.ownerDocument;
    if (wishing && (owner === document || owner.hasFocus())) proceed.current?.focus({ preventScroll: true });
  }, [wishing]);

  useEffect(() => {
    const escape = event => {
      if (event.key === 'Escape') {
        rememberWelcome(storageKey);
        onEnter();
      }
    };
    const owner = root.current.ownerDocument;
    owner.addEventListener('keydown', escape);
    return () => owner.removeEventListener('keydown', escape);
  }, [onEnter, storageKey]);

  useEffect(() => {
    if (stage === 'wrapped') return;
    if (stage === 'opening') {
      const reveal = setTimeout(() => setStage('wish'), 820);
      return () => clearTimeout(reveal);
    }
    // Give the client the full reading time if they switch away mid-greeting.
    let timer;
    const countdown = () => {
      clearTimeout(timer);
      if (!document.hidden) timer = setTimeout(onEnter, wishDuration);
    };
    countdown();
    document.addEventListener('visibilitychange', countdown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', countdown);
    };
  }, [stage, onEnter]);

  return (
    <main ref={root} className="sl-gift" data-stage={stage} style={{ '--wish-duration': wishDuration + 'ms' }}>
      <header className="sl-gift-head">
        <div>
          <img alt="" src={resolveStudioImage(studio?.logoUrl || defaultMark, API_BASE_URL)}
            onError={event => { if (event.currentTarget.getAttribute('src') !== defaultMark) event.currentTarget.src = defaultMark; }} />
          <span>{studio?.name || 'Studio X OS'}</span>
        </div>
        <button className="sl-gift-skip" type="button" onClick={skip}>Skip intro <ArrowRight size={15} aria-hidden="true" /></button>
      </header>
      <div className="sl-gift-stage">
        <div className="sl-gift-art" aria-hidden="true">
          <Constellation />
          {wishing ? <KeepsakeHeart /> : <WrappedGift />}
          {stage !== 'wrapped' && <div className="sl-confetti">
            {confetti.map((style, i) => <i key={i} style={style} />)}
          </div>}
        </div>
        <div className="sl-gift-message" aria-live="polite" aria-atomic="true">
          {wishing ? (
            <div className="sl-gift-wish">
              <h1>{name || 'With our best wishes'}</h1>
              <p>{wish}</p>
            </div>
          ) : <h1>{name ? 'For ' + name : 'A gift for you'}</h1>}
        </div>
        {wishing ? (
          <button ref={proceed} className="sl-gift-continue" type="button" onClick={onEnter}>
            Open Smart Link <ArrowRight size={18} aria-hidden="true" />
          </button>
        ) : (
          <button className="sl-gift-open" type="button" onClick={unwrap} aria-disabled={ongoing}>
            <Sparkles size={18} aria-hidden="true" /> Tap to open
          </button>
        )}
      </div>
    </main>
  );
}
