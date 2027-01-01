const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { freeSelection, growthLimits } = require('../saas/growthPlans');
const { plans, ownerPlans, planLimits, accessStatus, accessFilter } = require('../saas/plans');
const { recordLimit, hasFeature } = require('../saas/entitlements');
const free = { planId: 'free', subscriptionStatus: 'free', state: 'active', planEdition: 'growth' };

test('new registrations require explicit consent and a server rollout, without changing any legacy catalog', async () => {
  const enabled = { SAAS_GROWTH_PLANS: 'true' };
  const original = plans({});
  assert.deepEqual(plans(enabled), original);
  assert.deepEqual(original.map(p => [p.id, p.seatLimit, p.recordLimit]), [
    ['starter', 1, 20], ['studio', 3, 60], ['scale', 20, null],
  ]);
  assert.equal(freeSelection(true, enabled), true);
  for (const missing of [undefined, false]) assert.equal(freeSelection(missing, enabled), false);
  for (const invalid of ['true', 1, null, {}, []]) assert.throws(() => freeSelection(invalid, enabled), { status: 400 });
  assert.throws(() => freeSelection(true, {}), { status: 400 });
  assert.equal(accessStatus(free, Date.parse('2099-01-01')), 'active');
  assert.equal(accessStatus({ ...free, state: 'suspended' }), 'suspended');
  for (const patch of [{ planEdition: undefined }, { subscriptionStatus: 'expired' }, { planId: 'starter' }])
    assert.equal(accessStatus({ ...free, ...patch }), 'read_only');
  assert.equal(hasFeature(free, 'paymentReminders'), false);
  assert.equal(hasFeature(free, 'quoteReminders'), false);
  assert.equal(hasFeature(free, 'team'), false);
  const billing = require('../saas/billing');
  await assert.rejects(billing.approvedPlan('free', {}, { providerId: 'plan_mock' }, { workspace: free }), { status: 400 });
  const active = { ...free, planId: 'starter', subscriptionStatus: 'active', razorpayPlanAmountPaise: 15000, razorpayPlanId: 'plan_original' };
  const catalog = ownerPlans(active, { status: 'active' }, {});
  assert.equal(catalog.some(p => p.id === 'free'), false);
  assert.equal(catalog[0].monthlyAmount, 150);
  assert.equal(catalog[0].seatLimit, 2);
});

test('growth limits are per module with no reduction below the paid catalog', () => {
  const catalog = plans({}, free);
  assert.deepEqual(catalog.map(p => [p.id, p.monthlyAmount, p.seatLimit, p.deviceLimit, p.recordLimits.enquiries, p.recordLimits.projects]), [
    ['free', 0, 1, 1, 60, 20], ['starter', 199, 2, 2, 100, 30], ['studio', 399, 10, 10, 300, 100], ['scale', 699, 30, 30, null, null],
  ]);
  for (const plan of catalog) {
    const workspace = { planId: plan.id, planEdition: 'growth' };
    const limits = growthLimits(workspace);
    assert.equal(planLimits(workspace).seatLimit, plan.seatLimit);
    assert.equal(planLimits(workspace).deviceLimit, plan.deviceLimit);
    assert.equal(limits.clients, limits.enquiries);
    assert.equal(limits.quotations, limits.enquiries);
    assert.equal(limits.invoices, limits.projects);
    for (const key of Object.keys(limits)) assert.equal(recordLimit(workspace, key), limits[key] ?? Infinity);
  }
  assert.equal(catalog[0].configured, false);
});

test('actual signup, setup, record writes, Smart Link routing and upgrades respect the isolated catalog', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'requires a disposable local replica set',
}, async t => {
  const mongoose = require('mongoose');
  const express = require('express');
  Object.assign(process.env, { SAAS_ENABLED: 'true', SAAS_SIGNUP_ENABLED: 'true',
    FRONTEND_URL: 'http://localhost', JWT_SECRET: randomUUID(), SAAS_GROWTH_PLANS: 'false' });
  require('../saas/tenantModels').installTenantModels(mongoose);
  const models = require('../saas/models');
  const { runInWorkspace } = require('../saas/tenantContext');
  const publicTokens = require('../saas/publicTokens');
  const app = express();
  app.use(express.json(), publicTokens.createPublicWorkspaceMiddleware({ Workspace: models.Workspace }),
    require('../saas/access').createWorkspaceMiddleware({ models }));
  app.use('/api/saas', require('../saas/routes'));
  app.use('/api/studio/settings/enquiry-form', require('../routes/enquiryForms').manage);
  app.use('/api/quotes', require('../routes/publicQuoteRoutes'), require('../routes/publicProjectRoutes'));
  await require('./platformRegistry').startRegistry(t);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const api = async (path, method = 'GET', body, token) => {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
      method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: body && JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  };
  const user = { firstName: 'Fictional', lastName: 'Owner', email: 'free@example.test', password: 'fictional-fixture-only', studioName: 'Test Studio' };
  assert.equal((await api('saas/config')).data.freePlanAvailable, undefined);
  assert.equal((await api('saas/signup', 'POST', { ...user, freePlan: true })).status, 400);
  assert.equal(await models.Account.countDocuments(), 0);
  process.env.SAAS_GROWTH_PLANS = 'true';
  assert.equal((await api('saas/config')).data.freePlanAvailable, true);
  const legacy = await api('saas/signup', 'POST', { ...user, email: 'trial@example.test', planId: 'scale', planEdition: 'growth' });
  assert.equal(legacy.status, 201, legacy.data.msg);
  assert.equal(legacy.data.user.workspace.planId, 'starter');
  assert.equal(legacy.data.user.workspace.planEdition, undefined);
  assert.equal(legacy.data.user.workspace.subscriptionStatus, 'trialing');
  assert.ok(Date.parse(legacy.data.user.workspace.trialEndsAt) > Date.now());
  const response = await api('saas/signup', 'POST', { ...user, freePlan: true });
  assert.equal(response.status, 201, response.data.msg);
  const { token, user: { workspace } } = response.data;
  assert.equal(workspace.planId, 'free');
  assert.equal(workspace.planEdition, 'growth');
  assert.equal(workspace.trialEndsAt, undefined);
  process.env.SAAS_GROWTH_PLANS = 'false';
  for (const step of [1, 2]) assert.equal((await api('saas/setup', 'PATCH', { step, details: {} }, token)).status, 200);
  assert.equal((await api('saas/setup/complete', 'POST', { details: {} }, token)).status, 200);
  const registry = await models.Workspace.findById(workspace.id);
  assert.ok(await models.Workspace.exists({ _id: registry._id, $or: accessFilter() }));
  assert.equal(registry.razorpaySubscriptionId, undefined);
  const view = await api('saas/workspace', 'GET', undefined, token);
  assert.equal(view.data.seats.limit, 1);
  assert.equal(view.data.billing.checkout, undefined);
  assert.equal(view.data.plans[0].id, 'free');
  const list = () => api('saas/workspaces', 'GET', undefined, token);
  const createAdditional = values => api('saas/workspaces', 'POST', { studioName: 'Additional example', ...values }, token);
  assert.equal((await list()).data.freePlanAvailable, undefined);
  assert.equal((await createAdditional({ freePlan: true })).status, 400);
  assert.equal((await list()).data.workspaces.length, 1);
  process.env.SAAS_GROWTH_PLANS = 'true';
  assert.equal((await list()).data.freePlanAvailable, true);
  const additional = await createAdditional({ freePlan: true });
  assert.equal(additional.status, 201);
  assert.equal(additional.data.user.workspace.subscriptionStatus, 'free');
  assert.notEqual(additional.data.user.workspace.id, workspace.id);
  const regular = await createAdditional({ planEdition: 'growth', planId: 'free' });
  assert.equal(regular.status, 201);
  assert.equal(regular.data.user.workspace.subscriptionStatus, 'trialing');
  assert.equal(regular.data.user.workspace.planEdition, undefined);
  const summary = await require('../saas/platformAccess').summary(String(registry.ownerAccountId));
  assert.equal(summary.find(s => s.workspaceId === workspace.id).planEdition, 'growth');
  assert.equal(summary.find(s => s.workspaceId === regular.data.user.workspace.id).planEdition, undefined);
  process.env.SAAS_GROWTH_PLANS = 'false';
  const invite = email => api('saas/invitations', 'POST', { email, role: 'staff' }, token);
  assert.equal((await invite('blocked@example.test')).status, 409);
  const settings = 'studio/settings/enquiry-form';
  const { data } = await api(settings, 'GET', undefined, token);
  assert.equal(data.channels.emailReply, false);
  assert.ok(Object.keys(require('../utils/whatsappRules').rules).every(k => data.channels[k] === false));
  assert.equal((await api(settings, 'PUT', { ...data.form, whatsappReply: true }, token)).status, 409);
  assert.equal((await api(settings, 'PUT', { ...data.form, enabled: true }, token)).status, 200);
  await runInWorkspace(registry, async () => {
    const { queueReplies } = require('../services/clientDispatch');
    await queueReplies({ form: { emailReply: true, whatsappReply: true }, lead: { formEmailKey: 'fake' } });
    assert.equal(await require('../models/ClientDispatch').countDocuments(), 0);
    await require('../services/studioAutomation').runStudioAutomation();
    const mail = require('../services/studioMailer');
    const ready = t.mock.method(mail, 'mailerReady', () => true);
    assert.equal(await require('../services/quoteWorkflow').queueConfirmation({}), 'unavailable');
    assert.equal(ready.mock.callCount(), 0);
    ready.mock.restore();
    const share = publicTokens.createShareToken();
    const quote = await require('../models/Quotation').create({
      clientName: 'Fictional', email: 'fictional@example.test', title: 'Sample quotation',
      shareTokenHash: require('../utils/quoteLifecycle').tokenHash(share), status: 'Sent',
      emailConfirmationStatus: 'sent', expiryEnabled: false, subtotalPaise: 100, totalPaise: 100, taxPaise: 0,
      items: [{ title: 'Shoot', description: 'Shoot', quantity: 1, unitPricePaise: 100 }],
    });
    const quoteView = await api('quotes/' + share);
    assert.equal(quoteView.status, 200);
    assert.equal(quoteView.data.totalPaise, 100);
    const projectPath = 'quotes/' + share + '/project';
    assert.equal((await api(projectPath)).status, 404);
    await require('../models/Quotation').updateOne({ _id: quote._id }, { $set: { status: 'Accepted', acceptedAt: new Date() } });
    const projectView = await api(projectPath);
    assert.equal(projectView.status, 200);
    assert.equal(projectView.data.invoice.state, 'preparing');
    const Lead = require('../models/Lead'), Project = require('../models/StudioProject');
    const lead = { name: 'Fictional', email: 'person@example.test' };
    const project = { name: 'Test project', contactId: new mongoose.Types.ObjectId() };
    await Lead.insertMany(Array.from({ length: 59 }, () => ({ ...lead })));
    const results = await Promise.allSettled([Lead.create(lead), Lead.create(lead)]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    await assert.rejects(Lead.create(lead), { status: 403, module: 'enquiries', limit: 60 });
    await Project.insertMany(Array.from({ length: 20 }, () => ({ ...project })));
    await assert.rejects(Project.create(project), { status: 403, module: 'projects', limit: 20 });
    await Project.deleteOne({});
    await assert.rejects(Project.create(project), { status: 403, module: 'projects', limit: 20 });
    const usage = await api('saas/workspace/records', 'GET', undefined, token);
    assert.equal(usage.data.used.enquiries, 60);
    assert.equal(usage.data.used.projects, 20);
    assert.deepEqual(usage.data.limits, growthLimits(free));
    // Fixture-only change to exercise the paid edition's metering without a provider.
    await models.Workspace.updateOne({ _id: registry._id }, { $set: { planId: 'starter', seatLimit: 2, subscriptionStatus: 'active' } });
    await Lead.insertMany(Array.from({ length: 40 }, () => ({ ...lead })));
    await Project.insertMany(Array.from({ length: 10 }, () => ({ ...project })));
    await assert.rejects(Lead.create(lead), { status: 403, module: 'enquiries', limit: 100 });
    await assert.rejects(Project.create(project), { status: 403, module: 'projects', limit: 30 });
  });
  assert.equal((await invite('second@example.test')).status, 201);
  assert.equal((await invite('third@example.test')).status, 409);
  await runInWorkspace(registry, async () => {
    const Lead = require('../models/Lead'), Project = require('../models/StudioProject');
    const lead = { name: 'Fictional', email: 'sample@example.test' };
    const project = { name: 'New project', contactId: new mongoose.Types.ObjectId() };
    await models.Workspace.updateOne({ _id: registry._id }, { $set: { planId: 'studio', seatLimit: 10 } });
    await Lead.insertMany(Array.from({ length: 200 }, () => ({ ...lead })));
    await Project.insertMany(Array.from({ length: 70 }, () => ({ ...project })));
    await assert.rejects(Lead.create(lead), { status: 403, module: 'enquiries', limit: 300 });
    await assert.rejects(Project.create(project), { status: 403, module: 'projects', limit: 100 });
    await models.Workspace.updateOne({ _id: registry._id }, { $set: { planId: 'scale', seatLimit: 30 } });
    await Lead.create(lead);
    await Project.create(project);
  });
  assert.equal((await api('saas/workspace', 'GET', undefined, token)).data.seats.limit, 30);
});
