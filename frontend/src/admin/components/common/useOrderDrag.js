import { useLayoutEffect, useRef } from 'react';

// Keep the DOM order stable under the pointer. Displace the neighbouring rows
// while dragging, then write exactly one change to the draft on release.
export function useOrderDrag() {
  const drag = useRef(null);
  const suppressClick = useRef(false);
  useLayoutEffect(() => () => drag.current?.cancel(), []);

  function start(event, index, onDrop) {
    if (!event.isPrimary || event.button !== 0 || drag.current) return;
    const handle = event.currentTarget;
    const row = handle.closest('li');
    const list = row.parentElement;
    const scroller = list.closest('.ops-modal-body');
    const rows = Array.from(list.children);
    const boxes = rows.map(node => node.getBoundingClientRect());
    const box = boxes[index];
    const startScroll = scroller.scrollTop;
    const startY = event.clientY;
    const id = event.pointerId;
    let y = startY;
    let frame;
    let active = false;
    let target = index;

    function paint(scroll) {
      frame = null;
      const bounds = scroller.getBoundingClientRect();
      const edge = 36;
      const distance = Math.min(0, y - bounds.top - edge) + Math.max(0, y - bounds.bottom + edge);
      const before = scroller.scrollTop;
      if (scroll && distance) scroller.scrollTop += Math.sign(distance) * Math.min(11, Math.ceil(Math.abs(distance) / 3));
      const delta = Math.max(boxes[0].top - box.top, Math.min(
        boxes.at(-1).bottom - box.bottom, y - startY + scroller.scrollTop - startScroll,
      ));
      row.style.transform = 'translateY(' + delta + 'px)';
      let next = index;
      while (next > 0 && box.top + delta < boxes[next - 1].top + boxes[next - 1].height / 2) next--;
      while (next < rows.length - 1 && box.bottom + delta > boxes[next + 1].top + boxes[next + 1].height / 2) next++;
      if (next !== target) {
        target = next;
        rows.forEach((node, i) => {
          if (i === index) return;
          const offset = i >= target && i < index ? box.height : i <= target && i > index ? -box.height : 0;
          node.style.transform = offset ? 'translateY(' + offset + 'px)' : '';
        });
      }
      if (scroll && before !== scroller.scrollTop) frame = requestAnimationFrame(() => paint(true));
    }

    function move(e) {
      if (e.pointerId !== id) return;
      y = e.clientY;
      if (!active && Math.abs(y - startY) < 5) return;
      if (!active) {
        active = true;
        list.classList.add('is-sorting');
        row.classList.add('is-lifted');
      }
      if (!frame) frame = requestAnimationFrame(() => paint(true));
    }

    function finish(e) {
      if (e && e.pointerId !== id) return;
      const dropped = e?.type === 'pointerup';
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', finish);
      handle.removeEventListener('pointercancel', finish);
      handle.removeEventListener('lostpointercapture', finish);
      if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
      drag.current = null;
      if (!active) return;
      cancelAnimationFrame(frame);
      if (dropped) {
        y = e.clientY;
        paint(false);
      }
      list.classList.remove('is-sorting');
      row.classList.remove('is-lifted');
      rows.forEach(node => { node.style.transform = ''; });
      suppressClick.current = true;
      if (dropped && target !== index) onDrop(target, handle.closest('button'));
    }

    handle.setPointerCapture(id);
    drag.current = { cancel: finish };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', finish);
    handle.addEventListener('lostpointercapture', finish);
  }

  return {
    start,
    resetClick: () => { suppressClick.current = false; },
    allowClick: event => !event.detail || !suppressClick.current,
    cancel: () => drag.current?.cancel(),
  };
}
