const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const crypto = require('node:crypto');
const { resolveSession, createWorkspaceMiddleware, requestAllowed } = require('../saas/access');
const { currentWorkspace } = require('../saas/tenantContext');
const { plans, planLimits, accessStatus } = require('../saas/plans');
const { validSignature, paymentSignature, refreshSubscription } = require('../saas/billing');
const wid = 'a'.repeat(24), accountId = 'b'.repeat(24), uid = 'c'.repeat(24);
const env = { SAAS_ENABLED: 'true', JWT_SECRET: 'isolated-saas-test-secret-only' };
const workspace = () => ({ _id: wid, planId: 'scale', databaseName: 'studio_' + wid, state: 'active', subscriptionStatus: 'trialing', trialEndsAt: new Date(Date.now() + 86400000) });
const token = extra => jwt.sign({ user: { id: uid, role: 'admin' }, workspaceId: wid, accountId, ...extra }, env.JWT_SECRET);
function registry({ role = 'staff', revoked = false, studio = workspace() } = {}) {
  return { Account: { findOne: async filter => filter._id === accountId ? { _id: accountId, state: 'active' } : null },
    Workspace: { findOne: async filter => filter._id === wid ? studio : null },
    Membership: { findOne: async filter => !revoked && filter.workspaceId === wid && filter.accountId === accountId && filter.localUserId === uid ? { role, localUserId: uid, state: 'active' } : null } };
}
function response() { return { code: 200, status(value) { this.code = value; return this; }, json(value) { this.body = value; return this; } }; }
test('workspace access revalidates membership and ignores client supplied studio selectors', async () => {
  const session = await resolveSession(token(), { models: registry(), env });
  assert.equal(session.membership.role, 'staff');
  await assert.rejects(resolveSession(token(), { models: registry({ revoked: true }), env }), error => error.status === 401);
  await assert.rejects(resolveSession(token({ workspaceId: 'd'.repeat(24) }), { models: registry(), env }), error => error.status === 401);
  await assert.rejects(resolveSession(token(), { models: registry(), env: { ...env, SAAS_ENABLED: 'false' } }), error => error.status === 401);
  let selected;
  await createWorkspaceMiddleware({ models: registry(), env })({ headers: { authorization: 'Bearer ' + token(), 'x-workspace-id': 'd'.repeat(24) }, originalUrl: '/api/calendar', method: 'GET' }, response(), () => { selected = currentWorkspace()._id; });
  assert.equal(selected, wid); assert.equal(currentWorkspace(), null);
});
test('role controls and expired trials protect writes while allowing renewal and reads', async () => {
  assert.equal(requestAllowed('staff', 'POST', '/api/finance'), false);
  assert.equal(requestAllowed('staff', 'GET', '/api/finance'), true);
  assert.equal(requestAllowed('staff', 'PATCH', '/api/tasks/123'), true);
  assert.equal(requestAllowed('staff', 'DELETE', '/api/calendar/123'), false);
  for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
    assert.equal(requestAllowed('staff', method, '/api/team-chat/messages'), true);
  }
  assert.equal(requestAllowed('staff', 'POST', '/api/team-chat-extra'), false);
  assert.equal(requestAllowed('staff', 'PUT', '/api/studio/settings'), false);
  const expired = { ...workspace(), trialEndsAt: new Date(0) };
  assert.equal(accessStatus(expired), 'read_only');
  const middleware = createWorkspaceMiddleware({ models: registry({ role: 'owner', studio: expired }), env });
  const res = response(); let continued = false;
  await middleware({ headers: { authorization: 'Bearer ' + token() }, method: 'POST', originalUrl: '/api/leads' }, res, () => { continued = true; });
  assert.equal(res.code, 402); assert.equal(continued, false);
  const chat = response();
  await middleware({ headers: { authorization: 'Bearer ' + token() }, method: 'POST', originalUrl: '/api/team-chat/messages' }, chat,
    () => assert.fail('expired workspace cannot write to team chat'));
  assert.equal(chat.code, 402);
  await middleware({ headers: { authorization: 'Bearer ' + token() }, method: 'POST', originalUrl: '/api/saas/billing/checkout' }, response(), () => { continued = true; });
  assert.equal(continued, true);
});
test('public smart links are independent of the viewer account and integrations fail closed', async () => {
  const middleware = createWorkspaceMiddleware({ models: registry(), env });
  let called = false;
  await middleware({ headers: { authorization: 'Bearer invalid' }, originalUrl: '/api/quotes/' + wid + '.' + 'f'.repeat(64), method: 'POST' }, response(), () => { called = true; });
  assert.equal(called, true);
  const res = response();
  await middleware({ headers: { authorization: 'Bearer ' + token() }, originalUrl: '/api/media', method: 'GET' }, res, () => assert.fail('Legacy integration credentials must not be inherited'));
  assert.equal(res.code, 409);
});
test('workspace integration access admits only tenant-scoped routes with the existing role and plan checks', async () => {
  async function request(method, path, options = { role: 'owner' }) {
    const res = response();
    const middleware = createWorkspaceMiddleware({ models: registry(options), env });
    let selected;
    await middleware({ headers: { authorization: 'Bearer ' + token() }, originalUrl: path, method }, res, () => { selected = currentWorkspace()._id; });
    return { status: res.code, selected };
  }
  for (const [method, path] of [
    ['GET', '/api/integrations/gmail/messages/abc_123?folder=inbox'],
    ['POST', '/api/integrations/gmail/connect'],
    ['GET', '/api/integrations/assistants/status'],
    ['POST', '/api/integrations/assistants/openai/draft'],
    ['DELETE', '/api/integrations/assistants/claude/connection'],
  ]) assert.deepEqual(await request(method, path), { status: 200, selected: wid });
  assert.equal((await request('GET', '/api/integrations/gmail/status', { role: 'admin' })).status, 200);
  assert.equal((await request('GET', '/api/integrations/gmail/status', { role: 'staff' })).status, 403);
  const expired = { role: 'owner', studio: { ...workspace(), trialEndsAt: new Date(0) } };
  assert.equal((await request('POST', '/api/integrations/assistants/openai/test', expired)).status, 402);
  for (const [method, path] of [
    ['GET', '/api/integrations/gmail/begin'],
    ['PUT', '/api/integrations/gmail/connect'],
    ['POST', '/api/integrations/assistants/openclaw/test'],
    ['GET', '/api/integrations/whatsapp/status'],
    ['GET', '/api/Integrations/drive-backups/status'],
  ]) assert.deepEqual(await request(method, path), { status: 409, selected: undefined });
});
test('public plans show their monthly prices and studio limits without enabling checkout', () => {
  assert.deepEqual(plans({}).map(p => [p.id, p.name, p.currency, p.monthlyAmount, p.seatLimit, p.deviceLimit, p.configured]), [
    ['starter', 'Studio X Starter', 'INR', 199, 1, 1, false],
    ['studio', 'Studio X Plus', 'INR', 399, 3, 6, false],
    ['scale', 'Studio X Pro', 'INR', 699, 20, 30, false],
  ]);
});
test('a lower custom seat limit is preserved on existing workspaces', () => {
  assert.deepEqual(planLimits({ planId: 'studio', seatLimit: 2 }), { seatLimit: 2, deviceLimit: 6 });
});

test('Razorpay signatures require the exact payment/subscription and reject malformed values', () => {
  const secret = 'test-only-secret', signature = crypto.createHmac('sha256', secret).update('pay_example|sub_example').digest('hex');
  assert.equal(paymentSignature('pay_example', 'sub_example', secret), signature);
  assert.equal(validSignature(signature, signature), true);
  assert.equal(validSignature(signature.slice(1), signature), false);
  assert.equal(validSignature(paymentSignature('pay_other', 'sub_example', secret), signature), false);
  assert.equal(validSignature('not-a-signature', signature), false);
});
test('billing refresh serializes provider reconciliation and refuses overlapping refreshes', async () => {
  const updates = [], model = { Workspace: { findOneAndUpdate: async () => null, updateOne: async (...args) => updates.push(args) } };
  await assert.rejects(refreshSubscription({ _id: wid }, 'sub_example', { models: model }), error => error.status === 409);
  assert.equal(updates.length, 0);
});

test('each plan needs matching monthly pricing and complete credentials before checkout', () => {
  for (const { id, monthlyAmount } of plans({})) {
    const key = id.toUpperCase();
    const credentials = {
      RAZORPAY_KEY_ID: 'rzp_test_example', RAZORPAY_KEY_SECRET: 'test-only',
      ['RAZORPAY_' + key + '_PLAN_ID']: 'plan_TEST', ['SAAS_' + key + '_MONTHLY_INR']: String(monthlyAmount),
    };
    assert.equal(plans(credentials).some(p => p.configured), false);
    credentials.RAZORPAY_WEBHOOK_SECRET = 'test-hook';
    assert.deepEqual(plans(credentials).filter(p => p.configured).map(p => p.id), [id]);
    for (const price of ['', 'bad', '0.50', '2.25', '1500', '9007199254740991']) {
      const plan = plans({ ...credentials, ['SAAS_' + key + '_MONTHLY_INR']: price }).find(p => p.id === id);
      assert.equal(plan.configured, false, price);
      assert.equal(plan.monthlyAmount, monthlyAmount, price);
    }
  }
});

test('advanced features use the current registry plan even with stale tokens or spoofed fields', async () => {
  const studio = workspace();
  const middleware = createWorkspaceMiddleware({ models: registry({ role: 'owner', studio }), env });
  const headers = { authorization: 'Bearer ' + token({ planId: 'scale' }) };
  const routes = [
    ['GET', '/finance/overview', 'financeReports'], ['HEAD', '/finance/Allocation/', 'financeReports'],
    ['GET', '/finance/monthly-performance?year=2026', 'monthlyAnalytics'],
    ['GET', '/notifications/history', 'activityHistory'],
    ['POST', '/integrations/assistants/openai/draft', 'aiDrafting'],
    ['POST', '/integrations/assistants/claude/test', 'aiDrafting'],
    ['POST', '/integrations/assistants/claude/connection', 'aiDrafting'],
    ['GET', '/integrations/assistants/status'], ['DELETE', '/integrations/assistants/openai/connection'],
    ['GET', '/finance/transactions'], ['GET', '/notifications'], ['POST', '/finance/expense'],
  ];
  for (studio.planId of ['starter', 'studio', 'scale', 'starter']) {
    for (const [method, route, feature] of routes) {
      const res = response();
      let continued = false;
      await middleware({ method, headers, originalUrl: '/api' + route, body: { planId: 'scale' } }, res, () => { continued = true; });
      if (feature && studio.planId !== 'scale') {
        assert.equal(continued, false, route);
        assert.equal(res.code, 403);
        assert.equal(res.body.code, 'PLAN_UPGRADE_REQUIRED');
        assert.equal(res.body.feature, feature);
      } else assert.equal(continued, true, route);
    }
  }
});

test('catalog and feature checks agree on monthly creation allowances, stored templates and tiers', () => {
  const { hasFeature, requirements } = require('../saas/entitlements');
  assert.deepEqual(plans({}).map(p => [p.id, p.recordLimit, p.templateLimit, p.enabledFeatures.length]), [
    ['starter', 20, 2, 0], ['studio', 60, 10, 6], ['scale', null, null, 12],
  ]);
  for (const [key, minimum] of Object.entries(requirements)) {
    assert.ok(hasFeature(null, key));
    assert.ok(!hasFeature({}, key));
    assert.equal(hasFeature({ planId: 'studio' }, key), minimum === 'studio');
  }
});
