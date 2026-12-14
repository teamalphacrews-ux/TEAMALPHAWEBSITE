import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import * as values from '../src/saas/workspaceValues.js';

const require = createRequire(import.meta.url);
const source = readFileSync(new URL('../src/saas/WorkspacePage.jsx', import.meta.url), 'utf8');
const { code } = transformSync(source, {
  loader: 'jsx', jsx: 'automatic', format: 'cjs', define: { 'import.meta.env.DEV': 'false' },
});
function find(node, predicate) {
  if (!node || typeof node !== 'object') return;
  if (predicate(node)) return node;
  for (const child of [node.props?.children].flat(Infinity)) {
    const found = find(child, predicate);
    if (found) return found;
  }
}

async function render({ role = 'owner', response = {}, status = 'trialing' } = {}) {
  const data = {
    role, members: [], workspace: { planId: 'studio', subscriptionStatus: 'trialing' },
    billing: { mode: 'test', configured: true },
    plans: [{ id: 'studio', name: 'Studio', currency: 'INR', monthlyAmount: 2500, configured: true }],
  };
  const opened = [], requests = [], successes = [], messages = [];
  class Checkout {
    constructor(options) { this.options = options; }
    on() {}
    open() { opened.push(this.options); }
  }
  const api = {
    ...values, loadRazorpayCheckout: async () => Checkout,
    saasRequest: async (path, options) => {
      requests.push({ path, body: options?.body });
      if (path === '/workspace') return data;
      if (path === '/billing/checkout') return {
        keyId: 'rzp_test_fixture', subscriptionId: 'sub_Fixture', mode: 'test', currency: 'INR', monthlyAmount: 2500, ...response,
      };
      if (path === '/billing/verify') return { status: 'verified', subscriptionStatus: status };
      throw new Error('Unexpected workspace request');
    },
  };
  const state = [];
  let index = 0, mounted = false;
  const hooks = {
    useState(initial) {
      const key = index++;
      if (!mounted) state[key] = typeof initial === 'function' ? initial() : initial;
      return [state[key], value => { state[key] = value; }];
    },
    useRef: current => ({ current }), useCallback: fn => fn, useEffect: fn => { if (!mounted) fn(); },
  };
  const imports = {
    react: hooks, 'react/jsx-runtime': require('react/jsx-runtime'), 'lucide-react': require('lucide-react'),
    'react-hot-toast': Object.assign(text => messages.push(text), { success: text => successes.push(text) }),
    'react-router-dom': { useSearchParams: () => [new URLSearchParams()] },
    '../context/AuthContext': { useAuth: () => ({ user: { workspace: data.workspace, email: 'owner@example.test' } }) },
    './api': api, './previewData': { createWorkspacePreview: () => ({}) },
    '../admin/components/operations/WorkspaceUI': {}, './release': {}, '../components/StudioProductBrand': {},
    './saas.css': {}, './studioTeamDesk.css': {},
  };
  const module = { exports: {} };
  runInNewContext(code, { module, exports: module.exports, require: name => imports[name], AbortController });
  const page = () => module.exports.default({ initialTab: 'subscription' });
  page();
  await new Promise(resolve => setImmediate(resolve));
  mounted = true; index = 0;
  const tree = page();
  assert.ok(find(tree, item => item.type === 'strong' && item.props.children === 'Razorpay test mode'));
  const action = find(tree, item => item.type === 'button' && item.props.children?.[0] === 'Test Studio');
  return { action: action.props, requests, opened, successes, messages };
}

test('owner test checkout uses the displayed terms, locks repeated taps and waits for activation', async () => {
  for (const status of ['trialing', 'active']) {
    const { action, requests, opened, successes, messages } = await render({ status });
    assert.equal(action.disabled, false);
    await Promise.all([action.onClick(), action.onClick()]);
    assert.equal(opened.length, 1);
    assert.equal(opened[0].key, 'rzp_test_fixture');
    assert.equal(opened[0].name, 'Studio X OS');
    assert.match(opened[0].description, /Test mode/);
    assert.deepEqual(JSON.parse(JSON.stringify(requests[1].body)), { planId: 'studio', mode: 'test', monthlyAmount: 2500 });
    const receipt = { razorpay_subscription_id: 'sub_Fixture', razorpay_payment_id: 'pay_Fixture', razorpay_signature: 'signed' };
    await opened[0].handler(receipt);
    assert.deepEqual(JSON.parse(JSON.stringify(requests[2])), { path: '/billing/verify', body: receipt });
    assert.equal(requests[3].path, '/workspace');
    if (status === 'active') assert.deepEqual(successes, ['Test subscription active']);
    else { assert.deepEqual(successes, []); assert.match(messages[0], /check activation/); }
  }
});

test('test checkout refuses live keys, changed mode, changed amount, changed currency and staff access', async () => {
  for (const response of [{ keyId: 'rzp_live_fixture' }, { mode: 'live' }, { monthlyAmount: 2600 }, { currency: 'USD' }]) {
    const { action, opened } = await render({ response });
    await action.onClick();
    assert.equal(opened.length, 0);
  }
  const { action, requests } = await render({ role: 'staff' });
  assert.equal(action.disabled, true);
  await action.onClick();
  assert.equal(requests.length, 1);
});
