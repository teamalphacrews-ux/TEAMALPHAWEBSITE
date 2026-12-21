import * as planAccess from '../src/saas/planAccess.js';
import * as workspaceActions from '../src/utils/workspaceActions.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import * as signupIntent from '../src/saas/signupIntent.js';
import * as renewalUpgrade from '../src/saas/renewalUpgrade.js';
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
  for (const child of [node.props?.children, node.props?.footer].flat(Infinity)) {
    const found = find(child, predicate);
    if (found) return found;
  }
}

const startsAt = Math.floor(Date.now() / 1000) + 86400;
async function render({ role = 'owner', frozen = false, response = {}, status = 'trialing', current = 'trialing', checkout, access = {},
  refreshStatus = 'processing', billing = {}, isPreview = false, quote = {}, upgradeStatus = 'processing', chargeConfirmed = false } = {}) {
  const data = {
    role, members: [], workspace: { id: 'fixture-workspace', planId: 'studio', subscriptionStatus: current, ...access },
    billing: { provider: 'razorpay', mode: 'test', configured: true, checkout, ...billing },
    plans: signupIntent.STUDIO_PLANS.map(plan => ({ ...plan, configured: true })),
  };
  const opened = [], requests = [], successes = [], messages = [];
  const session = { token: 'fixture-owner-session' };
  const terms = planId => ({
    planId, currentPlanId: data.workspace.planId, currency: 'INR', mode: 'test', startsAt, expiresAt: startsAt - 600,
    monthlyAmount: data.plans.find(plan => plan.id === planId).monthlyAmount,
  });
  class Checkout {
    constructor(options) { this.options = options; }
    on() {}
    open() { opened.push(this.options); }
  }
  const api = {
    ...values, loadRazorpayCheckout: async () => Checkout,
    saasRequest: async (path, options) => {
      assert.equal(options?.expectedToken, 'fixture-owner-session');
      requests.push({ path, body: options?.body });
      if (path === '/workspace') return structuredClone(data);
      if (path.startsWith('/billing/upgrade?planId=')) {
        const query = new URLSearchParams(path.split('?')[1]);
        const instant = query.get('timing') === 'now';
        return {
          ...terms(query.get('planId')),
          ...(instant ? { timing: 'now' } : {}),
          ...(instant && data.billing.upgrade?.instantReplacementAvailable ? { replaceScheduled: true } : {}),
          ...quote,
        };
      }
      if (path === '/billing/upgrade/status') return { status: 'verified', checkoutStatus: upgradeStatus };
      if (path === '/billing/upgrade') {
        const { planId, timing, replaceScheduled } = options.body;
        data.billing.upgrade = { planId, startsAt, status: 'pending', renewalStopped: true, timing };
        data.billing.upgradeEligible = false;
        return {
          ...terms(planId), timing, replaceScheduled, keyId: 'rzp_test_fixture', subscriptionId: 'sub_Upgrade', billingCycles: 120, ...response,
        };
      }
      if (path === '/billing/refresh') {
        if (refreshStatus === 'active' || refreshStatus === 'webhook') {
          data.workspace.subscriptionStatus = 'active';
          data.billing.checkout = { status: 'active' };
          if (refreshStatus === 'webhook') throw Object.assign(new Error('Checkout changed'), { status: 409 });
        } else if (refreshStatus === 'ended') delete data.billing.checkout;
        return { status: 'verified', subscriptionStatus: data.workspace.subscriptionStatus, checkoutStatus: refreshStatus };
      }
      if (path === '/billing/checkout') return {
        keyId: 'rzp_test_fixture', subscriptionId: 'sub_Fixture', mode: 'test', currency: 'INR', monthlyAmount: 399, billingCycles: 120, ...response,
      };
      if (path === '/billing/verify') {
        if (data.billing.upgrade) {
          if (chargeConfirmed && data.billing.upgrade.timing === 'now') {
            data.workspace.planId = data.billing.upgrade.planId;
            delete data.billing.upgrade;
          } else {
            data.billing.upgrade.status = 'authorized';
          }
          return { status: 'verified', subscriptionStatus: 'active' };
        }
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
    useRef(current) {
      const key = index++;
      if (!mounted) state[key] = { current };
      return state[key];
    },
    useCallback: fn => fn, useEffect: fn => { if (!mounted) fn(); },
  };
  const imports = {
    react: hooks, 'react/jsx-runtime': require('react/jsx-runtime'), 'lucide-react': require('lucide-react'),
    'react-hot-toast': Object.assign(text => messages.push(text), { success: text => successes.push(text) }),
    'react-router-dom': { useSearchParams: () => [new URLSearchParams()] },
    '../context/AuthContext': { useAuth: () => ({ token: 'fixture-owner-session', user: { frozen, isPreview, workspace: data.workspace, email: 'owner@example.test' } }) },
    './renewalUpgrade': renewalUpgrade,
    '../utils/workspaceActions': workspaceActions, './planAccess': planAccess, './PlanLock': {}, './MonthlyUsage': {}, './MemberPermissions': {}, './PlanHighlights': {}, './PlanEmblem': {},
    './signupIntent': signupIntent, './api': api, './previewData': { createWorkspacePreview: () => ({}) }, './productLinks': { PRODUCT_HELP_LINKS },
    '../admin/components/operations/WorkspaceUI': {}, './release': {}, '../components/StudioProductBrand': {},
    './saas.css': {}, './studioTeamDesk.css': {},
  };
  const module = { exports: {} };
  runInNewContext(code, { module, exports: module.exports, require: name => imports[name], AbortController, localStorage: { getItem: key => session[key] } });
  const page = () => module.exports.default({ initialTab: 'subscription' });
  page();
  await new Promise(resolve => setImmediate(resolve));
  mounted = true; index = 0;
  let tree = page();
  const rerender = () => { index = 0; tree = page(); };
  assert.ok(find(tree, item => item.type === 'strong' && item.props.children === 'Razorpay test mode'));
  const button = label => find(tree, item => item.type === 'button' && (item.props.children === label || item.props.children?.[0] === label))?.props;
  const support = find(tree, item => item.type === 'a' && item.props.href === PRODUCT_HELP_LINKS.support);
  const accessNote = find(tree, item => item.type === 'p' && item.props.className === 'saas-help')?.props.children;
  return { get tree() { return tree; }, session, data, action: button('Test Studio X Plus'), requests, opened, successes, messages, button, support, rerender, accessNote };
}

const paidStarter = { current: 'active', access: { planId: 'starter' }, checkout: { status: 'active' }, billing: { upgradeEligible: true } };

test('only eligible owners can review a higher plan, without starting a checkout or changing renewal', async () => {
  const starter = await render(paidStarter);
  assert.ok(starter.button('Upgrade to Pro now'));
  await starter.button('Upgrade to Plus now').onClick();
  starter.rerender();
  assert.ok(starter.button('Continue to payment'));
  assert.ok(find(starter.tree, node => node.props?.className === 'saas-upgrade-warning'));
  assert.ok(find(starter.tree, node => node.type === 'strong' && node.props.children.join?.('') === '₹399 due today'));
  assert.ok(find(starter.tree, node => node.type === 'strong' && node.props.children.join?.('') === '₹399 per month'));
  starter.button('Cancel').onClick();
  starter.rerender();
  assert.equal(starter.button('Continue to payment'), undefined);
  assert.deepEqual(starter.requests.map(r => r.path), ['/workspace', '/billing/upgrade?planId=studio&timing=now']);
  assert.equal(starter.requests[1].body, undefined);
  assert.equal(starter.opened.length, 0);
  const plus = await render({ ...paidStarter, access: { planId: 'studio' } });
  assert.ok(plus.button('Upgrade to Pro now'));
  assert.equal(plus.button('Upgrade to Plus now'), undefined);
  for (const override of [
    { frozen: true }, { role: 'staff' }, { role: 'admin' }, { isPreview: true }, { access: { planId: 'scale' } },
    { current: 'trialing' }, { current: 'past_due' }, { billing: {} }, { billing: { upgradeEligible: true, provider: 'other' } },
    { checkout: { status: 'active', billedPlanId: 'studio' } }, { checkout: { status: 'pending', planId: 'scale' } },
  ]) {
    const page = await render({ ...paidStarter, ...override });
    assert.equal(page.button('Upgrade to Plus now'), undefined);
    assert.equal(page.button('Upgrade to Pro now'), undefined);
    assert.deepEqual(page.requests.map(r => r.path), ['/workspace']);
  }
});

test('instant upgrade sends reviewed terms once, requests UPI alone and waits for the first monthly charge', async () => {
  const page = await render(paidStarter);
  const { button, rerender, requests, opened, successes, messages } = page;
  const quote = button('Upgrade to Pro now');
  await Promise.all([quote.onClick(), quote.onClick()]);
  rerender();
  const approve = button('Continue to payment');
  await Promise.all([approve.onClick(), approve.onClick()]);
  assert.equal(opened.length, 1);
  assert.deepEqual(requests.map(r => r.path), ['/workspace', '/billing/upgrade?planId=scale&timing=now', '/billing/upgrade']);
  assert.deepEqual({ ...requests[2].body }, { planId: 'scale', monthlyAmount: 699, mode: 'test', startsAt, acceptedRenewalChange: true, timing: 'now' });
  assert.equal(opened[0].subscription_id, 'sub_Upgrade');
  assert.deepEqual(opened[0].config.display, {
    blocks: { upiOnly: { name: 'UPI AutoPay', instruments: [{ method: 'upi' }] } },
    sequence: ['block.upiOnly'], preferences: { show_default_blocks: false },
  });
  const receipt = { razorpay_subscription_id: 'sub_Upgrade', razorpay_payment_id: 'pay_Mandate', razorpay_signature: 'signed' };
  await Promise.all([opened[0].handler(receipt), opened[0].handler(receipt)]);
  rerender();
  assert.deepEqual(requests.slice(3).map(r => r.path), ['/billing/verify', '/workspace']);
  assert.deepEqual({ ...requests[3].body }, receipt);
  assert.deepEqual(successes, []);
  assert.match(messages[0], /Payment confirmation is in progress/);
  assert.ok(find(page.tree, node => node.props?.children === 'Studio X Pro payment processing'));
  assert.equal(page.data.workspace.planId, 'starter');
  assert.equal(button('Upgrade to Plus now'), undefined);
  assert.equal(button('Resume upgrade'), undefined);
});

test('the instant upgrade appears active after the workspace confirms the new plan', async () => {
  const { button, rerender, opened, data, successes } = await render({ ...paidStarter, chargeConfirmed: true });
  await button('Upgrade to Plus now').onClick();
  rerender();
  await button('Continue to payment').onClick();
  assert.match(opened[0].description, /₹399 today and monthly/);
  await opened[0].handler({ razorpay_subscription_id: 'sub_Upgrade', razorpay_payment_id: 'pay_FirstMonth', razorpay_signature: 'signed' });
  assert.deepEqual(successes, ['Studio X Plus is active']);
  assert.equal(data.workspace.planId, 'studio');
  assert.equal(data.billing.upgrade, undefined);
});

test('stale session, date, mode, amount, timing or plan prevent opening an upgrade checkout', async () => {
  for (const quote of [
    { planId: 'scale' }, { currentPlanId: 'studio' }, { startsAt: 1 }, { expiresAt: 1 },
    { currency: 'USD' }, { mode: 'live' }, { monthlyAmount: 499 }, { expiresAt: undefined },
    { timing: undefined }, { replaceScheduled: true },
  ]) {
    const { button, rerender, requests } = await render({ ...paidStarter, quote });
    await button('Upgrade to Plus now').onClick();
    rerender();
    assert.equal(button('Continue to payment'), undefined);
    assert.equal(requests.length, 2);
  }
  for (const response of [
    { startsAt: startsAt + 1 }, { planId: 'scale' }, { currentPlanId: 'studio' }, { monthlyAmount: 199 },
    { expiresAt: startsAt - 1200 }, { timing: undefined }, { replaceScheduled: true }, null,
  ]) {
    const { button, rerender, requests, opened, session } = await render({ ...paidStarter, response });
    await button('Upgrade to Plus now').onClick();
    rerender();
    if (!response) session.token = 'another-session';
    await button('Continue to payment').onClick();
    assert.equal(opened.length, 0);
    assert.deepEqual(requests.slice(2).map(r => r.path), response ? ['/billing/upgrade', '/workspace'] : []);
  }
});

test('an unpaid scheduled upgrade is replaced only after reviewing the same target and accepting the change', async () => {
  const upgrade = { status: 'pending', startsAt, planId: 'studio', renewalStopped: true, instantReplacementAvailable: true };
  const page = await render({ ...paidStarter, billing: { upgrade } });
  const { button, rerender, requests, opened } = page;
  assert.equal(button('Upgrade to Pro now'), undefined);
  await button('Upgrade to Plus now').onClick();
  rerender();
  assert.ok(find(page.tree, node => node.type === 'p' && node.props.children.join?.('').includes('cancels your unpaid scheduled Plus upgrade')));
  assert.equal(opened.length, 0);
  button('Cancel').onClick();
  rerender();
  assert.deepEqual(requests.map(r => r.path), ['/workspace', '/billing/upgrade?planId=studio&timing=now']);
  await button('Upgrade to Plus now').onClick();
  rerender();
  await button('Continue to payment').onClick();
  assert.equal(opened.length, 1);
  assert.deepEqual({ ...requests.at(-1).body }, {
    planId: 'studio', monthlyAmount: 399, mode: 'test', startsAt, acceptedRenewalChange: true, timing: 'now', replaceScheduled: true,
  });
  await opened[0].modal.ondismiss();
  rerender();
  assert.equal(page.data.workspace.planId, 'starter');
  assert.ok(button('Check upgrade status'));

  const authorized = await render({ ...paidStarter, billing: { upgrade: { ...upgrade, planId: 'scale', status: 'authorized' } } });
  assert.equal(authorized.button('Upgrade to Plus now'), undefined);
  assert.equal(authorized.button('Upgrade to Pro now'), undefined);
  assert.ok(find(authorized.tree, node => node.props?.children === 'Studio X Pro upgrade scheduled'));
  assert.deepEqual(authorized.requests.map(r => r.path), ['/workspace']);

  const changed = await render({ ...paidStarter, billing: { upgrade }, quote: { replaceScheduled: undefined } });
  await changed.button('Upgrade to Plus now').onClick();
  changed.rerender();
  assert.equal(changed.button('Continue to payment'), undefined);
  assert.equal(changed.opened.length, 0);
});

test('an incomplete instant upgrade resumes only after a status check and keeps payment due immediately', async () => {
  const upgrade = { status: 'pending', startsAt, planId: 'studio', renewalStopped: true, timing: 'now' };
  const { button, rerender, requests, opened } = await render({ ...paidStarter, billing: { upgrade }, upgradeStatus: 'created' });
  assert.equal(button('Resume payment'), undefined);
  assert.equal(button('Upgrade to Plus now'), undefined);
  await button('Check upgrade status').onClick();
  rerender();
  assert.equal(button('Resume upgrade'), undefined);
  await button('Resume payment').onClick();
  rerender();
  await button('Continue to payment').onClick();
  assert.equal(requests[3].path, '/billing/upgrade?planId=studio&timing=now');
  assert.equal(requests[4].body.timing, 'now');
  assert.equal(requests[4].body.replaceScheduled, undefined);
  assert.equal(opened.length, 1);
});

test('resuming requires a fresh unpaid status for the same pending upgrade and another confirmation', async () => {
  const upgrade = { status: 'pending', startsAt, planId: 'studio', renewalStopped: true };
  for (const [change, upgradeStatus] of [
    [upgrade, 'processing'], [upgrade, 'ended'], [{ ...upgrade, status: 'authorized' }, 'created'],
    [{ ...upgrade, status: 'review' }, 'created'], [{ ...upgrade, status: 'preparing' }, 'created'],
    [{ ...upgrade, renewalStopped: false }, 'created'],
  ]) {
    const { button, rerender, opened } = await render({ ...paidStarter, billing: { upgrade: change }, upgradeStatus });
    await button('Check upgrade status').onClick();
    rerender();
    assert.equal(button('Resume upgrade'), undefined);
    assert.equal(button('Upgrade to Pro now'), undefined);
    assert.equal(opened.length, 0);
  }
  const { button, rerender, requests, opened } = await render({ ...paidStarter, billing: { upgrade }, upgradeStatus: 'created' });
  assert.equal(button('Resume upgrade'), undefined);
  const check = button('Check upgrade status');
  await Promise.all([check.onClick(), check.onClick()]);
  rerender();
  assert.deepEqual(requests.map(r => r.path), ['/workspace', '/billing/upgrade/status', '/workspace']);
  assert.deepEqual({ ...requests[1].body }, {});
  assert.equal(button('Upgrade to Pro now'), undefined);
  await button('Resume upgrade').onClick();
  rerender();
  assert.equal(opened.length, 0);
  await button('Resume UPI AutoPay').onClick();
  assert.equal(requests[3].path, '/billing/upgrade?planId=studio');
  assert.equal(requests[4].body.planId, 'studio');
  assert.equal(opened.length, 1);
  await opened[0].modal.ondismiss();
  rerender();
  assert.equal(button('Resume upgrade'), undefined);
  assert.ok(button('Check upgrade status'));
});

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

test('checking a pending subscription reports the provider result without reopening checkout', async () => {
  const checkout = { status: 'pending', planId: 'studio' };
  for (const refreshStatus of ['created', 'processing', 'active', 'webhook', 'ended']) {
    const { requests, opened, successes, messages, button, rerender } = await render({ checkout, refreshStatus });
    const check = button('Check status');
    assert.equal(check.disabled, false);
    await Promise.all([check.onClick(), check.onClick()]);
    rerender();
    assert.deepEqual(requests.map(r => r.path), ['/workspace', '/billing/refresh', '/workspace']);
    assert.deepEqual(JSON.parse(JSON.stringify(requests[1].body)), { mode: 'test', planId: 'studio' });
    assert.equal(opened.length, 0);
    assert.equal(Boolean(button('Resume checkout')), refreshStatus === 'created');
    assert.equal(Boolean(button('Test Studio X Pro')), refreshStatus === 'ended');
    assert.equal(Boolean(button('Check status')), ['created', 'processing'].includes(refreshStatus));
    const active = ['active', 'webhook'].includes(refreshStatus);
    assert.deepEqual(successes, active ? ['Test subscription active'] : []);
    if (!active) assert.match(messages[0], { created: /incomplete/, processing: /still processing/, ended: /ended/ }[refreshStatus]);
  }
  for (const props of [{ role: 'staff' }, { frozen: true }]) {
    const { button, requests } = await render({ ...props, checkout });
    assert.equal(button('Check status'), undefined);
    await button('Refresh').onClick();
    assert.deepEqual(requests.map(item => item.path), ['/workspace', '/workspace']);
  }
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
    else {
      assert.deepEqual(successes, []);
      assert.match(messages[0], /check activation/);
      await button('Check status').onClick();
      assert.equal(requests[4].path, '/billing/refresh');
      assert.equal(opened.length, 1);
    }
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

test('test checkout refuses live keys, changed mode, price, currency, duration and staff access', async () => {
  for (const response of [{ keyId: 'rzp_live_fixture' }, { mode: 'live' }, { monthlyAmount: 2600 }, { currency: 'USD' }, { billingCycles: 121 }]) {
    const { action, opened } = await render({ response });
    await action.onClick();
    assert.equal(opened.length, 0);
  }
  const { action, requests } = await render({ role: 'staff' });
  assert.equal(action.disabled, true);
  await action.onClick();
  assert.equal(requests.length, 1);
});
