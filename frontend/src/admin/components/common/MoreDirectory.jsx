import { useLayoutEffect, useRef, useState } from 'react';
import { studioText } from '../../../utils/studioTranslations';
import { directoryMotion } from './directoryMotion';
import { workspaceMotionAllowed } from './workspaceMotion';
import { wrapIndex } from './moreMenuModel';
import useDirectorySwipe from './useDirectorySwipe';
import './moreDirectory.css';
import './moreDirectoryGlass.css';

const shortTitles = { studio: 'Studios', billing: 'Billing', communication: 'Messages' };

function SectionRail({ labels, index, motion, select, language }) {
  const rail = useRef(null);
  const drag = useRef(null);
  const ignoreTap = useRef(false);
  const count = labels.length;

  // The dock can have fewer tabs when a team member has limited permissions.
  useLayoutEffect(() => {
    const node = rail.current;
    const menu = node.closest('.sx-more-directory');
    const close = node.closest('[role=dialog]').querySelector('.studio-phone-dock > button');
    if (!close) return;
    function align() {
      if (!close.offsetWidth) return;
      const dock = close.parentElement;
      const left = dock.offsetParent.getBoundingClientRect().left + dock.offsetLeft + close.offsetLeft;
      const x = left + close.offsetWidth / 2 - menu.getBoundingClientRect().left;
      const width = close.offsetHeight, length = dock.offsetWidth;
      menu.style.setProperty('--rail-x', x + 'px');
      menu.style.setProperty('--rail-width', width + 'px');
      menu.style.setProperty('--rail-length', length + 'px');
    }
    // The initial observation runs before paint, after layout. A separate
    // synchronous alignment here would force a second layout on every open.
    const resize = new ResizeObserver(align);
    for (const item of [menu, close, close.parentElement]) resize.observe(item);
    return () => resize.disconnect();
  }, []);

  function start(event) {
    if (!event.isPrimary || event.button !== 0 || drag.current) return;
    ignoreTap.current = false;
    const button = event.target.closest('button');
    if (count < 2 || !button) return;
    const handle = rail.current.querySelector('.sx-dir-thumb').getBoundingClientRect();
    const box = button.parentElement.getBoundingClientRect();
    const offset = button.hasAttribute('data-current') ? event.clientY - handle.top - handle.height / 2 : 0;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, offset,
      top: box.top, pitch: box.height / count, target: index };
    button.setPointerCapture(event.pointerId);
  }

  function follow(event) {
    const press = drag.current;
    if (press?.id !== event.pointerId || !press.pitch) return;
    if (!ignoreTap.current && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 6) return;
    ignoreTap.current = true;
    const value = (event.clientY - press.top - press.offset) / press.pitch - .5;
    press.target = Math.max(0, Math.min(count - 1, value));
    rail.current.dataset.scrubbing = '';
    motion.current.drag(press.target, 'rail');
  }

  function finish(event) {
    const press = drag.current;
    if (press?.id !== event.pointerId) return;
    const released = event.type === 'pointerup';
    if (released) follow(event);
    else ignoreTap.current = true;
    drag.current = null;
    delete rail.current.dataset.scrubbing;
    if (ignoreTap.current) select(released ? Math.round(press.target) : index);
  }

  const initials = labels.map(label => Array.from(label)[0]?.toLocaleUpperCase(language));
  return <div ref={rail} className="sx-dir-rail" style={{ '--stops': count }}
    onPointerDown={start} onPointerMove={follow} onPointerUp={finish} onPointerCancel={finish}
    onLostPointerCapture={finish}>
    <div className="sx-dir-stops">
      {labels.map((label, i) => <button key={i} type="button"
        data-current={i === index || undefined}
        aria-label={label} aria-pressed={i === index}
        onClick={event => {
          if (event.detail && ignoreTap.current) return;
          select(i);
        }}>{initials[i]}</button>)}
      <div className="sx-dir-thumb" aria-hidden="true">
        {initials.map((initial, i) => <span key={i}>{initial}</span>)}
      </div>
    </div>
  </div>;
}

export default function MoreDirectory({ cards: ordered, active, onSelect, preferences, renderShortcut, utilities }) {
  const { language } = preferences;
  // Start the default circular sequence at Studios, retaining custom orders.
  const start = preferences.sidebarSort === 'default' ? ordered.findIndex(card => card.id === 'studio') : 0;
  const cards = start > 0 ? ordered.slice(start).concat(ordered.slice(0, start)) : ordered;
  const count = cards.length;
  const t = text => studioText(language, text);
  const name = card => card.label ?? t(card.name);
  const title = card => (language === 'en' && shortTitles[card.id]) || name(card);
  const index = cards.indexOf(active);
  const root = useRef(null);
  const motion = useRef(null);
  const [scrolls, setScrolls] = useState(false);
  const order = cards.map(card => card.key).join('|');

  useLayoutEffect(() => {
    const nav = root.current;
    if (!nav) return;
    const current = [...nav.querySelectorAll('.sx-dir-page')].findIndex(page => page.hasAttribute('data-center'));
    const animator = directoryMotion(nav, current, workspaceMotionAllowed());
    motion.current = animator;
    return () => {
      animator.stop();
      motion.current = null;
    };
  }, [order, preferences.reduceMotion]);

  function select(target, axis, velocity) {
    const card = cards[wrapIndex(target, count)];
    if (!card) return;
    motion.current?.settle(target, axis, velocity);
    onSelect(card.key);
  }

  const swipe = useDirectorySwipe(index, count, (step, axis, velocity) => select(index + step, axis, velocity), {
    allowVertical: !scrolls, onPull: (pull, axis) => motion.current.swipe(index, pull, axis),
  });

  useLayoutEffect(() => {
    const nav = root.current;
    if (!nav) return;
    const page = nav.querySelector('[data-center]');
    if (!page) return;
    // Read after layout, once the new page has a size. Even setting zero
    // on a fresh scroll container can force synchronous layout in WebKit.
    let entered = false;
    const check = () => {
      if (!page.clientHeight) return; // hidden while searching
      if (!entered && page.scrollTop) page.scrollTop = 0;
      entered = true;
      setScrolls(page.scrollHeight > page.clientHeight + 1);
    };
    const observer = new ResizeObserver(check);
    observer.observe(page);
    observer.observe(page.firstElementChild);
    return () => observer.disconnect();
  }, [index, count]);

  function navigate(event) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const forward = event.currentTarget.matches(':dir(rtl)') ? -1 : 1;
    const step = { ArrowRight: forward, ArrowLeft: -forward, ArrowUp: -1, ArrowDown: 1,
      Home: -index, End: count - 1 - index }[event.key];
    if (typeof step !== 'number') return;
    event.preventDefault();
    const next = wrapIndex(index + step, count);
    root.current.querySelectorAll('.sx-dir-rail button')[next]?.focus({ preventScroll: true });
    select(next);
  }

  if (!active) return null;
  return <nav ref={root} className="sx-more-sheet sx-more-directory" lang={language}
    aria-label={t('Workspace pages')} onKeyDown={navigate}
    data-large-type={preferences.fontSizePercent >= 120 || undefined}>
    <div className="sx-dir-pages" data-scrollable={scrolls || undefined} {...swipe}>
      {cards.map(card => {
        const center = card === active;
        const heading = <bdi>{title(card)}</bdi>;
        return <section key={card.key} className="sx-dir-page" data-center={center || undefined}
          inert={!center} aria-hidden={!center || undefined}>
          <div className="sx-dir-copy">
            <h3 data-long={title(card).length > 9 || undefined}>
              {card.path ? renderShortcut(card, { heading }) : heading}
            </h3>
            <div className="sx-dir-links">
              {card.links.map(link => renderShortcut(link, { textOnly: true }))}
            </div>
          </div>
        </section>;
      })}
    </div>
    {utilities}
    <SectionRail index={index} motion={motion} labels={cards.map(title)} language={language} select={select} />
  </nav>;
}
