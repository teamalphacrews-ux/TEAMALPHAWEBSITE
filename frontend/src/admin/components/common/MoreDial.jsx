import { useLayoutEffect, useRef } from 'react';
import { ArrowUpRight, Send } from 'lucide-react';
import { studioText } from '../../../utils/studioTranslations';
import { wrapIndex } from './moreMenuModel';
import { dialAngle, dialPoint, nearestRotation } from './moreDialGeometry';
import './moreDial.css';

function DialIcon({ card }) {
  const Icon = card.path === '/admin/crm' ? Send : card.icon;
  return <Icon aria-hidden="true" strokeWidth={1.75} />;
}
const compact = { billing: 'Billing', communication: 'Messages' };

// The scale stays stationary. Only the selector and its index dot rotate.
const scale = <svg viewBox="-150 -150 300 300" className="sx-dial-scale" aria-hidden="true"
  stroke="currentColor" strokeLinecap="round">
  {Array.from({ length: 60 }, (_, i) => (
    <line key={i} x1="0" y1="-87" x2="0" y2={i % 5 === 0 ? -96 : -91}
      transform={`rotate(${i * 6})`} vectorEffect="non-scaling-stroke" />
  ))}
</svg>;

function ringPoint(event, box, count) {
  return dialPoint(event.clientX - box.left - box.width / 2, event.clientY - box.top - box.height / 2, box.width, count);
}

export default function MoreDial({ cards, active: current, onSelect, preferences, renderShortcut }) {
  const { language } = preferences;
  const count = cards.length;
  const index = cards.indexOf(current);
  const pointer = useRef(null);
  const dragged = useRef(false);
  const indicator = useRef(null);
  const angle = current ? dialAngle(index, count) : null;
  const rotation = useRef(angle ?? 0);

  function turnTo(target) {
    rotation.current = nearestRotation(rotation.current, target);
    indicator.current.style.transform = `rotate(${rotation.current}deg)`;
  }

  useLayoutEffect(() => {
    if (indicator.current && !pointer.current?.scrubbing) turnTo(angle);
  }, [angle]);

  if (!current) return null;
  const title = card => card.label ?? studioText(language, card.name);
  const label = language === 'en' && compact[current.id] ? compact[current.id] : title(current);

  function start(event) {
    if (!event.isPrimary || event.button !== 0 || count < 2 || pointer.current) return;
    const wheel = event.currentTarget;
    const box = wheel.getBoundingClientRect();
    const point = ringPoint(event, box, count);
    dragged.current = false;
    pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY, box, index, point };
    // Captured events bubble to the wheel. Keep the native tap target intact.
    (event.target.closest('a, button') || wheel).setPointerCapture(event.pointerId);
  }

  function move(event) {
    const press = pointer.current;
    if (press?.id !== event.pointerId) return;
    if (!dragged.current && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 6) return;
    dragged.current = true;
    if (!press.point) return; // A swipe across the centre is handled on release.
    const point = ringPoint(event, press.box, count);
    if (!point) return;
    if (!press.scrubbing) {
      press.scrubbing = true;
      event.currentTarget.dataset.dragging = '';
    }
    press.point = point;
    turnTo(point.rotation);
    if (point.index !== index) onSelect(cards[point.index].key);
  }

  function finish(event) {
    const press = pointer.current;
    if (press?.id !== event.pointerId) return;
    pointer.current = null;
    delete event.currentTarget.dataset.dragging;
    const released = event.type === 'pointerup';
    let target = press.index;
    if (released && dragged.current && press.point) {
      // A fast flick can finish past the last pointermove.
      target = (ringPoint(event, press.box, count) ?? press.point).index;
    } else if (released && dragged.current) {
      const dx = event.clientX - press.x;
      if (Math.abs(dx) > Math.max(24, Math.abs(event.clientY - press.y))) {
        target = wrapIndex(press.index - Math.sign(dx), count);
      }
    } else if (released && press.point && !event.target.closest('a, button')) {
      target = press.point.index;
    }
    // Snap even if the finger never left the currently selected sector.
    if (press.scrubbing) turnTo(dialAngle(target, count));
    if (target !== index && cards[target]) onSelect(cards[target].key);
  }

  function onKeyDown(event) {
    if (event.altKey || event.ctrlKey || event.metaKey || count < 2) return;
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, ArrowUp: index - 1,
      ArrowDown: index + 1, Home: 0, End: count - 1 }[event.key];
    if (typeof next !== 'number') return;
    event.preventDefault();
    const target = wrapIndex(next, count);
    onSelect(cards[target].key);
    event.currentTarget.querySelectorAll('button')[target].focus({ preventScroll: true });
  }

  const heading = <bdi key={current.key}>{label}</bdi>;
  return <nav className="sx-more-sheet sx-more-dial" data-groups={count}
    data-large-type={preferences.fontSizePercent >= 120 || undefined}
    aria-label={studioText(language, 'Workspace pages')} lang={language}>
    <div className="sx-dial-face">
      <div className="sx-dial-wheel"
        onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish}
        onLostPointerCapture={finish}
        onClickCapture={event => {
          if (event.detail && dragged.current) {
            event.preventDefault();
            event.stopPropagation();
          }
        }} onDragStart={event => event.preventDefault()}>
        {scale}
        <span ref={indicator} className="sx-dial-indicator" aria-hidden="true" />
        <div role="group" aria-label={studioText(language, 'More menu')} onKeyDown={onKeyDown}>
          {cards.map((card, i) => (
            <button type="button" key={card.key} className="sx-dial-stop"
              style={{ '--stop': dialAngle(i, count) + 'deg' }} aria-label={title(card)} title={title(card)}
              aria-pressed={i === index} tabIndex={i === index ? 0 : -1} onClick={() => onSelect(card.key)}>
              <DialIcon card={card} />
            </button>
          ))}
        </div>
        <h3 className="sx-dial-hub" aria-live="polite" aria-atomic="true">
          {current.path ? renderShortcut(current, { heading: <>{heading}<ArrowUpRight aria-hidden="true" size={16} /></> }) : heading}
        </h3>
      </div>
    </div>
    <div className="sx-dial-links" key={current.key} role="group" aria-label={title(current)}>
      {current.links.map(item => renderShortcut(item, { compact: true }))}
    </div>
  </nav>;
}
