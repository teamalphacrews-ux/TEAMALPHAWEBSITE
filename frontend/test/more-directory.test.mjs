import test from 'node:test';
import assert from 'node:assert/strict';
import { directoryMotion, railPoint, sectionOffset, settledPosition } from '../src/admin/components/common/directoryMotion.js';

test('directory release follows flick velocity without bouncing past its stop', () => {
  for (const fps of [60, 90, 120]) {
    for (const velocity of [-50, 0, 1.8, 60]) {
      for (const [from, to] of [[.26, 1], [2.3, 2], [0, 5], [0, -1]]) {
        let distance = Math.abs(from - to);
        for (let frame = 0; frame <= fps * .5; frame++) {
          const at = settledPosition(from, to, velocity, frame / fps);
          assert.ok(at >= Math.min(from, to) && at <= Math.max(from, to));
          assert.ok(Math.abs(to - at) <= distance + 1e-12);
          distance = Math.abs(to - at);
        }
        assert.ok(distance < .001);
      }
    }
  }
  assert.ok(settledPosition(.3, 1, 3, .05) > settledPosition(.3, 1, 0, .05));
});

test('the letter stays on the track and does not cross unrelated stops on wraparound', () => {
  for (const count of [3, 6, 7]) {
    assert.equal(sectionOffset(0, count - .25, count), .25);
    assert.equal(sectionOffset(count - 1, -.75, count), -.25);
    assert.equal(railPoint(-.1, count).at, 0);
    assert.equal(railPoint(-.9, count).at, count - 1);
    assert.deepEqual(railPoint(count, count), { at: 0, opacity: 1 });
    for (let v = -1; v <= count; v += .125) {
      const { at, opacity } = railPoint(v, count);
      assert.ok(at >= 0 && at <= count - 1 && opacity >= 0 && opacity <= 1);
    }
  }
  assert.equal(railPoint(.1, 1).at, 0);
  assert.equal(railPoint(-.1, 2).at, 0);
  assert.equal(sectionOffset(1, -.1, 2), 1.1);
});

function simulate(t, enabled = true, direction = 'ltr') {
  let measurements = 0;
  let nextFrame = 0;
  const frames = new Map();
  const simulation = {
    getComputedStyle: () => { measurements++; return { direction }; },
    requestAnimationFrame: fn => { frames.set(++nextFrame, fn); return nextFrame; },
    cancelAnimationFrame: id => frames.delete(id),
  };
  for (const [key, fn] of Object.entries(simulation)) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value: fn });
    t.after(() => {
      if (prior) Object.defineProperty(globalThis, key, prior);
      else delete globalThis[key];
    });
  }
  const nodes = () => Array.from({ length: 6 }, () => ({ style: {} }));
  const pages = nodes();
  const thumb = { children: nodes(), style: {} };
  const nav = { querySelector: () => thumb, querySelectorAll: () => pages };
  const motion = directoryMotion(nav, 0, enabled);
  function tick(ms = 0) {
    const scheduled = [...frames.values()];
    frames.clear();
    for (const fn of scheduled) fn(performance.now() + ms);
  }
  function visible(elements) {
    return elements.flatMap(({ style }, i) => +style.opacity > 0 ? [i] : []);
  }
  function landed(index) {
    assert.deepEqual(visible(pages), [index]);
    assert.deepEqual(visible(thumb.children), [index]);
    assert.equal(frames.size, 0);
  }
  return { motion, frames, tick, landed, thumb, pages, measurements: () => measurements, visiblePages: () => visible(pages) };
}

test('direction is measured once on horizontal interaction and a right-to-left swipe is mirrored', t => {
  const { motion, tick, measurements, pages } = simulate(t, true, 'rtl');
  assert.equal(measurements(), 0);
  motion.swipe(0, .25, 'x');
  tick();
  assert.match(pages[0].style.transform, /^translate3d\(25%,/);
  motion.settle(1, 'x');
  tick(500);
  assert.equal(measurements(), 1);
});

test('the index slides without stretching the letters and lands exactly after a reversal', t => {
  const { motion, tick, thumb, landed } = simulate(t);
  motion.settle(4);
  tick(64);
  assert.match(thumb.style.transform, /^translate3d\(0,[\d.]+%,0\)$/);
  for (const letter of thumb.children) assert.doesNotMatch(letter.style.transform ?? '', /scale/);
  motion.settle(1);
  tick(500);
  landed(1);
  assert.equal(thumb.style.transform, 'translate3d(0,100%,0)');
});

test('scrubbing coalesces events, clears old letters and jumps directly on tap', t => {
  const { motion, frames, tick, landed, visiblePages } = simulate(t);
  motion.drag(.75, 'rail');
  motion.drag(1.75, 'rail');
  assert.equal(frames.size, 1);
  tick();
  motion.drag(2.5, 'rail');
  tick();
  assert.equal(visiblePages().length, 1);
  motion.drag(3.7, 'rail');
  tick();
  assert.deepEqual(visiblePages(), [4]);
  motion.settle(4);
  tick(500);
  landed(4);
  motion.settle(0);
  tick(68);
  assert.ok(visiblePages().every(i => i === 0 || i === 4));
  tick(500);
  landed(0);
});

test('an interrupted swipe can reverse, wrap, and be cancelled on teardown', t => {
  const { motion, frames, tick, landed, visiblePages } = simulate(t);
  motion.swipe(0, .35, 'x');
  tick();
  motion.settle(1, 'x', 2);
  tick(40);
  motion.swipe(1, -.6, 'x');
  motion.settle(0, 'x', -1);
  tick(500);
  landed(0);
  motion.swipe(0, -.6, 'y');
  tick();
  motion.settle(-1, 'y', -2);
  tick(500);
  landed(5);
  motion.settle(4, 'x');
  tick(45);
  assert.deepEqual(visiblePages(), [4, 5]);
  motion.stop();
  assert.equal(frames.size, 0);
});

test('reduced motion settles without a queued animation', t => {
  const { motion, landed, thumb } = simulate(t, false);
  motion.settle(5, 'rail');
  landed(5);
  assert.equal(thumb.style.transform, 'translate3d(0,500%,0)');
  motion.settle(6, 'x');
  landed(0);
});

test('only current and moving sections override offscreen layout suppression', t => {
  const { motion, pages, tick } = simulate(t);
  const ready = () => pages.flatMap(({ style }, i) => style.contentVisibility === 'visible' ? [i] : []);
  assert.deepEqual(ready(), [0]);
  motion.swipe(0, -.4, 'x');
  tick();
  assert.deepEqual(ready(), [0, 5]);
  motion.settle(-1, 'x');
  tick(500);
  assert.deepEqual(ready(), [5]);
  motion.settle(2, 'rail');
  tick(500);
  assert.deepEqual(ready(), [2]);
});
