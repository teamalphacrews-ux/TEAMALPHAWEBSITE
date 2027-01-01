import { moduleLimit } from '../src/saas/planAccess.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import * as jsxRuntime from 'react/jsx-runtime';
import { workspaceId } from '../src/saas/workspaceValues.js';

const source = readFileSync(new URL('../src/saas/RecordAllowance.jsx', import.meta.url), 'utf8');
const code = transformSync(source, { loader: 'jsx', jsx: 'automatic', format: 'cjs' }).code;

function fixture() {
  const user = { workspace: { id: 'first', planId: 'starter' } };
  const requests = [], upgrades = [];
  const data = { limit: 20, used: { enquiries: 20, clients: 1 }, resetsAt: '2027-01-31T18:30:00Z', timeZone: 'Asia/Kolkata' };
  let state = null;
  const pending = { current: null };
  const mocks = {
    react: {
      useCallback: fn => fn, useEffect() {}, useRef: () => pending,
      useState: () => [state, next => { state = next; }],
    },
    'react/jsx-runtime': jsxRuntime,
    '../context/AuthContext': { useAuth: () => ({ user, token: 'test' }) },
    './api': { workspaceId, saasRequest: async path => {
      requests.push(path);
      if (data.unavailable) throw new Error('Unavailable');
      return structuredClone(data);
    } },
    './planAccess': { moduleLimit, requestUpgrade: (key, detail) => upgrades.push({ key, ...detail }) },
  };
  const module = { exports: {} };
  runInNewContext(code, { module, require: name => mocks[name] || {}, AbortController });
  return {
    user, requests, data, upgrades,
    read: () => module.exports.useRecordAllowance(user.workspace),
    creation: key => module.exports.useRecordCreation(key, true),
  };
}

test('monthly counts respect workspace, module visibility and unlimited plans', async () => {
  const { user, requests, data, read, creation } = fixture();
  await read().refresh();
  assert.deepEqual(requests, ['/workspace/records']);
  assert.equal(creation('enquiries').atLimit, true);
  assert.equal(creation('clients').atLimit, false);
  assert.equal(creation('quotations').meter, false);
  user.workspace = { id: 'second', planId: 'scale' };
  assert.equal(read().usage, null);
  data.limit = null;
  await read().refresh();
  assert.equal(creation('enquiries').atLimit, false);
  user.workspace = null;
  await read().refresh();
  assert.equal(read().usage, null);
  assert.equal(requests.length, 2);
});

test('creation at the cap rechecks current usage before showing the upgrade dialog', async () => {
  const { data, upgrades, read, creation } = fixture();
  await read().refresh();
  let opens = 0;
  const add = () => { opens++; };
  await creation('enquiries').guard(add)();
  assert.deepEqual(upgrades, [{ key: 'records', module: 'enquiries', used: 20, resetsAt: data.resetsAt, timeZone: data.timeZone }]);
  assert.equal(opens, 0);
  data.used.enquiries = 0;
  await creation('enquiries').guard(add)();
  assert.equal(opens, 1);
  data.used.enquiries = 20;
  await read().refresh();
  data.unavailable = true;
  await creation('enquiries').guard(add)();
  assert.equal(opens, 2);
  assert.equal(read().usage, null);
  assert.ok(read().error);
});

test('monthly project caps use the module allowance even when enquiries still have room', async () => {
  const { data, upgrades, read, creation } = fixture();
  data.limits = { enquiries: 60, projects: 20 };
  data.used.projects = 20;
  await read().refresh();
  assert.equal(creation('enquiries').atLimit, false);
  assert.equal(creation('projects').atLimit, true);
  let opened = 0;
  await creation('projects').guard(() => { opened++; })();
  assert.equal(opened, 0);
  assert.equal(upgrades[0].module, 'projects');
  data.limits.projects = null;
  await read().refresh();
  assert.equal(creation('projects').atLimit, false);
});
