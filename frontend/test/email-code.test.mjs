import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { isWorkspaceSession } from '../src/saas/workspaceValues.js';

const require = createRequire(import.meta.url);
const compiled = transformSync(readFileSync(new URL('../src/saas/EmailCodeForm.jsx', import.meta.url), 'utf8'), {
  loader: 'jsx', jsx: 'automatic', format: 'cjs',
}).code;
const email = 'member@example.test', code = '001264', password = 'new password example';
const session = { token: 'sample', user: { role: 'admin', workspace: { id: 'sample' } } };
const PasswordField = () => null;
const children = node => [node?.props?.children].flat(Infinity).filter(value => value != null && typeof value !== 'boolean');
const nodes = node => typeof node === 'object' ? [node, ...children(node).flatMap(nodes)] : [];
const text = node => typeof node === 'object' ? children(node).map(text).join('') : String(node ?? '');

// Exercise the actual submit handlers with controlled time and no network or storage.
function harness(purpose, responses) {
  const calls = [], sessions = [], slots = [], intervals = new Set();
  let cursor, tree, now = 1_000_000, recovered = false, mounted = true;
  const props = { purpose, email: ' ' + email + ' ', onEmailChange: value => { props.email = value; },
    onRecovered: () => { recovered = true; }, onStart: () => true, onFinish() {} };
  const hooks = {
    useId: () => 'test-id',
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
    },
    useRef: current => slots[cursor++] ??= { current },
    useEffect(callback, deps) {
      const state = slots[cursor++] ??= {};
      if (state.deps && deps?.every((d, i) => d === state.deps[i])) return;
      state.cleanup?.();
      state.deps = deps;
      state.cleanup = callback();
    },
  };
  const mocks = {
    react: hooks, 'react/jsx-runtime': require('react/jsx-runtime'), 'lucide-react': { ArrowRight: () => null },
    './AuthFrame': { PasswordField },
    './api': { isWorkspaceSession, openWorkspaceSession: (result, options) => sessions.push([result, options.signIn]),
      saasRequest: async (path, options) => {
        calls.push({ path, ...options, body: { ...options.body } });
        const response = responses.shift();
        if (response instanceof Error) throw response;
        return response;
      } },
  };
  const window = { setTimeout: () => 1, clearTimeout() {},
    setInterval: cb => { intervals.add(cb); return cb; }, clearInterval: cb => intervals.delete(cb) };
  const module = { exports: {} };
  runInNewContext(compiled, { module, exports: module.exports, window, Date: { now: () => now }, AbortController, TextEncoder,
    require: key => { assert.ok(Object.hasOwn(mocks, key), key); return mocks[key]; } });
  const render = () => { cursor = 0; tree = module.exports.EmailCodeForm(props); };
  const find = predicate => nodes(tree).find(predicate)?.props;
  const field = name => find(node => node.type === PasswordField ? node.props.label === name
    : node.type === 'input' && node.props.autoComplete === name);
  render();
  return {
    calls, sessions, field, render, get recovered() { return recovered; },
    status: () => nodes(tree).find(node => node.props.role === 'status'),
    button: pattern => find(node => node.type === 'button' && pattern.test(text(node))),
    alert: () => text(nodes(tree).find(node => node.props.role === 'alert')),
    type(name, value) { field(name).onChange({ target: { value } }); render(); },
    advance(ms) { now += ms; intervals.forEach(callback => callback()); render(); },
    unmount() { mounted = false; slots.forEach(state => state?.cleanup?.()); },
    async submit() {
      await find(node => node.type === 'form').onSubmit({ preventDefault() {},
        currentTarget: { elements: { namedItem: () => ({ focus() {} }) } } });
      if (mounted) render();
    },
  };
}

test('sign-in submits only the email then the six-digit code, preserving leading zeroes and ignoring duplicate submits', async () => {
  const h = harness('login', [{ accepted: true }, session]);
  await Promise.all([h.submit(), h.submit()]);
  const otp = h.field('one-time-code');
  assert.equal(otp.inputMode, 'numeric');
  assert.equal(otp.required, true);
  assert.ok(otp['aria-describedby']);
  assert.equal(otp['aria-describedby'], h.status().props.id);
  assert.match(text(h.status()), /if .*password account.*10 minutes/i);
  assert.equal(h.field('New password'), undefined);
  h.type('one-time-code', '12345');
  await h.submit();
  assert.equal(h.calls.length, 1);
  h.type('one-time-code', '001 264');
  await Promise.all([h.submit(), h.submit()]);
  assert.deepEqual(h.calls.map(r => [r.method, r.path, r.publicRequest, r.body]), [
    ['POST', '/email-code/request', true, { email, purpose: 'login' }],
    ['POST', '/email-code/login', true, { email, code }],
  ]);
  assert.deepEqual(h.sessions, [[session, true]]);
  assert.equal(h.recovered, false);
});

test('recovery checks password confirmation and byte limit before submitting a code, without opening a session', async () => {
  const h = harness('recovery', [{ accepted: true }, { changed: true }]);
  await h.submit();
  h.type('one-time-code', code);
  for (const [a, b] of [[password, password + 'x'], ['é'.repeat(37), 'é'.repeat(37)]]) {
    h.type('New password', a);
    h.type('Confirm new password', b);
    await h.submit();
    assert.ok(h.alert());
    assert.equal(h.calls.length, 1);
  }
  h.type('New password', password);
  h.type('Confirm new password', password);
  await h.submit();
  assert.deepEqual(h.calls.map(r => [r.method, r.path, r.publicRequest, r.body]), [
    ['POST', '/email-code/request', true, { email, purpose: 'recovery' }],
    ['POST', '/email-code/reset', true, { email, code, password }],
  ]);
  assert.equal(h.recovered, true);
  assert.equal(h.sessions.length, 0);
});

test('expired codes, throttling and unexpected responses cannot sign in or falsely confirm a reset', async () => {
  for (const purpose of ['login', 'recovery']) {
    for (const result of [{ changed: false }, ...[410, 429, 503].map(status => Object.assign(new Error('private detail'), { status }))]) {
      const h = harness(purpose, [{ accepted: true }, result]);
      await h.submit();
      h.type('one-time-code', code);
      if (purpose === 'recovery') {
        h.type('New password', password);
        h.type('Confirm new password', password);
      }
      await h.submit();
      assert.equal(h.calls.length, 2);
      assert.ok(h.alert());
      assert.doesNotMatch(h.alert(), /private detail/);
      if (result.status === 410) {
        assert.match(h.alert(), /expired/i);
        assert.equal(h.field('one-time-code').value, '');
      }
      assert.equal(h.sessions.length, 0);
      assert.equal(h.recovered, false);
    }
  }
});

test('resending waits two minutes and clears a superseded code, changing email clears all fields', async () => {
  const h = harness('recovery', Array(3).fill({ accepted: true }));
  await h.submit();
  h.type('one-time-code', code);
  h.type('New password', password);
  h.type('Confirm new password', password);
  h.advance(119_999);
  assert.equal(h.button(/Resend/).disabled, true);
  await h.button(/Resend/).onClick();
  assert.equal(h.calls.length, 1);
  h.advance(1);
  assert.equal(h.button(/Resend/).disabled, false);
  await h.button(/Resend/).onClick();
  h.render();
  assert.equal(h.field('one-time-code').value, '');
  assert.equal(h.button(/Resend/).disabled, true);
  h.type('one-time-code', code);
  h.button(/Change email/).onClick();
  h.render();
  h.type('username', 'other@example.test');
  await h.submit();
  assert.deepEqual(h.calls.map(r => r.body.email), [email, email, 'other@example.test']);
  for (const field of ['one-time-code', 'New password', 'Confirm new password']) assert.equal(h.field(field).value, '');
});

test('a malformed send response cannot start verification, and a late verification after unmount cannot sign in', async () => {
  const h = harness('login', [{ accepted: 'true' }, { accepted: true }, session]);
  await h.submit();
  assert.ok(h.alert());
  assert.equal(h.field('one-time-code'), undefined);
  await h.submit();
  h.type('one-time-code', code);
  const pending = h.submit();
  h.unmount();
  await pending;
  assert.equal(h.calls.at(-1).signal.aborted, true);
  assert.equal(h.sessions.length, 0);
});
