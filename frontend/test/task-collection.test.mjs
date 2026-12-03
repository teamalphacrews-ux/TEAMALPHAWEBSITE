import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';

const file = new URL('../src/admin/utils/useTaskCollection.js', import.meta.url);
const code = transformSync(readFileSync(file, 'utf8'), { format: 'cjs' }).code;

function collection(path = '/api/tasks') {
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
  const read = () => { index = 0; return module.exports.default(path, 'Unavailable'); };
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
