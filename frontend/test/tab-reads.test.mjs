import test from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import { createTabReads, watchTabReads } from '../src/admin/utils/tabReads.js';

test('quick switches preserve empty lists and separate task projections within a single workspace', () => {
  let now = 100;
  const reads = createTabReads(() => now);
  const tasks = '/api/tasks';
  reads.begin(tasks)([]);
  reads.begin(tasks + '?clientNames=1')([{ name: 'Sample' }]);
  assert.deepEqual(reads.get(tasks), []);
  assert.equal(reads.get(tasks + '?view=overview'), undefined);
  assert.equal(createTabReads().get(tasks), undefined);
  now += 30000;
  assert.equal(reads.get(tasks), undefined);
  for (let i = 0; i < 13; i++) reads.begin('key' + i)(i);
  assert.equal(reads.get('key0'), undefined);
  assert.equal(reads.get('key1'), 1);
});

test('returning tabs recheck at eight seconds unless unmounted or refreshed first', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 500 });
  const reads = createTabReads();
  let count = 0;
  const load = () => { count++; };
  reads.revalidate('list', load);
  assert.equal(count, 1);
  reads.begin('list')([]);
  t.mock.timers.tick(2000);
  reads.revalidate('list', load)();
  reads.revalidate('list', load);
  t.mock.timers.tick(5999);
  assert.equal(count, 1);
  t.mock.timers.tick(1);
  assert.equal(count, 2);
  reads.begin('list')([]);
  reads.revalidate('list', load);
  reads.begin('list')(['updated']);
  t.mock.timers.tick(8000);
  assert.equal(count, 2);
  assert.deepEqual(reads.get('list'), ['updated']);
});

test('late reads cannot repopulate after a write, rejected access, backgrounding or teardown', async () => {
  const reads = createTabReads();
  const page = new EventTarget(), win = new EventTarget();
  let during;
  const client = axios.create({ adapter: async config => {
    if (config.method === 'get') throw Object.assign(new Error('Access denied'), { config, response: { status: 403 } });
    assert.equal(reads.get('list'), undefined);
    during = reads.begin('list');
    return { config, data: {} };
  } });
  const dispose = watchTabReads(reads, client, page, win);
  const before = reads.begin('list');
  before(['old']);
  await client.patch('/api/tasks/sample', {});
  before(['stale']);
  during(['stale']);
  assert.equal(reads.get('list'), undefined);
  reads.begin('list')(['test']);
  await assert.rejects(client.get('/api/tasks'), /Access denied/);
  assert.equal(reads.get('list'), undefined);
  for (const [target, type] of [[page, 'visibilitychange'], [win, 'pagehide'], [win, 'storage']]) {
    const finish = reads.begin('list');
    target.dispatchEvent(new Event(type));
    finish(['late']);
    assert.equal(reads.get('list'), undefined);
  }
  const finish = reads.begin('list');
  dispose();
  finish(['late']);
  assert.equal(reads.get('list'), undefined);
  reads.begin('list')(['independent']);
  win.dispatchEvent(new Event('storage'));
  assert.deepEqual(reads.get('list'), ['independent']);
});
