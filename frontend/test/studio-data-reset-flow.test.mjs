import test from 'node:test';
import { createHash } from 'node:crypto';
import * as copy from '../src/utils/studioDataCopy.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import * as reset from '../src/utils/studioDataReset.js';
import { workspaceId } from '../src/saas/workspaceValues.js';
const require = createRequire(import.meta.url);
const compiled = transformSync(readFileSync(new URL('../src/admin/components/settings/StudioStartFresh.jsx', import.meta.url), 'utf8'), { loader: 'jsx', jsx: 'automatic', format: 'cjs' }).code;
const component = name => Object.defineProperty(() => null, 'name', { value: name });
const owner = { role: 'admin', workspaceRole: 'owner', workspace: { id: 'studio-one', name: 'North Studio', setupRequired: false } };
const ready = { workspaceId: 'studio-one', revision: 0, eligible: true, phase: 'idle' };
const complete = { success: true, workspaceId: 'studio-one', revision: 1, phase: 'complete', setupRequired: false };
const tick = () => new Promise(resolve => setImmediate(resolve));
function validDownload(overrides = {}) {
  const body = JSON.stringify({ format: 'studio-x-os-business-backup', workspace: { id: ready.workspaceId }, collections: {} });
  return new Response(body, { headers: {
    'content-type': 'application/json', 'x-backup-workspace': ready.workspaceId, 'x-backup-revision': String(ready.revision),
    'x-backup-records': '0', 'x-backup-bytes': String(Buffer.byteLength(body)),
    'x-backup-sha256': createHash('sha256').update(body).digest('hex'), ...overrides,
  } });
}
function find(node, predicate) {
  if (!node || typeof node !== 'object') return undefined;
  if (predicate(node)) return node;
  for (const child of [node.props?.children, node.props?.footer].flat(Infinity)) { const result = find(child, predicate); if (result) return result; }
}
function harness({ user = owner, request = async (_path, options) => options.method === 'POST' ? complete : ready, download = async () => { throw new Error('Download unavailable'); } } = {}) {
  const slots = [], effects = [], requests = [], completions = [], fetches = [], downloads = [];
  let cursor = 0, tree;
  const timers = new Map();
  const storage = new Map([['token', 'owner-token'], ['user', JSON.stringify(user)]]);
  const hooks = {
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial; return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }]; },
    useRef(initial) { const i = cursor++; if (!(i in slots)) slots[i] = { current: initial }; return slots[i]; }, useId: () => 'reset-form',
    useEffect(callback, deps) { const i = cursor++, old = slots[i]; if (!old || deps.some((value, index) => value !== old.deps[index])) { slots[i] = { deps, cleanup: old?.cleanup }; effects.push(() => { old?.cleanup?.(); slots[i].cleanup = callback(); }); } },
  };
  const Button = component('StudioButton');
  const mocks = {
    react: hooks, 'react/jsx-runtime': require('react/jsx-runtime'), 'lucide-react': Object.fromEntries(['Download', 'RefreshCw', 'Trash2'].map(name => [name, component(name)])),
    '../../../context/AuthContext': { useAuth: () => ({ user, token: 'owner-token' }) },
    '../../../saas/api': { workspaceId, saasRequest: (path, options) => { requests.push({ path, ...options }); return Promise.resolve().then(() => request(path, options)); } },
    '../../../utils/apiConfig': 'https://studio.test', '../../../utils/studioDataReset': reset, '../../../utils/studioDataCopy': copy,
    '../../../native/nativeCapabilities': { captureWorkspaceContext: () => 0, saveNativeWorkspaceFile: async () => false }, '../common/StudioButton': Button,
    '../operations/OperationsUI': Object.fromEntries(['OperationsError', 'OperationsLoading', 'OperationsModal'].map(name => [name, component(name)])), './studioStartFresh.css': {},
  };
  const module = { exports: {} };
  runInNewContext(compiled, { module, exports: module.exports, require: name => { assert.ok(name in mocks, name); return mocks[name]; }, window: { setTimeout(fn, delay) { timers.set(fn, delay); return fn; }, clearTimeout(fn) { timers.delete(fn); } }, AbortController,
    localStorage: { getItem: key => storage.get(key) ?? null }, fetch: (...args) => { fetches.push(args); return download(...args); }, Blob,
    URL: { createObjectURL: () => 'blob:download', revokeObjectURL() {} }, document: { createElement: () => ({ click() { downloads.push(this.download); }, remove() {} }), body: { appendChild() {} } },
  });
  const props = { token: 'owner-token', studioId: 'studio-one', studioName: 'North Studio', onClose() {}, onComplete: value => completions.push(value) };
  const render = (entry = false) => { cursor = 0; tree = entry ? module.exports.default({ onComplete: props.onComplete }) : module.exports.StudioResetReview(props); while (effects.length) effects.shift()(); return tree; };
  const button = label => find(tree, node => node.type === Button && node.props.children === label), form = () => find(tree, node => node.type === 'form'), input = () => find(tree, node => node.type === 'input');
  return { render, button, input, timers, requests, completions, fetches, downloads, storage,
    type: phrase => { input().props.onChange({ target: { value: phrase } }); render(); }, submit: () => form().props.onSubmit({ preventDefault() {} }), cleanup: () => slots.forEach(slot => slot?.cleanup?.()) };
}

test('opening review checks status only; the entry is absent for non-owners', async () => {
  const h = harness(); h.render(); await tick(); h.render(); assert.equal(h.requests.length, 1); assert.equal(h.requests[0].method, undefined); assert.equal(h.button('Reset studio data').props.disabled, true); assert.equal(h.fetches.length, 0); assert.equal(h.input().props.maxLength, undefined); h.cleanup();
  for (const user of [{ ...owner, workspaceRole: 'admin' }, { ...owner, workspaceRole: 'staff' }, { ...owner, isPreview: true }]) { const restricted = harness({ user }); assert.equal(restricted.render(true), null); restricted.cleanup(); }
});
test('reset review warns that team chat is deleted and excluded from the business backup', async () => {
  const h = harness(); h.render(); await tick();
  const dialog = h.render();
  assert.ok(find(dialog, node => node.type === 'li' && /team chat.*direct messages/i.test(node.props.children)));
  assert.ok(find(dialog, node => node.type === 'p' && /excludes team chat/i.test(node.props.children)));
  h.cleanup();
});
test('pasting extra text stays invalid rather than truncating into confirmation', async () => {
  const h = harness(); h.render(); await tick(); h.render(); h.type('RESET EXTRA'); assert.equal(h.button('Reset studio data').props.disabled, true); await h.submit(); assert.equal(h.requests.length, 1); h.cleanup();
});
test('blocked owners can download a copy and recheck from the fixed footer without submitting a reset', async () => {
  let blocked = true;
  const h = harness({
    request: async () => blocked ? { ...ready, eligible: false, code: 'WORKSPACE_UNCERTAIN_READERS', msg: 'Internal detail' } : ready,
    download: async () => validDownload(),
  });
  h.render(); await tick();
  const dialog = h.render();
  const problem = find(dialog, node => node.type?.name === 'OperationsError').props.children;
  assert.match(problem, /blocked.*Studio X OS support/);
  assert.equal(find(dialog, node => node.type === 'code').props.children.join(''), 'studio-one/0');
  assert.doesNotMatch(problem, /Internal detail/);
  assert.equal(h.input(), undefined);
  assert.equal(h.button('Reset studio data'), undefined);
  const retry = h.button('Check reset status');
  assert.equal(retry.props.type, 'button');
  assert.ok(find(dialog.props.footer, node => node === retry));
  await h.submit();
  await h.button('Download backup').props.onClick();
  assert.equal(h.downloads.length, 1);
  blocked = false;
  retry.props.onClick(); h.render(); await tick(); h.render();
  assert.equal(h.button('Reset studio data').props.disabled, true);
  assert.equal(h.input().props.value, '');
  assert.deepEqual(h.requests.map(row => row.method), [undefined, undefined]);
  h.cleanup();
});
test('a safety block during cleanup keeps backup and confirmation unavailable', async () => {
  const h = harness({ request: async () => ({ ...ready, phase: 'cleanup', eligible: false, code: 'WORKSPACE_UNCERTAIN_READERS' }) });
  h.render(); await tick();
  const problem = find(h.render(), node => node.type?.name === 'OperationsError').props.children;
  assert.match(problem, /cleanup is blocked.*support/);
  assert.doesNotMatch(problem, /unchanged|nothing was deleted/i);
  assert.equal(h.button('Download backup'), undefined);
  assert.equal(h.input(), undefined);
  assert.ok(h.button('Check reset status'));
  await h.submit();
  assert.equal(h.requests.length, 1);
  h.cleanup();
});
test('a timed-out reset rechecks active maintenance and verifies completion without a second POST', async () => {
  let status = ready;
  const h = harness({ request: async (_path, options) => {
    if (options.method === 'POST') throw new Error('timeout');
    return status;
  } });
  h.render(); await tick(); h.render(); h.type('RESET'); await h.submit(); h.render();
  status = { ...ready, eligible: false, code: 'WORKSPACE_BUSY' };
  h.button('Check reset status').props.onClick(); h.render(); await tick();
  assert.match(find(h.render(), node => node.type?.name === 'OperationsError').props.children, /in progress/);
  assert.equal(h.input(), undefined);
  assert.equal(h.button('Download backup'), undefined);
  assert.equal(h.completions.length, 0);
  status = { ...complete, eligible: true };
  h.button('Check reset status').props.onClick(); h.render(); await tick(); h.render();
  assert.equal(h.completions.length, 1);
  assert.deepEqual(h.requests.map(row => row.method), [undefined, 'POST', undefined, undefined]);
  h.cleanup();
});
test('a new block on submit explains support and rechecks by GET only', async () => {
  const h = harness({ request: async (_path, options) => {
    if (options.method === 'POST') throw Object.assign(new Error('Internal detail'), { status: 409, code: 'WORKSPACE_UNCERTAIN_READERS' });
    return ready;
  } });
  h.render(); await tick(); h.render(); h.type('RESET'); await h.submit();
  const dialog = h.render();
  assert.match(find(dialog, node => node.type?.name === 'OperationsError').props.children, /Studio X OS support/);
  const retry = h.button('Check reset status');
  assert.ok(find(dialog.props.footer, node => node === retry));
  retry.props.onClick(); h.render(); await tick(); h.render();
  assert.equal(h.input().props.value, '');
  assert.equal(h.button('Reset studio data').props.disabled, true);
  assert.deepEqual(h.requests.map(row => row.method), [undefined, 'POST', undefined]);
  h.cleanup();
});
test('failed status requests offer an explicit read-only retry in the footer', async () => {
  const h = harness({ request: async () => { throw new Error('Unable to check status'); } });
  h.render(); await tick();
  const dialog = h.render();
  const retry = h.button('Check reset status');
  assert.ok(find(dialog.props.footer, node => node === retry));
  assert.equal(h.input(), undefined);
  assert.equal(h.button('Download backup'), undefined);
  retry.props.onClick(); h.render(); await tick(); h.render();
  assert.deepEqual(h.requests.map(row => row.method), [undefined, undefined]);
  h.cleanup();
});
test('reset needs no download and synchronous repeated submits cannot race', async () => {
  let resolvePost;
  const h = harness({ request: async (_path, options) => options.method === 'POST' ? new Promise(resolve => { resolvePost = resolve; }) : ready });
  h.render(); await tick(); h.render(); h.type('RESET'); const first = h.submit(); await h.submit(); await tick();
  assert.equal(h.requests.filter(row => row.method === 'POST').length, 1); assert.deepEqual(JSON.parse(JSON.stringify(h.requests.at(-1).body)), { revision: 0, confirmation: 'RESET' }); assert.equal(h.fetches.length, 0);
  resolvePost(complete); await first; assert.equal(h.completions.length, 1); h.cleanup();
});
test('cleanup interruption requires a status check and fresh confirmation before retry', async () => {
  let posts = 0;
  const h = harness({ request: async (_path, options) => { if (options.method === 'POST') { posts++; if (posts === 1) throw Object.assign(new Error('pending'), { status: 503, code: 'WORKSPACE_RESET_CLEANUP_PENDING' }); return complete; } return posts ? { ...ready, revision: 1, phase: 'cleanup' } : ready; } });
  h.render(); await tick(); h.render(); h.type('RESET'); await h.submit(); h.render(); assert.equal(h.completions.length, 0); assert.equal(h.input().props.disabled, true);
  h.button('Check reset status').props.onClick(); h.render(); await tick(); h.render(); assert.equal(h.button('Finish reset').props.disabled, true); assert.equal(h.button('Download backup'), undefined);
  h.type('RESET'); await h.submit(); assert.equal(h.requests.at(-1).body.revision, 1); assert.equal(h.completions.length, 1); h.cleanup();
});
test('lost success response is recovered by GET without another deletion', async () => {
  let submitted = false;
  const h = harness({ request: async (_path, options) => { if (options.method === 'POST') { submitted = true; throw new Error('connection lost'); } return submitted ? { ...complete, eligible: true } : ready; } });
  h.render(); await tick(); h.render(); h.type('RESET'); await h.submit(); h.render(); h.button('Check reset status').props.onClick(); h.render(); await tick(); h.render();
  assert.equal(h.completions.length, 1); assert.equal(h.requests.filter(row => row.method === 'POST').length, 1); h.cleanup();
});
test('wrong-studio responses and changed sessions never trigger completion', async () => {
  let resolvePost;
  const h = harness({ request: async (_path, options) => options.method === 'POST' ? new Promise(resolve => { resolvePost = resolve; }) : ready });
  h.render(); await tick(); h.render(); h.type('RESET'); const post = h.submit(); await tick(); h.storage.set('token', 'other-token'); resolvePost(complete); await post; assert.equal(h.completions.length, 0); h.cleanup();
  const wrong = harness({ request: async () => ({ ...ready, workspaceId: 'another-studio' }) });
  wrong.render(); await tick(); wrong.render();
  assert.equal(wrong.input(), undefined);
  assert.equal(wrong.button('Reset studio data'), undefined);
  assert.equal(wrong.button('Check reset status').props.type, 'button');
  await wrong.submit();
  assert.equal(wrong.requests.length, 1);
  wrong.cleanup();
});
test('failed optional backup leaves reset available and never submits reset', async () => {
  const h = harness(); h.render(); await tick(); h.render(); await h.button('Download backup').props.onClick(); h.render(); h.type('RESET'); assert.equal(h.fetches.length, 1); assert.equal(h.requests.length, 1); assert.equal(h.button('Reset studio data').props.disabled, false); h.cleanup();
});
test('successful backup starts a file save with no implicit deletion', async () => {
  const h = harness({ download: async () => validDownload() });
  h.render(); await tick(); h.render(); await h.button('Download backup').props.onClick(); h.render(); assert.equal(h.downloads.length, 1); assert.match(h.downloads[0], /^studio-x-os-data-studio-one-.*\.json$/); assert.equal(h.requests.length, 1); assert.equal(h.completions.length, 0); h.cleanup();
});
test('unmount aborts pending reset and ignores an eventual response', async () => {
  let resolvePost;
  const h = harness({ request: async (_path, options) => options.method === 'POST' ? new Promise(resolve => { resolvePost = resolve; }) : ready });
  h.render(); await tick(); h.render(); h.type('RESET'); const post = h.submit(); await tick(); const signal = h.requests.at(-1).signal; h.cleanup(); assert.equal(signal.aborted, true); resolvePost(complete); await post; assert.equal(h.completions.length, 0);
});
test('an invalid or mismatched data copy never reaches the save dialog', async () => {
  for (const header of [{ sha256: '0'.repeat(64) }, { bytes: '8' }, { workspace: 'other' }, { revision: '2' }, { records: 'NaN' }]) {
    const [key, value] = Object.entries(header)[0];
    const h = harness({ download: async () => validDownload({ ['x-backup-' + key]: value }) });
    h.render(); await tick(); h.render(); await h.button('Download backup').props.onClick(); h.render();
    assert.equal(h.downloads.length, 0); assert.equal(h.requests.length, 1);
    assert.ok(h.button('Download backup')); h.cleanup();
  }
});
test('size check is optional, scoped and read-only, including exports above the byte limit', async () => {
  const maxBytes = 128 * 1024 ** 2;
  const estimate = { ...ready, records: 5001, bytes: maxBytes + 1, maxBytes, downloadable: false, includesFileContents: false, restorable: false };
  const h = harness({ request: async path => path.endsWith('/backup?estimate=1') ? estimate : ready });
  h.render(); await tick(); h.render(); await h.button('Check size').props.onClick(); h.render();
  assert.equal(h.button('Download backup').props.disabled, true);
  estimate.bytes = 9 * 1024 ** 2; estimate.downloadable = true;
  await h.button('Recheck size').props.onClick(); h.render();
  assert.equal(h.button('Download backup').props.disabled, false);
  assert.match(copy.describeCopy(estimate), /records · 9.0 MiB/);
  assert.throws(() => copy.checkCopyEstimate({ ...estimate, revision: 3 }, ready));
  assert.equal(h.fetches.length, 0); assert.deepEqual(h.requests.map(row => row.method), [undefined, undefined, undefined]); h.cleanup();
});
test('recovery polls only status and never carries a confirmation across the block', async () => {
  let status = { ...ready, maintenance: { state: 'recovering', retryAfterSeconds: 5 } };
  const h = harness({ request: async () => status });
  h.render(); await tick(); h.render(); assert.equal(h.input(), undefined);
  const [poll] = [...h.timers].find(([, delay]) => delay === 5000);
  status = ready; poll(); h.render(); await tick(); h.render();
  assert.equal(h.input().props.value, ''); assert.equal(h.button('Reset studio data').props.disabled, true);
  assert.deepEqual(h.requests.map(row => row.method), [undefined, undefined]); h.cleanup();
  assert.equal(h.timers.size, 0);
});
