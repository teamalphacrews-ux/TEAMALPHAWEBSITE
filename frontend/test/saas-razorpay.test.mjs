import * as planAccess from '../src/saas/planAccess.js';
import * as workspaceActions from '../src/utils/workspaceActions.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import * as signupIntent from '../src/saas/signupIntent.js';
import * as values from '../src/saas/workspaceValues.js';
import { PRODUCT_HELP_LINKS } from '../src/saas/productLinks.js';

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

async function render({ role = 'owner', frozen = false, response = {}, status = 'trialing', current = 'trialing', checkout, access = {} } = {}) {
  const data = {
    role, members: [], workspace: { planId: 'studio', subscriptionStatus: current, ...access },
    billing: { mode: 'test', configured: true, checkout },
    plans: signupIntent.STUDIO_PLANS.map(plan => ({ ...plan, configured: true })),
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
        keyId: 'rzp_test_fixture', subscriptionId: 'sub_Fixture', mode: 'test', currency: 'INR', monthlyAmount: 399, ...response,
      };
      if (path === '/billing/verify') {
        data.workspace.subscriptionStatus = status;
        data.billing.checkout = status === 'active' ? { status: 'active' } : { status: 'pending', planId: 'studio' };
        return { status: 'verified', subscriptionStatus: status };
      }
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
    '../context/AuthContext': { useAuth: () => ({ user: { frozen, workspace: data.workspace, email: 'owner@example.test' } }) },
    '../utils/workspaceActions': workspaceActions, './planAccess': planAccess, './PlanLock': {}, './MonthlyUsage': {}, './MemberPermissions': {}, './PlanHighlights': {}, './PlanEmblem': {},
    './signupIntent': signupIntent, './api': api, './previewData': { createWorkspacePreview: () => ({}) }, './productLinks': { PRODUCT_HELP_LINKS },
    '../admin/components/operations/WorkspaceUI': {}, './release': {}, '../components/StudioProductBrand': {},
    './saas.css': {}, './studioTeamDesk.css': {},
  };
  const module = { exports: {} };
  runInNewContext(code, { module, exports: module.exports, require: name => imports[name], AbortController });
  const page = () => module.exports.default({ initialTab: 'subscription' });
  page();
  await new Promise(resolve => setImmediate(resolve));
  mounted = true; index = 0;
  let tree = page();
  const rerender = () => { index = 0; tree = page(); };
  assert.ok(find(tree, item => item.type === 'strong' && item.props.children === 'Razorpay test mode'));
  const button = label => find(tree, item => item.type === 'button' && item.props.children?.[0] === label)?.props;
  const support = find(tree, item => item.type === 'a' && item.props.href === PRODUCT_HELP_LINKS.support);
  const accessNote = find(tree, item => item.type === 'p' && item.props.className === 'saas-help')?.props.children;
  return { tree, action: button('Test Studio X Plus'), requests, opened, successes, messages, button, support, rerender, accessNote };
}

test('the owner can distinguish assigned access from the paid subscription', async () => {
  const props = { current: 'active', access: { planId: 'scale' }, checkout: { status: 'active', billedPlanId: 'studio' } };
  const { tree, requests, action } = await render(props);
  const billedNote = item => item.type === 'p' && item.props.children === 'Your Razorpay subscription remains on Studio X Plus.';
  assert.ok(find(tree, billedNote));
  const badge = id => find(find(tree, item => item.props?.id === 'compare-' + id),
    item => item.props?.className === 'saas-plan-current')?.props.children;
  assert.equal(badge('scale'), 'Access');
  assert.equal(badge('studio'), 'Billed');
  assert.equal(action, undefined);
  assert.deepEqual(requests.map(item => item.path), ['/workspace']);
  assert.equal(find((await render({ ...props, role: 'staff' })).tree, billedNote), undefined);
});

test('extra access is shown independently of paid renewal and never initiates checkout', async () => {
  const paid = await render({ current: 'active', access: { queuedDays: 3 } });
  assert.match(paid.accessNote, /3 bonus days start when the paid subscription ends/);
  assert.equal(paid.action, undefined);
  assert.deepEqual(paid.requests.map(item => item.path), ['/workspace']);
  const bonusUntil = new Date(Date.now() + 86400000).toISOString();
  const extra = await render({ current: 'cancelled', access: { bonusUntil } });
  assert.equal(extra.accessNote, 'Complimentary access until ' + values.safeDate(bonusUntil) + '.');
  assert.equal(extra.action.disabled, false);
  assert.equal(extra.opened.length, 0);
});

test('active and unresolved owners get support before any checkout, including for other plans', async () => {
  for (const props of [
    { current: 'active' }, { current: 'past_due' }, { current: 'pending' },
    { checkout: { status: 'review' } }, { checkout: { status: 'preparing' } },
    { checkout: { status: 'pending', planId: 'removed-plan' } },
  ]) {
    const { support, action, button, requests } = await render(props);
    assert.ok(support);
    assert.equal(action, undefined);
    assert.equal(button('Test Studio X Pro'), undefined);
    assert.equal(button('Resume checkout'), undefined);
    assert.deepEqual(requests.map(item => item.path), ['/workspace']);
  }
  assert.equal((await render({ role: 'staff', current: 'active' })).support, undefined);
});

test('a pending plan can only resume that checkout', async () => {
  const { button, requests, opened } = await render({ checkout: { status: 'pending', planId: 'scale' }, response: { monthlyAmount: 699 } });
  assert.equal(button('Test Studio X Plus'), undefined);
  assert.equal(button('Test Studio X Pro'), undefined);
  const resume = button('Resume checkout');
  assert.equal(resume.disabled, false);
  await resume.onClick();
  assert.equal(requests[1].body.planId, 'scale');
  assert.equal(opened.length, 1);
  await opened[0].modal.ondismiss();
  assert.equal(requests[2].path, '/workspace');
});

test('owner test checkout uses the displayed terms, locks repeated taps and waits for activation', async () => {
  for (const status of ['trialing', 'active']) {
    const { action, requests, opened, successes, messages, rerender, button } = await render({ status });
    assert.equal(action.disabled, false);
    await Promise.all([action.onClick(), action.onClick()]);
    assert.equal(opened.length, 1);
    assert.equal(opened[0].key, 'rzp_test_fixture');
    assert.equal(opened[0].name, 'Studio X OS');
    assert.match(opened[0].description, /Test mode/);
    assert.deepEqual(JSON.parse(JSON.stringify(requests[1].body)), { planId: 'studio', mode: 'test', monthlyAmount: 399 });
    const receipt = { razorpay_subscription_id: 'sub_Fixture', razorpay_payment_id: 'pay_Fixture', razorpay_signature: 'signed' };
    await Promise.all([opened[0].handler(receipt), opened[0].handler(receipt)]);
    assert.equal(requests.length, 4);
    assert.deepEqual(JSON.parse(JSON.stringify(requests[2])), { path: '/billing/verify', body: receipt });
    assert.equal(requests[3].path, '/workspace');
    rerender();
    assert.equal(button('Resume checkout'), undefined);
    assert.equal(button('Test Studio X Pro'), undefined);
    if (status === 'active') assert.deepEqual(successes, ['Test subscription active']);
    else { assert.deepEqual(successes, []); assert.match(messages[0], /check activation/); }
  }
});

test('a callback for a different subscription never verifies or reopens checkout', async () => {
  const { action, opened, requests, rerender, button } = await render();
  await action.onClick();
  await opened[0].handler({ razorpay_subscription_id: 'sub_Other' });
  assert.deepEqual(requests.map(item => item.path), ['/workspace', '/billing/checkout']);
  rerender();
  assert.equal(button('Test Studio X Plus'), undefined);
  assert.equal(button('Test Studio X Pro'), undefined);
});

test('a frozen owner cannot open a new checkout', async () => {
  const { action, opened, requests } = await render({ frozen: true });
  assert.equal(action.disabled, true);
  await action.onClick();
  assert.equal(opened.length, 0);
  assert.equal(requests.length, 1);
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
