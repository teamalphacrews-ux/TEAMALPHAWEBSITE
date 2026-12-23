import { useLayoutEffect, useRef } from 'react';

// Use page scroll for the tour so a swipe can continue into the next section.
export default function usePhoneTourScroll(enabled, count, select) {
  const runway = useRef(null);
  const pin = useRef(null);
  const jump = useRef(null);

  useLayoutEffect(() => {
    if (!enabled) return;
    const track = runway.current;
    const panel = pin.current;
    const header = track.closest('.sos-product, .xh')?.querySelector('.sos-header, .xh-bar, .fx-head');
    let inset = 0;
    let selected = 0;
    let timer = 0;
    let touching = false;
    let moved = false;
    const hasScrollEnd = 'onscrollend' in document;

    function position() {
      const rect = track.getBoundingClientRect();
      const travel = Math.max(1, rect.height - panel.offsetHeight);
      return { start: rect.top + window.scrollY - inset, step: travel / (count - 1) };
    }
    function settle() {
      if (touching) return;
      moved = false;
      const { start, step } = position();
      if (window.scrollY + window.innerHeight < start || window.scrollY > start + step * (count - 1) + panel.offsetHeight) return;
      const progress = (window.scrollY - start) / step;
      // Keep a small dead band at the boundary so rubber-banding won't change the chapter.
      if (Math.abs(progress - selected) < .58) return;
      const next = Math.max(0, Math.min(count - 1, Math.round(progress)));
      if (next !== selected) {
        selected = next;
        select(next);
      }
    }
    function afterScroll() {
      window.clearTimeout(timer);
      if (moved && !touching) timer = window.setTimeout(settle, 160);
    }
    function scroll() {
      moved = true;
      window.clearTimeout(timer);
      if (!hasScrollEnd) afterScroll();
    }
    function contact(event) {
      touching = event.touches.length > 0;
      if (touching || !hasScrollEnd) afterScroll();
    }
    function measure() {
      inset = Math.ceil(header?.getBoundingClientRect().height || 0) + 4;
      track.style.setProperty('--tour-pin-top', inset + 'px');
    }
    jump.current = index => {
      const { start, step } = position();
      window.clearTimeout(timer);
      selected = index;
      window.scrollTo({ top: start + step * index, behavior: 'instant' });
      select(index);
    };

    const observer = new ResizeObserver(measure);
    if (header) observer.observe(header);
    observer.observe(track);
    observer.observe(panel);
    // Commit once after the finger lifts and momentum settles. Leave page scrolling native.
    window.addEventListener('scroll', scroll, { passive: true });
    document.addEventListener('scrollend', afterScroll);
    window.addEventListener('touchstart', contact, { passive: true });
    window.addEventListener('touchend', contact, { passive: true });
    window.addEventListener('touchcancel', contact, { passive: true });
    window.addEventListener('resize', measure);
    measure();
    settle();
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', scroll);
      document.removeEventListener('scrollend', afterScroll);
      window.removeEventListener('touchstart', contact);
      window.removeEventListener('touchend', contact);
      window.removeEventListener('touchcancel', contact);
      window.removeEventListener('resize', measure);
      window.clearTimeout(timer);
      jump.current = null;
    };
  }, [enabled, count, select]);

  return { runway, pin, jump };
}
