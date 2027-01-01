import { wrapIndex } from './moreMenuModel.js';

// Position is measured in sections. Use seconds, not frames, for the release
// so a 60 Hz phone and a 120 Hz phone follow the same curve.
export function settledPosition(from, to, velocity, seconds) {
  const distance = to - from;
  if (!distance) return to;
  const rate = 26;
  const speed = Math.max(0, Math.min(rate, velocity / distance));
  return to - distance * (1 + (rate - speed) * seconds) * Math.exp(-rate * seconds);
}

export function sectionOffset(index, position, count) {
  const delta = index - position;
  if (count < 3) return delta;
  return delta - count * Math.round(delta / count);
}

// One continuous position drives both the page and the index. At the wrap
// boundary fade between the two ends instead of crossing unrelated letters.
export function railPoint(position, count) {
  const last = count - 1;
  if (count < 3) return { at: Math.max(0, Math.min(last, position)), opacity: 1 };
  const at = wrapIndex(position, count);
  if (at <= last) return { at, opacity: 1 };
  const progress = at - last;
  return { at: progress < .5 ? last : 0, opacity: Math.abs(1 - 2 * progress) };
}

export function directoryMotion(nav, initial, enabled) {
  const pages = Array.from(nav.querySelectorAll('.sx-dir-page'));
  const thumb = nav.querySelector('.sx-dir-thumb');
  const letters = Array.from(thumb.children);
  const count = pages.length;
  // The initial rail position is vertical. Avoid a synchronous style flush
  // during mount and resolve direction only if a horizontal swipe starts.
  let rtl;
  let position = initial;
  let visible = initial;
  let frame;
  let pending;
  let origin = null;

  // Reveal a page when it enters a swipe, and release it once fully out.
  // No geometry reads or React updates inside the animation loop.
  function paint(value, axis, jump) {
    position = value;
    const { at, opacity } = railPoint(value, count);
    thumb.style.transform = 'translate3d(0,' + at * 100 + '%,0)';
    thumb.style.opacity = opacity;
    for (let i = 0; i < count; i++) {
      let distance = sectionOffset(i, value, count);
      // A tap on a distant initial slides directly to that section. Only
      // deliberate scrubbing should reveal the intervening pages.
      if (jump) {
        const progress = (value - jump.start) / Math.abs(jump.end - jump.start);
        if (i === jump.end) distance = Math.sign(jump.end - jump.start) - progress;
        else distance = i === jump.source ? -progress : 1;
      }
      const amount = Math.abs(distance);
      const page = pages[i];
      const letter = letters[i];
      if (amount >= 1) {
        if (page.style.contentVisibility) page.style.contentVisibility = '';
        if (letter.style.opacity !== '0') letter.style.opacity = '0';
        if (page.style.opacity !== '0') {
          page.style.opacity = '0';
          page.style.transform = '';
        }
        continue;
      }
      if (!page.style.contentVisibility) page.style.contentVisibility = 'visible';
      letter.style.opacity = Math.max(0, 1 - (amount * 1.45) ** 2);
      letter.style.transform = 'translateY(' + distance * 94 + '%)';
      const nearest = amount < .5 || distance === .5;
      if (nearest) visible = i;
      if (axis === 'rail') {
        // Only one set of links is drawn at a time, even when the user
        // holds the thumb between two initials.
        const fade = Math.min(1, amount * 2);
        const floor = origin === null ? 0 : .28;
        page.style.transform = 'translate3d(0,' + distance * 32 + 'px,0)';
        page.style.opacity = nearest ? 1 - (1 - floor) * fade ** 3 : 0;
      } else {
        page.style.transform = axis === 'y'
          ? 'translate3d(0,' + distance * 100 + '%,0)'
          : 'translate3d(' + distance * (rtl ? -100 : 100) + '%,0,0)';
        page.style.opacity = 1 - amount * amount;
      }
    }
  }

  function stop() {
    cancelAnimationFrame(frame);
    frame = pending = null;
  }

  function drag(value, axis) {
    if (axis === 'x') rtl ??= getComputedStyle(nav).direction === 'rtl';
    if (origin === null) {
      stop();
      origin = position;
    }
    pending = enabled ? value : Math.round(value);
    if (frame == null) frame = requestAnimationFrame(() => {
      frame = null;
      paint(pending, axis);
      pending = null;
    });
  }

  function settle(target, axis = 'rail', velocity = 0) {
    if (axis === 'x') rtl ??= getComputedStyle(nav).direction === 'rtl';
    const raw = pending ?? position;
    const from = axis === 'rail' ? railPoint(raw, count).at : target - sectionOffset(target, raw, count);
    stop();
    origin = null;
    if (!enabled || Math.abs(target - from) < .001) {
      paint(target, axis);
      return;
    }
    const jump = axis === 'rail' && Math.abs(target - from) > 1
      ? { start: from, end: target, source: visible } : null;
    const start = performance.now();
    function tick(time) {
      const value = settledPosition(from, target, velocity, Math.max(0, time - start) / 1000);
      if (Math.abs(target - value) < .001) {
        paint(target, axis);
        frame = null;
      } else {
        paint(value, axis, jump);
        frame = requestAnimationFrame(tick);
      }
    }
    frame = requestAnimationFrame(tick);
  }

  paint(initial, 'rail');
  return {
    drag, settle, stop,
    swipe(index, pull, axis) {
      // If the previous snap is still moving, pick it up from its visible point.
      const offset = sectionOffset(index, origin ?? position, count);
      const carry = Math.abs(offset) < 1 ? offset * (1 - Math.abs(pull)) : 0;
      drag(index - carry + pull, axis);
    },
  };
}
