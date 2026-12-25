import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countdown, duration, endSession, focusStats, isFocusActive,
  mountFocusSession, startSession, validMinutes,
} from '../src/admin/focus/focusSession.js';

const minute = 60_000;
const hour = 60 * minute;
const start = new Date(2026, 11, 23, 10, 0).getTime();
const run = (id = 'first', minutes = 1) => ({ id, start: Date.now(), end: Date.now() + minutes * minute });
const scope = 'studio/user';
const key = 'sx-focus-v1:' + scope;

function browser(t) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: start });
  const data = new Map();
  const storage = {
    getItem: k => data.get(k) ?? null,
    setItem: t.mock.fn((k, value) => data.set(k, value)),
  };
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { hidden: false, visibilityState: 'visible', hasFocus: () => !doc.hidden });
  const finished = [];
  let cleanup;
  const mount = (name = scope) => {
    cleanup?.();
    cleanup = mountFocusSession(name, session => finished.push(session.id));
  };
  const globals = { window: win, document: doc, localStorage: storage };
  const descriptors = Object.getOwnPropertyDescriptors(globalThis);
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
  t.after(() => {
    cleanup?.();
    for (const name of Object.keys(globals)) {
      if (descriptors[name]) Object.defineProperty(globalThis, name, descriptors[name]);
      else delete globalThis[name];
    }
  });
  const warns = () => {
    const event = new Event('beforeunload', { cancelable: true });
    Object.defineProperty(event, 'returnValue', { writable: true });
    win.dispatchEvent(event);
    return event.defaultPrevented && Boolean(event.returnValue);
  };
  return {
    data, storage, mount, finished, warns,
    unmount() { cleanup(); cleanup = null; },
    tick: ms => t.mock.timers.tick(ms),
    saved: () => JSON.parse(data.get(key)),
    visibility(hidden) {
      doc.hidden = hidden;
      doc.visibilityState = hidden ? 'hidden' : 'visible';
      doc.dispatchEvent(new Event('visibilitychange'));
    },
    notify: changedKey => win.dispatchEvent(Object.assign(new Event('storage'), { key: changedKey })),
  };
}

test('duration accepts only whole minutes from 1 to 240 and positive fractions count up to a second', () => {
  for (const value of [1, 25, 240]) assert.equal(validMinutes(value), true);
  for (const value of [0, -1, 1.5, 241, NaN, Infinity, '25', null]) assert.equal(validMinutes(value), false);
  assert.equal(countdown(240 * minute), '240:00');
  assert.equal(countdown(60_001), '01:01');
  assert.equal(countdown(1), '00:01');
  assert.equal(countdown(0), '00:00');
  assert.equal(countdown(-100), '00:00');
  assert.equal(duration(0), '0m');
  assert.equal(duration(20_000), '<1m');
  assert.equal(duration(65 * minute), '1h 5m');
});

test('stats clip today at local midnight, quality to the last hour, and trends to 12 hourly buckets', () => {
  const midnight = new Date(2026, 11, 23).getTime();
  const at = mins => midnight + mins * minute;
  const stats = focusStats([
    { start: at(-680), end: at(-650), spans: [[at(-680), at(-650)]] },
    { start: at(-45), end: at(60), spans: [[at(-40), at(-10)], [at(5), at(60)]] },
  ], at(20));
  assert.equal(stats.deep, 15 * minute);
  assert.equal(stats.quality, 75);
  assert.equal(stats.longest, 30 * minute);
  assert.equal(stats.bars.length, 12);
  assert.equal(stats.bars[0].start, at(-660));
  assert.equal(stats.bars[0].time, 10 * minute);
  assert.equal(stats.bars.at(-1).time, 15 * minute);
  assert.deepEqual(stats.peak, { start: at(-60), time: 30 * minute });
  assert.equal(focusStats([], at(20)).quality, null);
  assert.equal(focusStats([], at(20)).peak, null);
});

test('only an active timer warns on leave and only its own ID can end it early', t => {
  const b = browser(t);
  assert.equal(startSession(run(), 1), false);
  b.mount();
  assert.equal(b.warns(), false);
  assert.equal(startSession(run(), 0), false);
  assert.equal(startSession(run('expired', 0), 1), false);
  assert.equal(startSession(run(), 1), true);
  assert.equal(startSession(run('overlapping'), 1), false);
  assert.equal(b.warns(), true);
  endSession('other');
  assert.equal(isFocusActive(), true);
  b.tick(5500);
  endSession('first');
  assert.equal(isFocusActive(), false);
  assert.equal(b.warns(), false);
  assert.equal(b.saved().sessions[0].end, start + 5500);
  b.tick(minute);
  assert.deepEqual(b.finished, []);
});

test('remount restores the original deadline for the same workspace and uses an independent state for another user', t => {
  const b = browser(t);
  b.mount();
  startSession(run(), 1);
  b.tick(12_000);
  b.unmount();
  assert.equal(b.warns(), false);
  assert.equal(isFocusActive(), false);
  b.mount('studio/another-user');
  assert.equal(isFocusActive(), false);
  b.tick(20_000);
  b.mount();
  assert.equal(b.warns(), true);
  assert.equal(b.saved().minutes, 1);
  b.tick(27_999);
  assert.equal(isFocusActive(), true);
  b.tick(1);
  assert.equal(isFocusActive(), false);
  assert.equal(b.warns(), false);
  b.tick(minute);
  assert.deepEqual(b.finished, ['first']);
  assert.deepEqual(b.saved().sessions[0].spans, [[start, start + 12_000], [start + 32_000, start + minute]]);
});

test('hiding the tab keeps the timer running but does not credit away time', t => {
  const b = browser(t);
  b.mount();
  startSession(run(), 1);
  b.tick(9000);
  b.visibility(true);
  b.tick(30_000);
  b.visibility(false);
  b.tick(21_000);
  assert.deepEqual(b.finished, ['first']);
  assert.deepEqual(b.saved().sessions[0].spans, [[start, start + 9000], [start + 39_000, start + minute]]);
  assert.equal(focusStats(b.saved().sessions, Date.now()).quality, 50);
});

test('a background expiry is silent and does not replay a notification on return', t => {
  const b = browser(t);
  b.mount();
  startSession(run(), 1);
  b.visibility(true);
  b.tick(minute);
  b.visibility(false);
  assert.equal(b.warns(), false);
  assert.equal(isFocusActive(), false);
  assert.deepEqual(b.finished, []);
});

test('storage events synchronize start, end and clearing across tabs without writing back or accepting stale actions', t => {
  const b = browser(t);
  b.mount();
  const remote = { ...run('remote'), spans: [] };
  b.data.set(key, JSON.stringify({ minutes: 1, sessions: [remote] }));
  b.notify('another-workspace');
  assert.equal(isFocusActive(), false);
  assert.equal(startSession(run(), 1), false);
  b.notify(key);
  assert.equal(b.warns(), true);
  b.tick(2000);
  remote.end = Date.now();
  b.data.set(key, JSON.stringify({ minutes: 1, sessions: [remote] }));
  b.notify(key);
  assert.equal(b.warns(), false);
  const next = { ...run('second'), spans: [] };
  b.data.set(key, JSON.stringify({ minutes: 1, sessions: [remote, next] }));
  b.notify(key);
  endSession('remote');
  assert.equal(isFocusActive(), true);
  b.data.clear();
  b.notify(null);
  assert.equal(isFocusActive(), false);
  assert.equal(b.storage.setItem.mock.callCount(), 0);
  assert.deepEqual(b.finished, []);
});

test('blocked local storage still permits a temporary session and expiry', t => {
  const b = browser(t);
  b.storage.getItem = b.storage.setItem = () => { throw new Error('Storage blocked'); };
  b.mount();
  assert.equal(startSession(run(), 1), true);
  assert.equal(b.warns(), true);
  b.tick(minute);
  assert.equal(b.warns(), false);
  assert.deepEqual(b.finished, ['first']);
});
