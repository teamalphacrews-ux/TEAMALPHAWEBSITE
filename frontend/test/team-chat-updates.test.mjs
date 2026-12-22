import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { watchChatUpdates } from '../src/admin/components/teamChat/chatUpdates.js';

function setup(t, hidden = false) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = Object.assign(new EventTarget(), { hidden });
  const browser = Object.assign(new EventTarget(), { navigator: { onLine: true } });
  globalThis.document = page;
  globalThis.window = browser;
  const waits = [];
  const refresh = t.mock.fn();
  const stop = watchChatUpdates((method, path, options) => {
    const pending = Promise.withResolvers();
    waits.push({ method, path, options, ...pending });
    return pending.promise;
  }, refresh);
  t.after(() => {
    stop();
    delete globalThis.document;
    delete globalThis.window;
  });
  return {
    waits, refresh, stop,
    hide(value) {
      page.hidden = value;
      page.dispatchEvent(new Event('visibilitychange'));
    },
    connect(value) {
      browser.navigator.onLine = value;
      browser.dispatchEvent(new Event(value ? 'online' : 'offline'));
    },
  };
}

test('one content-free wait at a time, refreshing on wake and never on an idle timeout', async t => {
  const { waits, refresh } = setup(t);
  assert.equal(waits.length, 1);
  assert.equal(waits[0].method, 'get');
  assert.equal(waits[0].path, '/updates');
  assert.deepEqual(Object.keys(waits[0].options), ['signal']);
  waits[0].resolve({ wake: true });
  await nextTurn();
  t.mock.timers.tick(199);
  assert.equal(waits.length, 1);
  assert.equal(refresh.mock.callCount(), 0);
  t.mock.timers.tick(1);
  assert.equal(waits.length, 2);
  assert.equal(refresh.mock.callCount(), 1);
  waits[1].resolve({ wake: false });
  await nextTurn();
  t.mock.timers.tick(2000);
  assert.equal(waits.length, 3);
  assert.equal(refresh.mock.callCount(), 1);
});

test('hidden, offline and unmounted pages release waits and ignore late results', async t => {
  const { waits, refresh, hide, connect, stop } = setup(t, true);
  assert.equal(waits.length, 0);
  hide(false);
  hide(true);
  assert.equal(waits[0].options.signal.aborted, true);
  hide(false);
  waits[0].resolve({ wake: true });
  await nextTurn();
  t.mock.timers.tick(1000);
  assert.equal(waits.length, 2);
  connect(false);
  assert.equal(waits[1].options.signal.aborted, true);
  connect(true);
  waits[2].resolve({ wake: true });
  await nextTurn();
  stop();
  hide(true);
  hide(false);
  connect(true);
  t.mock.timers.tick(30000);
  assert.equal(waits.length, 3);
  assert.equal(refresh.mock.callCount(), 0);
});

test('transient failures back off and an older server disables only the optional listener', async t => {
  const { waits, refresh, hide } = setup(t);
  waits[0].reject({ response: { status: 429 } });
  await nextTurn();
  t.mock.timers.tick(19000);
  assert.equal(waits.length, 1);
  t.mock.timers.tick(1000);
  waits[1].reject({ response: { status: 404 } });
  await nextTurn();
  hide(true);
  hide(false);
  t.mock.timers.tick(60000);
  assert.equal(waits.length, 2);
  assert.equal(refresh.mock.callCount(), 0);
});
