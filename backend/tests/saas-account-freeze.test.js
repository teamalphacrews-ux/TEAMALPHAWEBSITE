const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const jwt = require('jsonwebtoken');
const { createWorkspaceMiddleware } = require('../saas/access');

test('freeze takes precedence over owner permissions, setup and all write exceptions', async () => {
  const env = { SAAS_ENABLED: 'true', JWT_SECRET: randomUUID() };
  const workspaceId = 'a'.repeat(24), accountId = 'b'.repeat(24), user = { id: 'c'.repeat(24) };
  // Token claims never determine whether an account is frozen.
  const token = jwt.sign({ workspaceId, accountId, user, frozen: false }, env.JWT_SECRET);
  const workspace = { _id: workspaceId, databaseName: 'studio_' + workspaceId,
    state: 'active', subscriptionStatus: 'active', planId: 'scale' };
  const account = { _id: accountId, state: 'active', frozen: true };
  const models = {
    Account: { findOne: async filter => account.state === filter.state ? account : null },
    Workspace: { findOne: async () => workspace },
    Membership: { findOne: async () => ({ role: 'owner' }) },
  };
  const access = createWorkspaceMiddleware({ models, env });
  async function request(method, path) {
    const res = { status(code) { this.code = code; return this; }, json(data) { this.data = data; } };
    await access({ method, originalUrl: '/api/' + path, headers: { 'x-auth-token': token } }, res,
      () => { res.code = 200; });
    return res;
  }
  for (const [method, path] of [
    ['POST', 'saas/workspace/reset'], ['PATCH', 'saas/account'], ['POST', 'saas/account/delete'],
    ['POST', 'saas/workspaces'], ['POST', 'saas/invitations'], ['POST', 'saas/billing/checkout'],
    ['POST', 'team-chat/messages'], ['PATCH', 'team-chat/projects/' + 'd'.repeat(24)], ['DELETE', 'team-chat/messages/' + 'e'.repeat(24)],
    ['POST', 'saas/help/tickets'], ['PATCH', 'tasks/123'], ['DELETE', 'invoices/123'],
    ['PUT', 'auth/profile'], ['PATCH', 'studio/preferences'], ['POST', 'studio/devices'],
    ['POST', 'studio/security/sessions/revoke-all'], ['POST', 'studio/security/logout/revoke'],
    ['GET', 'calendar/sync-now?force=true'], ['HEAD', 'calendar/SYNC-NOW/'],
    ['POST', 'integrations/gmail/connect'], ['POST', 'calendar/connect'],
  ]) {
    const res = await request(method, path);
    assert.equal(res.code, 403, method + ' ' + path);
    assert.equal(res.data.code, 'ACCOUNT_FROZEN');
  }
  assert.equal((await request('GET', 'tasks')).code, 200);
  workspace.setupStep = 1;
  assert.equal((await request('PATCH', 'saas/setup')).code, 403);
  assert.equal((await request('GET', 'auth/me')).code, 200);
  for (const path of ['studio/security/logout', 'studio/security/activity', 'saas/workspaces/' + workspaceId + '/switch']) {
    assert.equal((await request('POST', path)).code, 200);
  }
  account.state = 'suspended';
  assert.equal((await request('GET', 'auth/me')).code, 401);
});

test('access transitions invalidate old tokens across studios without changing other accounts or sign-in methods', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'requires a disposable local replica set',
}, async t => {
  await require('./platformRegistry').startRegistry(t);
  Object.assign(process.env, { SAAS_ENABLED: 'true', JWT_SECRET: randomUUID(), FRONTEND_URL: 'http://localhost' });
  require('../saas/tenantModels').installTenantModels();
  const { Types: { ObjectId } } = require('mongoose');
  const { Account, Workspace, Membership } = require('../saas/models');
  const { runInWorkspace, workspaceDatabase } = require('../saas/tenantContext');
  const { activeCalendarOwner } = require('../saas/calendarConnection');
  const User = require('../models/User');
  const express = require('express');
  const app = express();
  app.use(express.json(), createWorkspaceMiddleware());
  app.use('/api/saas', require('../saas/routes'));
  app.use('/api/studio/security', require('../routes/studioSecurityRoutes'));
  app.use('/api/project-support', require('../routes/projectSupportRoutes'));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  async function api(path, token, body) {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
      method: body ? 'POST' : 'GET', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    });
    return { status: res.status, ...await res.json() };
  }
  const password = randomUUID(), passwordHash = await require('bcryptjs').hash(password, 4);
  const owner = await Account.create({ firstName: 'Test', email: 'owner@example.test', passwordHash });
  const other = await Account.create({ firstName: 'Other', email: 'other@example.test', passwordHash });
  async function add(workspace, account, role) {
    const user = await runInWorkspace(workspace, () => User.create({ firstName: account.firstName, email: account.email,
      password: randomUUID(), role: 'admin', studioOwner: role === 'owner' }));
    await Membership.create({ workspaceId: workspace._id, accountId: account._id, localUserId: user._id, role });
    return user;
  }
  async function studio() {
    const id = new ObjectId();
    return Workspace.create({ _id: id, name: 'Test', slug: String(id), state: 'active', planId: 'scale',
      databaseName: workspaceDatabase(id), ownerAccountId: owner._id, trialEndsAt: new Date(Date.now() + 86400000) });
  }
  const a = await studio(), b = await studio();
  const user = await add(a, owner, 'owner');
  await add(a, other, 'admin');
  await add(b, owner, 'owner');
  const login = (account, workspace = a) => api('saas/login', null, { email: account.email, password, workspaceId: workspace._id });
  const read = token => api('saas/workspaces', token);
  const change = (state, frozen) => Account.updateOne({ _id: owner._id },
    { $set: { state, frozen }, $inc: { credentialVersion: 1 } }, { runValidators: true });
  const one = await login(owner), two = await login(owner, b), independent = await login(other);
  assert.equal(one.user.frozen, false);
  assert.equal((await read(two.token)).status, 200);
  await change('active', true);
  for (const { token } of [one, two]) assert.equal((await read(token)).status, 401);
  const frozen = await login(owner);
  assert.equal(frozen.user.frozen, true);
  assert.equal((await read(frozen.token)).status, 200);
  assert.equal((await api('studio/security/activity', frozen.token, {})).status, 200);
  assert.equal((await api('saas/account/delete', frozen.token, {})).code, 'ACCOUNT_FROZEN');
  const quotation = new ObjectId();
  await runInWorkspace(a, async () => {
    await require('../models/Quotation').collection.insertOne({ _id: quotation, status: 'Accepted' });
    await require('../models/ProjectMessage').create({ quotation, requestId: randomUUID(), author: 'client', text: 'Test' });
  });
  const messages = token => api('project-support/' + quotation + '/messages', token);
  assert.equal((await messages(frozen.token)).clientUnread, 1);
  assert.equal((await messages(independent.token)).clientUnread, 0);
  const switched = await api('saas/workspaces/' + b._id + '/switch', frozen.token, {});
  assert.equal(switched.user.frozen, true);
  assert.equal((await api('saas/workspaces', switched.token, { studioName: 'Blocked' })).status, 403);
  assert.equal((await api('studio/security/logout', switched.token, {})).status, 200);
  assert.equal((await read(switched.token)).status, 401);
  await assert.rejects(require('../saas/service').provisionWorkspace(owner, 'Blocked'), { status: 403 });
  assert.equal(await Workspace.countDocuments(), 2);
  assert.equal(await activeCalendarOwner(a, user._id), true);
  assert.equal(await activeCalendarOwner(a, user._id, undefined, { connecting: true }), false);

  // Capture mail locally. Frozen users may sign in with a code, but neither
  // password recovery path may deliver a challenge or update credentials.
  const mail = [], email = owner.email;
  const options = { Account, send: async (_settings, _email, message) => mail.push(message),
    env: { SAAS_ENABLED: 'true', JWT_SECRET: randomUUID(), FRONTEND_URL: 'https://example.test',
      SAAS_RECOVERY_SMTP_HOST: 'mail.example.test', SAAS_RECOVERY_SMTP_USER: 'fixture',
      SAAS_RECOVERY_SMTP_PASS: randomUUID(), SAAS_RECOVERY_FROM: 'security@example.test' } };
  const accepted = { status(n) { assert.equal(n, 202); return this; }, json() {} };
  const codes = require('../saas/emailCode').createEmailCode(options);
  await require('../saas/passwordRecovery').createPasswordRecovery(options).request({ body: { email } }, accepted);
  await codes.request({ body: { email, purpose: 'recovery' } }, accepted);
  assert.equal(mail.length, 0);
  await codes.request({ body: { email, purpose: 'login' } }, accepted);
  const code = mail[0].text.match(/\b\d{6}\b/)[0];
  assert.equal((await codes.login({ body: { email, code } })).frozen, true);
  await change('suspended', false);
  assert.equal((await read(frozen.token)).status, 401);
  assert.equal((await login(owner)).status, 401);
  assert.equal((await read(independent.token)).status, 200);
  await change('active', false);
  assert.equal((await read(frozen.token)).status, 401);
  assert.equal((await login(owner)).user.frozen, false);
});
