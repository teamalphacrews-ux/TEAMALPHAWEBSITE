import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import * as api from '../src/saas/workspaceValues.js';
import { sessionIdentity } from '../src/utils/authSession.js';

const require = createRequire(import.meta.url);
const compiled = transformSync(readFileSync(new URL('../src/admin/components/settings/AccountDetails.jsx', import.meta.url), 'utf8'), {
  loader: 'jsx', jsx: 'automatic', format: 'cjs',
}).code;
const studioId = 'a'.repeat(24), accountId = 'b'.repeat(24), userId = 'c'.repeat(24);
const user = { accountId, id: userId, role: 'admin', workspaceRole: 'staff', moduleAccess: [], workspace: { id: studioId, name: 'North' } };
const account = {
  accountId, firstName: 'Pat', lastName: 'Lee', email: 'pat@example.test', provider: 'password', createdAt: '2024-02-20',
  studios: [{ id: studioId, name: 'North', role: 'staff' }, { id: 'd'.repeat(24), name: 'South', role: 'owner' }],
  deletion: { review: 'current-review', recentSignIn: false, blockers: [] },
};
const deleted = { accountId, deleted: true, scopes: [{ workspaceId: studioId, userId }] };
const tick = () => new Promise(resolve => setImmediate(resolve));
const plain = value => JSON.parse(JSON.stringify(value));
const Button = () => null, Modal = () => null, ErrorMessage = () => null;

function nodes(tree) {
  if (!tree || typeof tree !== 'object') return [];
  return [tree, ...[tree.props?.children, tree.props?.footer].flat(Infinity).flatMap(nodes)];
}

// Run the JSX with isolated hook state and the same synthetic inputs as the
// existing StudioStartFresh tests. All account requests stop at this fixture.
function harness({ member = user, token = 'token', saasEnabled = true, read = () => account, write = () => deleted } = {}) {
  const calls = [], completions = [], updates = [], logouts = [];
  const storage = new Map([['token', token], ['user', JSON.stringify(member)]]);
  let active;
  const slot = initial => {
    const index = active.cursor++;
    return active.slots[index] ??= initial();
  };
  const same = (prev, next) => prev && next.every((value, index) => value === prev[index]);
  const react = {
    useId: () => 'account',
    useState(initial) {
      const state = slot(() => ({ value: typeof initial === 'function' ? initial() : initial }));
      return [state.value, value => { state.value = typeof value === 'function' ? value(state.value) : value; }];
    },
    useRef: initial => slot(() => ({ current: initial })),
    useCallback(fn, deps) {
      const state = slot(() => ({}));
      if (!same(state.deps, deps)) Object.assign(state, { deps, fn });
      return state.fn;
    },
    useEffect(fn, deps) {
      const state = slot(() => ({}));
      if (!same(state.deps, deps)) active.effects.push(() => { state.cleanup?.(); state.deps = deps; state.cleanup = fn(); });
    },
  };
  const mocks = {
    react, 'react/jsx-runtime': require('react/jsx-runtime'), 'lucide-react': {},
    '../../../context/AuthContext': { useAuth: () => ({
      user: member, token, updateUser: (...args) => updates.push(plain(args)), logout: () => logouts.push(token),
      completeAccountDeletion: async (...args) => { completions.push(args); return true; },
    }) },
    '../../../saas/release': { SAAS_RELEASE_ENABLED: saasEnabled },
    '../../../saas/api': { ...api, saasRequest: async (path, options) => {
      calls.push({ path, ...options });
      return options.method === 'GET' ? read() : write(options);
    } },
    '../../../utils/authSession': { sessionIdentity }, '../common/StudioButton': Button,
    '../operations/OperationsUI': { OperationsError: ErrorMessage, OperationsModal: Modal, OperationsLoading: () => null },
    './accountDetails.css': {},
  };
  const module = { exports: {} };
  runInNewContext(compiled, {
    module, exports: module.exports, require: name => { assert.ok(name in mocks, name); return mocks[name]; },
    window: { setTimeout, clearTimeout }, localStorage: { getItem: key => storage.get(key) ?? null }, AbortController,
  });
  function mount(element) {
    const hooks = { slots: [], effects: [] };
    let tree;
    const render = () => {
      active = hooks;
      hooks.cursor = 0;
      tree = element.type(element.props);
      while (hooks.effects.length) hooks.effects.shift()();
    };
    const find = predicate => nodes(tree).find(predicate)?.props;
    const input = name => find(node => node.type === 'input' && (node.props.name || node.props.type || 'confirmation') === name);
    render();
    return {
      render, find, input,
      ready: async () => { await tick(); render(); },
      button: name => find(node => node.type === Button && node.props.children === name),
      type: (name, value) => { input(name).onChange({ target: { name, value } }); render(); },
      submit: () => find(node => node.type === 'form').onSubmit({ preventDefault() {} }),
      dispose: () => hooks.slots.forEach(slot => slot.cleanup?.()),
      open: async () => {
        find(node => node.type === Button && node.props.children === 'Delete account').onClick();
        render();
        const dialog = mount(nodes(tree).find(node => node.type?.name === 'DeleteAccountDialog'));
        await dialog.ready();
        return dialog;
      },
    };
  }
  const entry = module.exports.default({});
  return { calls, updates, completions, logouts, storage, panel: entry && mount(entry) };
}

test('only authenticated SaaS members can see the panel, including restricted staff', async () => {
  for (const options of [{ saasEnabled: false }, { token: '' }, { member: { ...user, isPreview: true } },
    { member: { ...user, id: undefined } }, { member: { ...user, accountId: undefined } }, { member: { ...user, workspace: null } }]) {
    const h = harness(options);
    assert.equal(h.panel, null);
    assert.equal(h.calls.length, 0);
  }
  const h = harness();
  await h.panel.ready();
  assert.equal(h.panel.input('firstName').value, 'Pat');
  assert.ok(h.panel.button('Delete account'));
  assert.equal(h.panel.button('Save name').disabled, true);
  assert.deepEqual(h.calls.map(call => [call.method, call.path, call.expectedToken]), [['GET', '/account', 'token']]);
});

test('name edits send only the trimmed names and use the verified response for the current sign-in', async () => {
  const h = harness({ write: () => ({ ...account, firstName: 'Patti', lastName: '' }) });
  await h.panel.ready();
  h.panel.type('firstName', '  ');
  await h.panel.submit();
  assert.equal(h.calls.length, 1);
  h.panel.type('firstName', ' Patti ');
  h.panel.type('lastName', '');
  await Promise.all([h.panel.submit(), h.panel.submit()]);
  h.panel.render();
  assert.deepEqual(h.calls.map(call => call.method), ['GET', 'PATCH']);
  assert.deepEqual(plain(h.calls[1].body), { firstName: 'Patti', lastName: '' });
  assert.deepEqual(h.updates, [[{ firstName: 'Patti', lastName: '' }, 'token']]);
  assert.equal(h.panel.button('Save name').disabled, true);
});

test('a review is fetched on open and blocked users can only read their specific guidance', async () => {
  const reason = 'Save a copy and use Reset Studio Data in South first.';
  let blocked = false;
  const h = harness({ read: () => blocked ? { ...account, deletion: { ...account.deletion, blockers: [reason] } } : account });
  await h.panel.ready();
  blocked = true;
  const dialog = await h.panel.open();
  assert.ok(dialog.find(node => node.type === 'li' && node.props.children === reason));
  assert.equal(dialog.input('password'), undefined);
  assert.equal(dialog.button('Delete permanently'), undefined);
  await dialog.submit();
  blocked = false;
  dialog.button('Check account').onClick();
  dialog.render();
  await dialog.ready();
  assert.ok(dialog.input('password'));
  assert.deepEqual(h.calls.map(call => call.method), ['GET', 'GET', 'GET']);
});

test('a password and exact confirmation are required, duplicate submits cannot race', async () => {
  let resolve;
  const h = harness({ write: () => new Promise(done => { resolve = done; }) });
  await h.panel.ready();
  const dialog = await h.panel.open();
  dialog.type('confirmation', 'DELETE');
  await dialog.submit();
  dialog.type('password', '  test  ');
  for (const invalid of ['delete', ' DELETE', 'DELETE EXTRA']) {
    dialog.type('confirmation', invalid);
    assert.equal(dialog.button('Delete permanently').disabled, true);
    await dialog.submit();
  }
  dialog.type('confirmation', 'DELETE');
  const first = dialog.submit();
  await dialog.submit();
  dialog.render();
  assert.equal(dialog.find(node => node.type === Modal).busy, true);
  assert.deepEqual(h.calls.map(call => call.method), ['GET', 'GET', 'POST']);
  assert.equal(h.calls[2].path, '/account/delete');
  assert.equal(h.calls[2].expectedToken, 'token');
  assert.deepEqual(plain(h.calls[2].body), { confirmation: 'DELETE', password: '  test  ', review: 'current-review' });
  assert.equal(h.completions.length, 0);
  resolve(deleted);
  await first;
  assert.deepEqual(h.completions, [['token', deleted]]);
});

test('Google and Apple require a recent sign-in, and never send a password', async () => {
  for (const provider of ['google', 'apple']) {
    let recentSignIn = false;
    const h = harness({ read: () => ({ ...account, provider, deletion: { ...account.deletion, recentSignIn } }) });
    await h.panel.ready();
    const stale = await h.panel.open();
    assert.equal(stale.input('confirmation'), undefined);
    await stale.submit();
    stale.button('Sign out').onClick();
    assert.deepEqual(h.logouts, ['token']);
    assert.equal(h.calls.some(call => call.method === 'POST'), false);
    stale.dispose();
    recentSignIn = true;
    const fresh = await h.panel.open();
    assert.equal(fresh.input('password'), undefined);
    fresh.type('confirmation', 'DELETE');
    await fresh.submit();
    assert.deepEqual(plain(h.calls.at(-1).body), { confirmation: 'DELETE', review: 'current-review' });
    assert.equal(h.completions.length, 1);
  }
});

test('errors and mismatched confirmations clear credentials and require a read-only check', async () => {
  for (const write of [
    () => ({ ...deleted, deleted: false }), () => ({ ...deleted, accountId: 'another' }), () => ({ ...deleted, scopes: [] }),
    ...[401, 409, 500].map(status => () => { throw Object.assign(new Error('private failure'), { status }); }),
  ]) {
    const h = harness({ write });
    await h.panel.ready();
    const dialog = await h.panel.open();
    dialog.type('confirmation', 'DELETE');
    dialog.type('password', 'test');
    await dialog.submit();
    dialog.render();
    assert.equal(h.completions.length, 0);
    assert.doesNotMatch(dialog.find(node => node.type === ErrorMessage).children, /private failure/);
    assert.equal(dialog.input('password'), undefined);
    dialog.button('Check account').onClick();
    dialog.render();
    await dialog.ready();
    assert.equal(dialog.input('confirmation').value, '');
    assert.equal(dialog.input('password').value, '');
    assert.deepEqual(h.calls.map(call => call.method), ['GET', 'GET', 'POST', 'GET']);
  }
});

test('stale or unmounted sessions cannot consume an in-flight result', async () => {
  for (const change of ['token', 'account', 'unmount']) {
    let resolve;
    const h = harness({ write: () => new Promise(done => { resolve = done; }) });
    await h.panel.ready();
    const dialog = await h.panel.open();
    dialog.type('confirmation', 'DELETE');
    dialog.type('password', 'test');
    const sending = dialog.submit();
    if (change === 'token') h.storage.set('token', 'another');
    if (change === 'account') h.storage.set('user', JSON.stringify({ ...user, accountId: 'another' }));
    if (change === 'unmount') dialog.dispose();
    resolve(deleted);
    await sending;
    assert.equal(h.completions.length, 0);
    assert.equal(h.calls.at(-1).signal.aborted, change === 'unmount');
  }
});

test('an incomplete or wrong account response never exposes edit or deletion controls', async () => {
  for (const value of [{ ...account, accountId: 'another' }, { ...account, deletion: {} }, { ...account, studios: [] }]) {
    const h = harness({ read: () => value });
    await h.panel.ready();
    assert.ok(h.panel.find(node => node.type === ErrorMessage));
    assert.equal(h.panel.button('Delete account'), undefined);
    assert.equal(h.panel.input('firstName'), undefined);
  }
});

test('a social sign-in that expires during review returns to explicit reauthentication', async () => {
  const h = harness({
    read: () => ({ ...account, provider: 'apple', deletion: { ...account.deletion, recentSignIn: true } }),
    write: () => { throw Object.assign(new Error(), { status: 401 }); },
  });
  await h.panel.ready();
  const dialog = await h.panel.open();
  dialog.type('confirmation', 'DELETE');
  await dialog.submit();
  dialog.render();
  assert.ok(dialog.button('Sign out'));
  assert.equal(dialog.button('Delete permanently'), undefined);
  assert.equal(dialog.input('confirmation'), undefined);
  assert.equal(h.completions.length, 0);
});

test('membership changes between opening and submitting prevent requests for the previous account', async () => {
  const h = harness();
  await h.panel.ready();
  const dialog = await h.panel.open();
  dialog.type('password', 'test');
  dialog.type('confirmation', 'DELETE');
  h.storage.set('user', JSON.stringify({ ...user, workspace: { id: 'another-studio' } }));
  await dialog.submit();
  assert.deepEqual(h.calls.map(call => call.method), ['GET', 'GET']);
  assert.equal(h.completions.length, 0);
});

test('deletion uses the new review returned on opening the modal', async () => {
  let review = 'stale-review';
  const h = harness({ read: () => ({ ...account, deletion: { ...account.deletion, review } }) });
  await h.panel.ready();
  review = 'fresh-review';
  const dialog = await h.panel.open();
  dialog.type('password', 'test');
  dialog.type('confirmation', 'DELETE');
  await dialog.submit();
  assert.equal(h.calls.at(-1).body.review, 'fresh-review');
});
