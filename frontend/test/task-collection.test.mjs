import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createTabReads } from '../src/admin/utils/tabReads.js';
import { transformSync } from 'esbuild';

const file = new URL('../src/admin/utils/useTaskCollection.js', import.meta.url);
const code = transformSync(readFileSync(file, 'utf8'), { format: 'cjs' }).code;

function collection(path = '/api/tasks', tabReads, directEntry, verifyBeforeEdit) {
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
  const read = () => { index = 0; return module.exports.default(path, 'Unavailable', tabReads, directEntry, verifyBeforeEdit); };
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
