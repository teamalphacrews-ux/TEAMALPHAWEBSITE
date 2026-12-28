import { useEffect, useEffectEvent, useId, useRef } from 'react';
import { Volume1, Volume2, VolumeX } from 'lucide-react';
import './volumeDial.css';

const STEP = 5;
const ARC = 'M28 110 A58 58 0 1 1 110 110';
const snap = value => Math.max(0, Math.min(100, Math.round(value / STEP) * STEP));

export default function VolumeDial({ value, onChange, label = 'Notification volume' }) {
  const dial = useRef(null);
  const gradient = useId();
  const volume = value;
  const Icon = volume === 0 ? VolumeX : volume < 50 ? Volume1 : Volume2;

  const change = next => {
    const level = snap(next);
    if (level !== volume) onChange(level);
  };

  // Existing account values can fall between the five-point dial stops.
  const up = (Math.floor(volume / STEP) + 1) * STEP;
  const down = (Math.ceil(volume / STEP) - 1) * STEP;
  const adjustWheel = useEffectEvent(event => {
    if (document.activeElement !== dial.current || !event.cancelable ||
        event.ctrlKey || event.metaKey || event.shiftKey || event.altKey ||
        Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    event.preventDefault();
    change(event.deltaY < 0 ? up : down);
  });

  useEffect(() => {
    const element = dial.current;
    const handleWheel = event => adjustWheel(event);
    element.addEventListener('wheel', handleWheel, { passive: false });
    return () => element.removeEventListener('wheel', handleWheel);
  }, []);

  const handleKey = event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const next = {
      ArrowUp: up, ArrowRight: up,
      ArrowDown: down, ArrowLeft: down,
      Home: 0, End: 100,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    change(next);
  };

  const point = event => {
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - left - width / 2;
    const y = event.clientY - top - height / 2;
    if (Math.hypot(x, y) < width * 0.22) return;
    // Sweep clockwise from the lower left. Hold the nearest end while dragging across the gap.
    const angle = (Math.atan2(y, x) * 180 / Math.PI + 225) % 360;
    if (angle <= 270) change(angle / 270 * 100);
    else if (event.type === 'pointerdown') change(angle < 315 ? 100 : 0);
    else change(volume >= 50 ? 100 : 0);
  };

  return (
    <div ref={dial} className="sx-volume-dial" role="slider" tabIndex={0}
      aria-label={label} aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={volume} aria-valuetext={`${volume}%`} onKeyDown={handleKey}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        point(event);
      }}
      onPointerMove={event => {
        if (event.isPrimary && event.currentTarget.hasPointerCapture(event.pointerId)) point(event);
      }}
    >
      <svg viewBox="0 0 138 138" aria-hidden="true" focusable="false" textAnchor="middle">
        <defs>
          <linearGradient id={gradient}>
            <stop stopColor="var(--palette-sheen, #1676ff)" />
            <stop offset="0.48" stopColor="var(--palette-accent, #079fe5)" />
            <stop offset="1" stopColor="var(--palette-tail, #02b5a4)" />
          </linearGradient>
        </defs>
        <g fill="none" strokeWidth="9" strokeLinecap="round">
          <path className="sx-volume-dial__track" d={ARC} />
          {volume > 0 && <path className="sx-volume-dial__level" d={ARC} stroke={`url(#${gradient})`}
            pathLength="100" strokeDasharray="100" strokeDashoffset={100 - volume} />}
        </g>
        <circle className="sx-volume-dial__thumb" cx="28" cy="110" r="7.5"
          transform={`rotate(${volume * 2.7} 69 69)`} />
        <Icon x="57" y="36" size={24} strokeWidth={2.1} />
        <text className="sx-volume-dial__value" key={volume} fontSize="32" x="69" y="94">
          {volume}<tspan dx="1" fontSize="18">%</tspan>
        </text>
        <g className="sx-volume-dial__limits" fontSize="11">
          <text x="28" y="133">0</text>
          <text x="69" y="130">Volume</text>
          <text x="110" y="133">100</text>
        </g>
      </svg>
    </div>
  );
}
