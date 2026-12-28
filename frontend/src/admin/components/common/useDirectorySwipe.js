import { useLayoutEffect, useRef } from 'react';
import { pagePull, swipeStep } from './moreMenuModel.js';

const dragThreshold = 7;

function clearPull(gesture) {
  if (!gesture?.tracking) return;
  delete gesture.row.dataset.dragging;
  if (gesture.row.hasPointerCapture(gesture.id)) gesture.row.releasePointerCapture(gesture.id);
}

// Weight recent motion by time rather than the number of pointer events, so
// 60 Hz and 120 Hz screens respond similarly. A hold decays the velocity.
function sampleMotion(gesture, event) {
  const dt = Math.max(1, event.timeStamp - gesture.lastTime);
  const point = gesture.vertical ? event.clientY : event.clientX;
  const speed = (point - gesture.lastPoint) * gesture.sign / dt;
  const weight = 1 - Math.exp(-dt / 32);
  gesture.velocity += weight * (speed - gesture.velocity);
  gesture.lastTime = event.timeStamp;
  gesture.lastPoint = point;
}

// Short directories can page in either direction.
// Leave native scrolling to longer lists, and suppress link taps after a drag.
export default function useDirectorySwipe(index, count, move, { allowVertical, onPull }) {
  const drag = useRef(null);
  const ignoreClick = useRef(false);
  useLayoutEffect(() => () => {
    clearPull(drag.current);
    drag.current = null;
  }, [index, count]);

  function start(event) {
    if (!event.isPrimary || event.button !== 0) return;
    clearPull(drag.current);
    drag.current = null;
    ignoreClick.current = false;
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const row = event.currentTarget;
    const width = row.querySelector('[data-center]')?.offsetWidth;
    if (!width) return;
    drag.current = {
      row, width, id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp,
      lastPoint: event.clientX, lastTime: event.timeStamp, velocity: 0,
      sign: getComputedStyle(row).direction === 'rtl' ? 1 : -1,
    };
  }

  function follow(event) {
    const gesture = drag.current;
    if (gesture?.id !== event.pointerId) return;
    if (event.pointerType === 'mouse' && !(event.buttons & 1)) return finish(event);
    const row = event.currentTarget;
    const dx = event.clientX - gesture.x;
    if (!gesture.tracking) {
      const dy = event.clientY - gesture.y;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < dragThreshold) return;
      ignoreClick.current = true;
      gesture.vertical = Math.abs(dx) <= Math.abs(dy);
      if (count < 2 || (gesture.vertical && !allowVertical)) {
        drag.current = null;
        return;
      }
      if (gesture.vertical) {
        gesture.sign = -1;
        gesture.lastPoint = gesture.y;
      }
      gesture.span = gesture.vertical ? row.clientHeight : gesture.width;
      row.setPointerCapture(event.pointerId);
      gesture.tracking = true;
      row.dataset.dragging = '';
    }
    sampleMotion(gesture, event);
    const distance = gesture.vertical ? event.clientY - gesture.y : dx;
    const pull = pagePull(distance * gesture.sign, gesture.span, index, count);
    if (gesture.pull === pull) return;
    onPull(pull, gesture.vertical ? 'y' : 'x');
    gesture.pull = pull;
  }

  function finish(event) {
    if (event.type === 'lostpointercapture' && event.target !== event.currentTarget) return;
    const gesture = drag.current;
    if (gesture?.id !== event.pointerId) return;
    drag.current = null;
    clearPull(gesture);
    if (event.type !== 'pointerup') {
      ignoreClick.current = true;
      if (gesture.tracking) move(0, gesture.vertical ? 'y' : 'x', 0);
      return;
    }
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    if (!gesture.tracking) {
      // Some browsers coalesce all move events during a very fast flick.
      if (Math.max(Math.abs(dx), Math.abs(dy)) < dragThreshold) return;
      ignoreClick.current = true;
      if (count < 2) return;
      if (Math.abs(dx) <= Math.abs(dy)) {
        if (!allowVertical) return;
        gesture.vertical = true;
        gesture.sign = -1;
        gesture.lastPoint = gesture.y;
      }
      gesture.span = gesture.vertical ? gesture.row.clientHeight : gesture.width;
    }
    const distance = (gesture.vertical ? dy : dx) * gesture.sign;
    sampleMotion(gesture, event);
    const step = swipeStep(distance, gesture.span, event.timeStamp - gesture.time, gesture.velocity);
    const delta = count > 2 || (index + step >= 0 && index + step < count) ? step : 0;
    const axis = gesture.vertical ? 'y' : 'x';
    const pull = pagePull(distance, gesture.span, index, count);
    if (gesture.tracking && gesture.pull !== pull) onPull(pull, axis);
    move(delta, axis, gesture.velocity * 1000 / gesture.span);
  }

  return {
    onPointerDown: start, onPointerMove: follow, onPointerUp: finish,
    onPointerCancel: finish, onLostPointerCapture: finish,
    onPointerLeave(event) {
      if (event.pointerType === 'mouse' && !event.currentTarget.hasPointerCapture(event.pointerId)) finish(event);
    },
    onDragStart: event => event.preventDefault(),
    onClickCapture(event) {
      if (!ignoreClick.current || !event.detail) return;
      event.preventDefault();
      event.stopPropagation();
      ignoreClick.current = false;
    },
  };
}
