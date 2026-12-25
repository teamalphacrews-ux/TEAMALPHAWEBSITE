import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { approvedSender, createBlocker } from '../../frontend/extensions/studio-focus/focus.mjs';

const origin = 'https://studioxos.com';
const sender = { frameId: 0, url: origin + '/admin', origin };
const start = () => ({ type: 'start', sessionId: 'test:1-2_3', endsAt: Date.now() + 60000 });
const status = { type: 'status' };

function setup() {
  const state = { rules: [], focus: null, alarm: null };
  const browser = {
    alarms: {
      async get() { return state.alarm; },
      async clear() { state.alarm = null; },
      async create(_, options) { state.alarm = options; },
    },
    storage: { session: {
      async get() { return { focus: state.focus }; },
      async set({ focus }) { state.focus = focus; },
      async remove() { state.focus = null; },
    } },
    declarativeNetRequest: {
      async getSessionRules() { return state.rules; },
      async updateSessionRules({ addRules = [] }) { state.rules = addRules; },
    },
  };
  return { browser, state, dispatch: createBlocker(browser) };
}

test('production manifest has no access to web content or external apps', async () => {
  const manifest = JSON.parse(await readFile(new URL('../../frontend/extensions/studio-focus/manifest.json', import.meta.url)));
  assert.deepEqual(manifest.externally_connectable, { matches: [origin + '/*'] });
  assert.deepEqual(manifest.permissions, ['alarms', 'storage', 'declarativeNetRequest']);
  assert.equal(manifest.host_permissions, undefined);
  assert.equal(manifest.content_scripts, undefined);
});

test('accepts only top-level Studio workspace messages in the intended build', () => {
  assert.equal(approvedSender(sender, origin), true);
  assert.equal(approvedSender({ ...sender, url: origin + '/admin/quotes?client=1' }, origin), true);
  for (const invalid of [{ id: 'other' }, { frameId: 1 }, { tab: { incognito: true } },
    { origin: 'null' }, { url: origin + '/administrator' }, { url: 'invalid' },
    { url: 'https://studioxos.com.example.com/admin' }]) {
    assert.equal(approvedSender({ ...sender, ...invalid }, origin), false);
  }
  const loopback = 'http://127.0.0.1:5324';
  const preview = { ...sender, url: loopback + '/admin', origin: loopback };
  assert.equal(approvedSender(preview, origin), false);
  assert.equal(approvedSender(preview, loopback), true);
  assert.equal(approvedSender({ ...preview, url: 'http://127.0.0.1:9999/admin' }, loopback), false);
});

test('rejects malformed or oversized sessions', async () => {
  const { dispatch, state } = setup();
  for (const malformed of [{ sessionId: '' }, { sessionId: 'x'.repeat(129) }, { endsAt: Date.now() },
    { endsAt: Date.now() + 241 * 60000 }, { endsAt: String(Date.now() + 60000) }, { type: 'unknown' }]) {
    assert.equal((await dispatch({ ...start(), ...malformed })).ok, false);
  }
  assert.equal(state.rules.length, 0);
  assert.equal(state.alarm, null);
});

test('allows one idempotent session and rejects stale writes from other tabs', async () => {
  const { dispatch, state } = setup();
  const request = start();
  const [first, retry, other] = await Promise.all([dispatch(request), dispatch(request), dispatch({ ...request, sessionId: 'other' })]);
  assert.deepEqual(first, retry);
  assert.equal(first.active, true);
  assert.equal(other.error, 'session-busy');
  assert.equal((await dispatch({ ...request, endsAt: request.endsAt + 1000 })).ok, false);
  assert.equal((await dispatch({ type: 'stop', sessionId: 'other' })).ok, false);
  assert.equal(state.alarm.when, request.endsAt);
  assert.equal(state.rules.length, 1);
  assert.deepEqual(state.rules[0].condition.resourceTypes, ['main_frame']);
  assert.equal((await dispatch({ ...request, type: 'stop' })).active, false);
  assert.equal(state.focus, null);
  assert.equal(state.rules.length, 0);
  assert.equal(state.alarm, null);
});

test('restores missing alarm and removes expired or orphaned rules', async () => {
  const { dispatch, state } = setup();
  await dispatch(start());
  state.alarm = null;
  await dispatch(status);
  assert.equal(state.alarm.when, state.focus.endsAt);
  state.focus.endsAt = Date.now() - 1;
  assert.equal((await dispatch(status)).active, false);
  assert.equal(state.rules.length, 0);
  await dispatch(start());
  state.focus = null;
  await dispatch(status);
  assert.equal(state.rules.length, 0);
});

test('fails open when scheduling fails', async () => {
  const { dispatch, browser, state } = setup();
  browser.alarms.create = async () => { throw new Error('simulated failure'); };
  assert.equal((await dispatch(start())).ok, false);
  assert.equal(state.rules.length, 0);
  assert.equal(state.focus, null);
});

test('commercial builds ship only the production extension and dev packages bind to one port', async () => {
  const { packageFocusExtension, studioFocusDownload } = await import('../../frontend/extensions/studio-focus/package.mjs');
  const plugin = studioFocusDownload();
  const assets = [];
  const rollup = { emitFile: entry => assets.push(entry) };
  plugin.configResolved({ env: {} });
  await plugin.generateBundle.call(rollup);
  assert.equal(assets.length, 0);
  plugin.configResolved({ env: { VITE_STUDIO_DEPLOYMENT: 'commercial' } });
  await plugin.generateBundle.call(rollup);
  const production = await packageFocusExtension();
  assert.deepEqual(assets, [{ type: 'asset', fileName: 'studio-focus.zip', source: production.zip }]);
  const decode = bytes => new TextDecoder().decode(bytes);
  assert.equal(decode(production.files['origin.mjs']), 'export default "https://studioxos.com";\n');
  const dev = await packageFocusExtension('http://localhost:5173');
  assert.equal(decode(dev.files['origin.mjs']), 'export default "http://localhost:5173";\n');
  assert.deepEqual(JSON.parse(decode(dev.files['manifest.json'])).externally_connectable.matches, ['http://localhost/*']);
  await assert.rejects(packageFocusExtension('http://preview.example.com:5173'));
});
