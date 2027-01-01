import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { watchTaskPress } from '../src/admin/utils/taskPress.js';
import { createTabReads } from '../src/admin/utils/tabReads.js';
import { transformSync } from 'esbuild';

const file = new URL('../src/admin/utils/useTaskCollection.js', import.meta.url);
const code = transformSync(readFileSync(file, 'utf8'), { format: 'cjs' }).code;

function collection(path = '/api/tasks', tabReads, directEntry, verifyBeforeEdit, press) {
  const requests = [];
  const values = [];
  let index = 0, cleanup;
  const hooks = {
    useState(initial) {
      const slot = index++;
      if (!(slot in values)) values[slot] = initial;
      return [values[slot], update => { values[slot] = typeof update === 'function' ? update(values[slot]) : update; }];
    },
    useRef(initial) { return values[index++] ||= { current: initial }; },
    useCallback(fn) { return fn; },
    useEffect(effect) { cleanup ||= effect(); },
  };
  const axios = { get(url, { signal }) {
    return new Promise((resolve, reject) => requests.push({ signal, resolve: data => resolve({ data }), reject }));
  } };
  const modules = { react: hooks, axios, '../components/operations/operationsUtils': {
    operationAPI: '', operationAuth: () => ({}), operationError: (error, fallback) => error.message || fallback,
  } };
  const module = { exports: {} };
  runInNewContext(code, { module, AbortController, require: name => modules[name] });
  const read = () => { index = 0; return module.exports.default(path, 'Unavailable', tabReads, directEntry, verifyBeforeEdit, press); };
  read();
  return { read, requests, unmount: () => cleanup() };
}

test('the newest task list request wins and includes writes that finished during its GET', async () => {
  const h = collection();
  const refresh = h.read().refresh();
  assert.equal(h.requests[0].signal.aborted, true);
  h.read().applyChange(rows => rows.filter(task => task._id !== 'deleted'));
  h.requests[1].resolve([{ _id: 'deleted' }, { _id: 'keep' }]);
  await refresh;
  h.requests[0].resolve([{ _id: 'older' }]);
  await new Promise(setImmediate);
  assert.deepEqual(Array.from(h.read().records, row => row._id), ['keep']);
  assert.equal(h.read().loading, false);
});

test('retry failure retains loaded records, and late reads cannot update an unmounted workspace', async () => {
  const h = collection();
  h.requests[0].resolve([{ _id: 'existing' }]);
  await new Promise(setImmediate);
  const retry = h.read().refresh();
  h.requests[1].reject(new Error('Temporarily unavailable'));
  await retry;
  assert.equal(h.read().records[0]._id, 'existing');
  assert.equal(h.read().error, 'Temporarily unavailable');
  const abandoned = h.read().refresh();
  h.unmount();
  assert.equal(h.requests[2].signal.aborted, true);
  h.requests[2].resolve([{ _id: 'another-workspace' }]);
  await abandoned;
  assert.equal(h.read().records[0]._id, 'existing');
});

test('disabled lookups make no network request on initial render or retry', async () => {
  const h = collection(null);
  await h.read().refresh();
  assert.equal(h.requests.length, 0);
  assert.equal(h.read().loading, false);
});

test('recent iOS tasks appear immediately but direct editors and retries fetch current data', async () => {
  const reads = createTabReads();
  const path = '/api/tasks';
  reads.begin(path)([{ _id: 'sample' }]);
  const tasks = collection(path, reads);
  assert.equal(tasks.read().loading, false);
  assert.equal(tasks.read().records[0]._id, 'sample');
  assert.equal(tasks.requests.length, 0);
  const refresh = tasks.read().refresh();
  tasks.requests[0].resolve([{ _id: 'updated' }]);
  await refresh;
  assert.equal(reads.get(path)[0]._id, 'updated');
  tasks.read().applyChange(() => []);
  assert.equal(reads.get(path), undefined);
  tasks.unmount();
  reads.begin(path)([{ _id: 'old' }]);
  const editor = collection(path, reads, true);
  assert.equal(editor.read().loading, true);
  assert.equal(editor.read().records.length, 0);
  assert.equal(editor.requests.length, 1);
  editor.unmount();
});

test('a writable task list waits for current rows before enabling edits and drops unverified rows on error', async () => {
  const reads = createTabReads();
  const path = '/api/tasks?clientNames=1';
  reads.begin(path)([{ _id: '1', title: 'Before' }]);
  const h = collection(path, reads, false, true);
  assert.equal(h.read().records[0].title, 'Before');
  assert.equal(h.read().loading, true);
  assert.equal(h.requests.length, 1);
  h.requests[0].resolve([{ _id: '1', title: 'Updated by a teammate' }]);
  await new Promise(setImmediate);
  assert.equal(h.read().records[0].title, 'Updated by a teammate');
  assert.equal(h.read().loading, false);
  h.unmount();
  const retry = collection(path, reads, false, true);
  assert.equal(retry.read().loading, true);
  retry.requests[0].reject(new Error('Offline'));
  await new Promise(setImmediate);
  assert.equal(retry.read().error, 'Offline');
  assert.equal(retry.read().records.length, 0);
  assert.equal(reads.get(path), undefined);
  retry.unmount();
});

function pressFixture() {
  const page = new EventTarget();
  const press = { current: null };
  const dispose = watchTaskPress(page, press);
  const emit = (type, pointerType = 'touch', pointerId = 1) => {
    const event = Object.assign(new Event(type), { pointerId, pointerType, isPrimary: true });
    page.closest = () => true;
    page.dispatchEvent(event);
  };
  return { press, emit, dispose };
}

test('a task read arriving during a tap waits for click and includes concurrent writes', async () => {
  const { press, emit, dispose } = pressFixture();
  const h = collection('/api/tasks', createTabReads(), true, true, press);
  emit('pointerdown');
  h.requests[0].resolve([{ _id:'loaded' }]);
  await new Promise(setImmediate);
  emit('pointerup');
  assert.equal(h.read().loading, true);
  assert.equal(h.read().records.length, 0);
  h.read().applyChange(rows => [...rows, { _id:'created' }]);
  emit('click');
  await new Promise(setImmediate);
  assert.deepEqual(Array.from(h.read().records, row => row._id), ['loaded','created']);
  assert.equal(h.read().loading, false);
  dispose();
});

test('task taps do not block other pointers, stale reads, or retries after cancellation', async () => {
  const { press, emit, dispose } = pressFixture();
  emit('pointerdown','mouse');
  assert.equal(press.current, null);
  const h = collection('/api/leads', null, true, false, press);
  emit('pointerdown');
  h.requests[0].resolve([{ _id: 'stale' }]);
  await new Promise(setImmediate);
  emit('pointercancel','touch',2);
  assert.ok(press.current);
  const retry = h.read().refresh();
  h.requests[1].resolve([{ _id: 'current' }]);
  emit('pointercancel');
  await retry;
  assert.equal(h.read().records[0]._id, 'current');
  emit('pointerdown');
  const read = h.read().refresh();
  h.requests[2].resolve([{ _id: 'abandoned' }]);
  await new Promise(setImmediate);
  h.unmount();
  dispose();
  await read;
  assert.equal(h.read().records[0]._id, 'current');
  assert.equal(press.current, null);
  emit('pointerdown');
  assert.equal(press.current, null);
});

test('a lost WebKit click cannot leave the task list loading', async () => {
  const { press, emit, dispose } = pressFixture();
  emit('pointerdown');
  emit('pointerup');
  await press.current;
  assert.equal(press.current, null);
  dispose();
});
