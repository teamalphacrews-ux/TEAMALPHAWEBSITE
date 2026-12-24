import { useCallback, useLayoutEffect, useRef } from 'react';

const dragThreshold = 6;
const releaseMargin = 22;

function measureDock(nav) {
  const controls = [...nav.querySelectorAll(':scope > [data-dock-control]')];
  const centers = controls.map(control => {
    const box = control.getBoundingClientRect();
    return box.left + box.width / 2;
  });
  return { controls, centers };
}

function dockPosition({ controls, centers }, x) {
  if (!centers.length) return null;
  const first = centers[0];
  const last = centers.at(-1);
  const position = Math.max(Math.min(first, last), Math.min(Math.max(first, last), x));
  const index = centers.reduce((nearest, center, i) =>
    Math.abs(position - center) < Math.abs(position - centers[nearest]) ? i : nearest, 0);
  return { control: controls[index], index, offset: position - first };
}

function requestDragFrame(gesture) {
  if (!gesture.dragging || gesture.frame !== null) return;
  gesture.frame = requestAnimationFrame(now => {
    gesture.frame = null;
    gesture.geometry ??= measureDock(gesture.nav);
    const preview = dockPosition(gesture.geometry, gesture.x);
    if (!preview) return;

    if (gesture.target !== preview.control) {
      gesture.target?.removeAttribute('data-dock-target');
      preview.control.setAttribute('data-dock-target', '');
      gesture.target = preview.control;
      gesture.lens.style.setProperty('--dock-preview-tab', String(preview.index));
    }
    if (gesture.reduced) return;

    // Keep the centre at the pointer. Only the shape has inertia, and it
    // rounds out when the pointer slows or reverses direction.
    const elapsed = Math.max(1, now - gesture.paintedAt);
    const speed = Math.abs(gesture.velocity) * Math.exp(-Math.max(0, now - gesture.sampledAt) / 38);
    const desired = Math.min(0.22, speed * 0.13);
    const blend = 1 - Math.exp(-elapsed / 24);
    gesture.stretch += (desired - gesture.stretch) * blend;
    if (desired < 0.002 && gesture.stretch < 0.002) gesture.stretch = 0;
    const wide = 1 + gesture.stretch;
    const tall = 1 - gesture.stretch * 0.4;
    const transform = `translate3d(${preview.offset.toFixed(2)}px, 0, 0) scale(${wide.toFixed(4)}, ${tall.toFixed(4)})`;
    if (transform !== gesture.transform) {
      gesture.lens.style.setProperty('--dock-drag-transform', transform);
      gesture.transform = transform;
    }
    gesture.paintedAt = now;
    if (gesture.stretch || desired >= 0.002) requestDragFrame(gesture);
  });
}

function clearDrag(gesture) {
  if (!gesture?.dragging) return;
  gesture.dragging = false;
  cancelAnimationFrame(gesture.frame);
  gesture.observer?.disconnect();
  gesture.target?.removeAttribute('data-dock-target');
  gesture.nav.removeAttribute('data-dock-dragging');
  gesture.lens.style.removeProperty('--dock-drag-transform');
  gesture.lens.style.removeProperty('--dock-preview-tab');
}

// Gesture state stays outside React's render cycle. Activate the real link
// or button on release so touch, keyboard and route callbacks share one path.
export default function usePhoneDockSwipe(enabled, activeIndex) {
  const tracking = useRef(null);
  const suppressClick = useRef(false);
  const landing = useRef(null);
  const clearLanding = useCallback(() => {
    const pending = landing.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    pending.nav.style.removeProperty('--dock-landing-tab');
    pending.nav.removeAttribute('data-dock-landing');
    pending.control.removeAttribute('data-dock-target');
    landing.current = null;
  }, []);
  useLayoutEffect(() => {
    clearLanding();
    return clearLanding;
  }, [activeIndex, clearLanding]);
  useLayoutEffect(() => () => clearDrag(tracking.current), []);

  if (!enabled) return {};

  const endGesture = (event, commit) => {
    const gesture = tracking.current;
    if (!gesture || event.pointerId !== gesture.id) return;

    const nav = event.currentTarget;
    tracking.current = null;
    if (!gesture.dragging) return;

    const rect = commit ? nav.getBoundingClientRect() : null;
    const withinDock = rect && event.clientX >= rect.left - releaseMargin && event.clientX <= rect.right + releaseMargin
      && event.clientY >= rect.top - releaseMargin && event.clientY <= rect.bottom + releaseMargin;
    const destination = withinDock ? dockPosition(measureDock(nav), event.clientX) : null;
    clearDrag(gesture);
    if (nav.hasPointerCapture(event.pointerId)) nav.releasePointerCapture(event.pointerId);
    if (!destination || destination.control === gesture.origin) return;

    destination.control.click();
  };

  return {
    onPointerDown(event) {
      if (!event.isPrimary || event.button !== 0) return;
      suppressClick.current = false;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;

      clearLanding();
      const nav = event.currentTarget;
      const origin = event.target.closest('[data-dock-control]');
      if (!origin || origin.parentElement !== nav) return;
      tracking.current = {
        id: event.pointerId, nav, origin, startX: event.clientX, startY: event.clientY,
        x: event.clientX, lastTime: event.timeStamp, velocity: 0, dragging: false,
      };
    },
    onPointerMove(event) {
      const gesture = tracking.current;
      if (!gesture || gesture.id !== event.pointerId) return;

      const nav = event.currentTarget;
      if (!gesture.dragging) {
        const dx = Math.abs(event.clientX - gesture.startX);
        const dy = Math.abs(event.clientY - gesture.startY);
        if (Math.max(dx, dy) < dragThreshold) return;
        suppressClick.current = true;
        if (dy >= dx) {
          tracking.current = null;
          return;
        }
        gesture.lens = nav.querySelector('.studio-phone-dock-highlight');
        if (!gesture.lens) return;
        gesture.geometry = measureDock(nav);
        gesture.paintedAt = performance.now() - 16;
        gesture.stretch = 0;
        gesture.reduced = document.documentElement.dataset.studioMotion === 'reduced'
          || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        gesture.frame = null;
        gesture.dragging = true;
        nav.setPointerCapture(event.pointerId);
        nav.setAttribute('data-dock-dragging', '');
        if (typeof ResizeObserver === 'function') {
          gesture.observer = new ResizeObserver(() => {
            gesture.geometry = null;
            requestDragFrame(gesture);
          });
          gesture.observer.observe(nav);
        }
      }
      const sample = (event.clientX - gesture.x) / Math.max(8, event.timeStamp - gesture.lastTime);
      gesture.velocity = gesture.velocity * 0.35 + sample * 0.65;
      gesture.x = event.clientX;
      gesture.lastTime = event.timeStamp;
      gesture.sampledAt = performance.now();
      requestDragFrame(gesture);
    },
    onPointerUp(event) { endGesture(event, true); },
    onPointerCancel(event) { endGesture(event, false); },
    onLostPointerCapture(event) {
      if (event.target === event.currentTarget) endGesture(event, false);
    },
    onPointerLeave(event) {
      if (event.pointerType === 'mouse' && !tracking.current?.dragging) tracking.current = null;
    },
    onClickCapture(event) {
      if (suppressClick.current && event.detail !== 0) {
        event.preventDefault();
        event.stopPropagation();
        suppressClick.current = false;
        return;
      }
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const nav = event.currentTarget;
      const control = event.target.closest('[data-dock-control]');
      if (!control || control.parentElement !== nav) return;
      const index = [...nav.querySelectorAll(':scope > [data-dock-control]')].indexOf(control);
      if (index < 0 || index === activeIndex) return;

      // Start the snap immediately on tap, keyboard activation or drop.
      // Keep the preview in place if a destination still needs to load.
      clearLanding();
      nav.style.setProperty('--dock-landing-tab', String(index));
      nav.setAttribute('data-dock-landing', '');
      control.setAttribute('data-dock-target', '');
      landing.current = { nav, control, timer: setTimeout(clearLanding, 700) };
    },
    onDragStart(event) { event.preventDefault(); },
  };
}
