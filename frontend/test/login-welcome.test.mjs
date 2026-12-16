import test from 'node:test';
import assert from 'node:assert/strict';
import { queueLoginWelcome, readLoginWelcome } from '../src/saas/loginWelcome.js';

const user = { id: 'person', firstName: 'Yogesh', workspace: { id: 'studio' } };

function tab(t) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const values = new Map();
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: key => values.get(key),
      setItem: (key, value) => values.set(key, value),
      removeItem: key => values.delete(key),
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
    else delete globalThis.sessionStorage;
  });
  return values;
}

test('each sign-in carries only a marker until the landing page commits', t => {
  const values = tab(t);
  const verified = { _id: user.id, workspace: user.workspace, firstName: '  Kavya  ' };
  for (let login = 0; login < 2; login++) {
    assert.equal(readLoginWelcome(user), '');
    queueLoginWelcome(user);
    assert.equal(values.size, 1);
    assert.doesNotMatch([...values.values()][0], /Yogesh/);
    assert.equal(readLoginWelcome(verified), 'Welcome back, Kavya!');
    assert.equal(readLoginWelcome(verified), 'Welcome back, Kavya!');
    queueLoginWelcome(null);
    assert.equal(readLoginWelcome(verified), '');
  }
});

test('the welcome is limited to the signed-in member, studio and recent login', t => {
  tab(t);
  let now = 1000000;
  t.mock.method(Date, 'now', () => now);
  queueLoginWelcome(user);
  assert.equal(readLoginWelcome({ ...user, id: 'another' }), '');
  assert.equal(readLoginWelcome({ ...user, workspace: { id: 'second' } }), '');
  assert.equal(readLoginWelcome({ ...user, isPreview: true }), '');
  now += 120000;
  assert.equal(readLoginWelcome(user), '');
  queueLoginWelcome({ ...user, isPreview: true });
  assert.equal(readLoginWelcome(user), '');
});

test('preserves names and avoids showing an email address or placeholder', t => {
  tab(t);
  queueLoginWelcome(user);
  const member = { ...user, firstName: '', email: 'staff@example.test' };
  assert.equal(readLoginWelcome({ ...member, firstName: 'ಮೀರಾ' }), 'Welcome back, ಮೀರಾ!');
  assert.equal(readLoginWelcome({ ...member, name: 'Ana Silva' }), 'Welcome back, Ana!');
  assert.equal(readLoginWelcome(member), 'Welcome back!');
  assert.equal(readLoginWelcome({ ...member, name: member.email }), 'Welcome back!');
});

test('malformed or blocked tab storage cannot interrupt sign-in', t => {
  const values = tab(t);
  queueLoginWelcome(user);
  values.set(values.keys().next().value, '{');
  assert.equal(readLoginWelcome(user), '');
  Object.defineProperty(globalThis, 'sessionStorage', { get() { throw new Error('Blocked'); } });
  assert.doesNotThrow(() => queueLoginWelcome(user));
  assert.equal(readLoginWelcome(user), '');
});
