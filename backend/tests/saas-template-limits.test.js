const test = require('node:test');
const assert = require('node:assert/strict');
const { Types: { ObjectId } } = require('mongoose');

const production = count => ({
  studioName: 'Test', invoicePrefix: 'INV', quotationValidityDays: 14,
  productionDefaults: {
    defaultTemplateId: '',
    templates: Array.from({ length: count }, (_, i) => ({
      id: 't' + i, name: 'Checklist ' + i,
      stages: [{ title: 'Retouch', category: 'Photos', dueDays: 10, clientVisible: true }],
    })),
  },
});

test('the standalone studio keeps its existing production library size', () => {
  const { parseAdvancedSettings } = require('../utils/studioSettings');
  assert.equal(parseAdvancedSettings(production(20)).productionDefaults.templates.length, 20);
  assert.throws(() => parseAdvancedSettings(production(21)), /20 production templates/);
});

test('template quotas apply per library and studio, even across concurrent saves, recovery and downgrades', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'requires a disposable local replica set',
}, async t => {
  await require('./platformRegistry').startRegistry(t);
  require('../saas/tenantModels').installTenantModels();
  const { Workspace } = require('../saas/models');
  const { workspaceDatabase, runInWorkspace } = require('../saas/tenantContext');
  const QuoteTemplate = require('../models/QuoteTemplate');
  const Config = require('../models/StudioConfig');
  const quoteRoutes = require('../routes/quoteWorkflowRoutes');
  const studioRoutes = require('../routes/studioRoutes');
  const { inTransaction, mergeSnapshot } = require('../services/studioRecovery');
  const newStudio = () => {
    const id = new ObjectId();
    return Workspace.create({ _id: id, state: 'active', name: 'Test', slug: String(id), planId: 'starter',
      ownerAccountId: new ObjectId(), databaseName: workspaceDatabase(id), trialEndsAt: new Date(Date.now() + 86400000) });
  };
  async function save(router, method, path, body, params = {}) {
    const handler = router.stack.find(layer => layer.route?.path === path && layer.route.methods[method]).route.stack.at(-1).handle;
    const res = { statusCode: 200, status(value) { this.statusCode = value; return this; }, json(value) { this.data = value; } };
    await handler({ body, params, user: { role: 'admin', moduleAccess: null } }, res);
    if (![200, 201, 403, 409].includes(res.statusCode)) assert.fail(JSON.stringify(res.data));
    return res;
  }
  const template = { name: 'Portrait', title: 'Package', items: [{ title: 'Print', quantity: 1, unitPricePaise: 5000 }] };
  const saveQuote = () => save(quoteRoutes, 'post', '/quote-templates', template);
  const saveProduction = count => save(studioRoutes, 'put', '/settings', production(count));
  const active = () => QuoteTemplate.countDocuments({ archived: false });
  const config = async () => (await Config.findOne({ key: 'studio' }).lean()).productionDefaults.templates;
  const denied = feature => ({ code: 'PLAN_UPGRADE_REQUIRED', status: 403, feature });
  const a = await newStudio(), b = await newStudio();
  const plan = planId => Workspace.updateOne({ _id: a._id }, { $set: { planId } });
  await runInWorkspace(a, async () => {
    await QuoteTemplate.init();
    await Config.init();
    const requests = await Promise.all(Array.from({ length: 5 }, saveQuote));
    assert.equal(requests.filter(r => r.statusCode === 201).length, 2);
    for (const { data } of requests.filter(r => r.statusCode === 403)) {
      assert.equal(data.code, 'PLAN_UPGRADE_REQUIRED');
      assert.equal(data.feature, 'quoteTemplates');
      assert.equal(data.requiredPlan, 'studio');
    }
    assert.equal(await active(), 2);
    const id = String(requests.find(r => r.statusCode === 201).data._id);
    await save(quoteRoutes, 'delete', '/quote-templates/:id', {}, { id });
    assert.equal((await saveQuote()).statusCode, 201);
    await assert.rejects(QuoteTemplate.updateOne({ _id: id }, { $set: { archived: false } }), denied('quoteTemplates'));
    await assert.rejects(inTransaction(session => mergeSnapshot({
      format: 'teamalpha-business-records', version: 1,
      collections: { QuoteTemplate: [{ _id: String(new ObjectId()), name: 'From backup' }] },
    }, session, { QuoteTemplate })), denied('quoteTemplates'));
    assert.equal(await active(), 2);

    const original = await saveProduction(1);
    assert.equal(original.statusCode, 200);
    const add = index => Config.updateOne({ key: 'studio' }, {
      $push: { 'productionDefaults.templates': production(3).productionDefaults.templates[index] },
    });
    const updates = await Promise.allSettled([add(1), add(2)]);
    assert.equal(updates.filter(x => x.status === 'fulfilled').length, 1);
    assert.equal(updates.find(x => x.status === 'rejected').reason.feature, 'productionTemplates');
    const outdated = { ...production(1), updatedAt: original.data.updatedAt.toISOString() };
    assert.equal((await save(studioRoutes, 'put', '/settings', outdated)).statusCode, 409);
    const rejected = await saveProduction(3);
    assert.equal(rejected.statusCode, 403);
    assert.equal(rejected.data.feature, 'productionTemplates');
    assert.equal((await config()).length, 2);

    await plan('studio');
    await QuoteTemplate.insertMany(Array.from({ length: 8 }, () => ({ name: 'Copy' })));
    assert.equal((await saveQuote()).data.requiredPlan, 'scale');
    assert.equal((await saveProduction(10)).statusCode, 200);
    assert.equal((await saveProduction(11)).data.requiredPlan, 'scale');
    await plan('scale');
    assert.equal((await saveQuote()).statusCode, 201);
    assert.equal((await saveProduction(21)).statusCode, 200);

    await plan('starter');
    const edit = production(21);
    edit.productionDefaults.templates[0].name = 'Updated';
    assert.equal((await save(studioRoutes, 'put', '/settings', edit)).statusCode, 200);
    edit.productionDefaults.templates[0].id = 'new-id';
    assert.equal((await save(studioRoutes, 'put', '/settings', edit)).statusCode, 403);
    assert.equal((await config())[0].name, 'Updated');
    assert.equal((await config()).length, 21);
    const existing = await QuoteTemplate.findOne({ archived: false });
    assert.equal((await save(quoteRoutes, 'put', '/quote-templates/:id', { ...template, name: 'Changed' }, { id: String(existing._id) })).statusCode, 200);
    const blocked = await saveQuote();
    assert.equal(blocked.statusCode, 403);
    assert.equal(blocked.data.requiredPlan, 'scale');
    assert.equal(await active(), 11);
  });
  await runInWorkspace(b, async () => {
    assert.equal(await active(), 0);
    assert.equal((await saveQuote()).statusCode, 201);
    assert.equal((await saveProduction(2)).statusCode, 200);
  });
});
