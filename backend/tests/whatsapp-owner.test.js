const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const express = require('express');
const { rules, byTemplate } = require('../utils/whatsappRules');

test('14 distinct schedules have provider definitions and their own private switches', () => {
  assert.equal(Object.keys(rules).length, 14);
  assert.equal(byTemplate.size, 14);
  for (const [key, rule] of Object.entries(rules)) {
    assert.equal(byTemplate.get(rule.template).key, key);
    assert.ok(Number.isInteger(rule.count) && rule.count > 0);
  }
});

test('verify all templates without sending, isolate owner alerts and require explicit booking consent', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Needs isolated MongoDB',
}, async t => {
  const settings = '/api/studio/settings/enquiry-form';
  const server = await require('../integration/supportFixture.cjs').fixture(t, ({ app }) => {
    const intake = require('../routes/enquiryForms');
    const access = require('../saas/access').createWorkspaceMiddleware();
    const gate = require('../services/studioArchiveGate').middleware();
    const workspace = require('../saas/publicTokens').createPublicWorkspaceMiddleware();
    app.use(settings, express.json(), access, gate, intake.manage);
    app.use('/api/enquiry-forms', express.json(), access, workspace, gate, intake.publicForm);
  });
  const { Workspace } = require('../saas/models');
  const owner = await server.studio('Fictional studio', 'Anika');
  const studio = await Workspace.findByIdAndUpdate(owner.scope.workspaceId, { $set: { planId: 'scale' } }, { new: true });
  const run = fn => require('../saas/tenantContext').runInWorkspace(studio,
    () => require('../services/studioArchiveGate').withShared(fn, { integrations: true }));
  const service = require('../services/clientDispatch');
  const Lead = require('../models/Lead');
  const channels = require('../services/workspaceChannels');
  const input = { name: 'Nila Fictional', email: 'client@example.test', phone: '+12025550102',
    contactConsent: true, whatsapp: false, eventType: 'Wedding', requestId: 'c'.repeat(32) };
  async function send(path, body, status = 200) {
    const headers = { 'Content-Type': 'application/json' };
    if (path.startsWith(settings)) headers.Authorization = 'Bearer ' + owner.session.token;
    const response = await fetch(server.base + path, { headers, method: !body ? 'GET' : path === settings ? 'PUT' : 'POST',
      body: body && JSON.stringify(body) });
    const data = await response.json();
    assert.equal(response.status, status, path + ' ' + (data.error || ''));
    return data;
  }
  const origin = 'https://studio.example.test';
  process.env.SAAS_ENABLED = 'true';
  process.env.SAAS_VERIFIED_CLIENT_PORTALS = JSON.stringify([[studio.id, 'https://couples.example.test']]);
  const mapping = Object.fromEntries([...byTemplate.keys()].map(name => [name, 'studio_' + name.toLowerCase()]));
  Object.assign(process.env, { FRONTEND_URL: origin, SAAS_WHATSAPP_APP_SECRET: randomUUID(),
    SAAS_WHATSAPP_VERIFY_TOKEN: randomUUID(), SAAS_STUDIO_CHANNELS: JSON.stringify({ [studio.id]: { whatsapp: {
      phoneNumberId: '1234567', businessAccountId: '6543210', version: 'v22.0', language: 'en_US',
      ...mapping, token: 'fake-whatsapp-provider-for-test',
    } } }) });
  const posts = [];
  const graph = async request => {
    if (request.path.endsWith('/phone_numbers')) return { data:[{id:'1234567', status: 'CONNECTED' }] };
    if (request.method === 'POST') {
      posts.push(request.body);
      return { messages: [{ id: 'wamid.outgoing' + posts.length }] };
    }
    const rule = Object.values(rules).find(row => mapping[row.template] === request.query.name);
    const text = Array.from({ length: rule.count }, (_,i) => '{{' + (i + 1) + '}}').join(' and ');
    return { data: [{ name: request.query.name, language: 'en_US', status: 'APPROVED', category: 'UTILITY',
      components: [{ type: 'BODY', text }] }] };
  };
  const { submitTemplate, inspectTemplates } = channels;
  t.mock.method(channels, 'submitTemplate', (kind, to, params, _, config, hooks) =>
    submitTemplate(kind, to, params, graph, config, hooks));
  t.mock.method(channels, 'inspectTemplates', () => inspectTemplates(graph));
  const inspection = await send(settings + '/verify-whatsapp', {});
  assert.deepEqual(inspection.templates, Object.fromEntries(Object.keys(rules).map(k => [k, 'approved'])));
  const first = await send(settings);
  for (const key of Object.keys(rules)) {
    assert.equal(first.form[key], false, key);
    assert.equal(first.channels[key], true, key);
  }
  assert.equal(posts.length, 0);
  const opt = { ...first.form, enabled: true, whatsappOwnerAlert: true };
  await send(settings, opt, 400);
  await send(settings, { ...opt, whatsappOwnerPhone:'12025550100', whatsappOwnerConsent:true },400);
  const { form } = await send(settings, { ...opt, whatsappOwnerPhone:'+12025550100', whatsappOwnerConsent:true });
  const path = '/api/enquiry-forms/' + form.path.split('/').pop();
  const publicView = await send(path);
  assert.equal(publicView.whatsapp, false);
  assert.ok(!JSON.stringify(publicView).includes('12025550100'));
  await send(path,input,202);
  await send(path,input,202);
  const tick = () => run(() => service.runReplies());
  await Promise.all([tick(),tick()]);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].to, '12025550100');
  assert.equal(posts[0].template.name, mapping.ownerAlert);
  for (const value of [input.name, input.phone.slice(1), input.email]) assert.ok(!JSON.stringify(posts).includes(value));
  assert.ok(posts[0].template.components[0].parameters[1].text.startsWith(origin + '/admin/crm?lead='));
  const next = await send(settings, { ...form, whatsappReply:true, whatsappWelcome:true });
  assert.equal((await send(path)).whatsapp,true);
  for (const version of [2,3]) {
    const data = { ...input, whatsapp:true, whatsappScope:'booking-v' + version, email:'client' + version + '@example.test',
      phone:'+1202555011' + version, requestId:String(version).repeat(32) };
    await send(path,data,202);
    const lead = await run(() => Lead.findOne({ email:data.email }));
    assert.ok(lead.whatsappUpdatesAt);
    assert.equal(!!lead.whatsappBookingAt, version === 3);
  }
  await send(settings, { ...next.form, whatsappOwnerPhone:'+12025550101' });
  await tick();
  assert.deepEqual(posts.map(row=>row.to).sort(), ['12025550100','12025550112','12025550113'],
    'old owner alerts cannot be redirected or replayed');
  assert.equal(posts.filter(row => row.template.name === mapping.acknowledgment).length, 2);
});
