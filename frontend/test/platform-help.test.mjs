import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { workspaceId } from '../src/saas/workspaceValues.js';

const require = createRequire(import.meta.url);
const compile = file => transformSync(readFileSync(new URL('../src/admin/components/common/' + file, import.meta.url), 'utf8'),
  { loader: 'jsx', jsx: 'automatic', format: 'cjs' }).code;
const updates = compile('usePlatformUpdates.js');
const help = compile('PlatformHelp.jsx');
const flush = () => new Promise(resolve => setImmediate(resolve));

function setup(source, { commercial = true, request } = {}) {
  const slots = [], storage = new Map(), calls = [], cleanup = [];
  let index = 0, serial = 0;
  const mocks = {
    react: {
      useState(initial) {
        const key = index++;
        if (!(key in slots)) slots[key] = initial;
        return [slots[key], next => { slots[key] = typeof next === 'function' ? next(slots[key]) : next; }];
      },
      useRef: initial => slots[index++] ??= { current: initial },
      useCallback: fn => fn,
      useEffect(fn) { if (!slots[index++]) { slots[index - 1] = true; cleanup.push(fn()); } },
    },
    'react/jsx-runtime': require('react/jsx-runtime'),
    'lucide-react': {}, './StudioButton': { default() {} }, './platformHelp.css': {},
    '../operations/OperationsUI': { OperationsModal() {}, OperationsError() {} },
    '../../../saas/api': { saasRequest: async (path, options) => { calls.push({ path, ...options }); return request?.(path, options); } },
    '../../../saas/workspaceValues': { workspaceId },
    '../../../saas/release': { IS_COMMERCIAL_DEPLOYMENT: commercial },
  };
  const module = { exports: {} };
  runInNewContext(source, {
    require: key => mocks[key], module, AbortController, crypto: { randomUUID: () => 'request-' + ++serial },
    setInterval: () => 1, clearInterval() {}, setTimeout: () => 2, clearTimeout() {},
    document: { hidden: false, addEventListener() {}, removeEventListener() {} },
    sessionStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
  });
  return {
    calls, storage,
    render(...args) { index = 0; return module.exports.default(...args); },
    close() { cleanup.forEach(fn => fn?.()); },
  };
}

test('updates run only for signed-in commercial members and never store bulletin text', async () => {
  const member = { accountId: 'member', workspace: { id: 'studio' }, workspaceRole: 'staff' };
  const personal = setup(updates, { commercial: false });
  personal.render(member, 'token');
  assert.deepEqual(personal.calls, []);
  for (const [user, token] of [[{ ...member, isPreview: true }, 'token'], [member, null], [{}, 'token']]) {
    const unscoped = setup(updates);
    assert.equal(unscoped.render(user, token).scope, '');
    assert.deepEqual(unscoped.calls, []);
  }
  const time = '2026-12-16T10:55:00Z';
  const session = setup(updates, { request: () => ({ bulletins: [{ createdAt: time, message: 'Private offer' }] }) });
  session.render(member, 'token');
  await flush();
  assert.equal(session.calls[0].path, '/help/bulletins?page=1');
  assert.equal(session.calls[0].expectedToken, 'token');
  const { hasUpdates, markRead } = session.render(member, 'token');
  assert.equal(hasUpdates, true);
  markRead(time);
  assert.equal(session.render(member, 'token').hasUpdates, false);
  assert.deepEqual([...session.storage.values()], [String(Date.parse(time))]);
  session.close();
  assert.equal(session.calls[0].signal.aborted, true);
});

test('issue reports require input, reject double clicks and reuse the request ID after a lost response', async () => {
  const session = setup(help, { request: async () => {
    if (session.calls.length === 1) throw new Error('Connection interrupted');
    return { ticket: { id: 'ticket' } };
  } });
  const dialog = () => session.render({ initialSection: 'report', token: 'studio token' });
  const form = () => dialog().props.children.at(-1);
  const submit = () => form().props.onSubmit({ preventDefault() {} });
  const edit = (name, value) => form().props.children[0].props.children[1].props.onChange({ target: { name, value } });
  edit('subject', '    ');
  edit('description', '  Repro steps  ');
  await submit();
  assert.equal(session.calls.length, 0);
  edit('subject', '  Incorrect date  ');
  await Promise.all([submit(), submit()]);
  assert.equal(session.calls.length, 1);
  assert.equal(form().props.children[0].props.children[1].props.value, '  Incorrect date  ');
  await submit();
  assert.equal(session.calls.length, 2);
  for (const call of session.calls) {
    assert.equal(call.method, 'POST');
    assert.equal(call.path, '/help/tickets');
    assert.equal(call.expectedToken, 'studio token');
    assert.deepEqual({ ...call.body }, { subject: 'Incorrect date', description: 'Repro steps', requestId: 'request-1' });
  }
  assert.equal(dialog().props.children.at(-1).props.section, 'tickets');
  session.close();
});
