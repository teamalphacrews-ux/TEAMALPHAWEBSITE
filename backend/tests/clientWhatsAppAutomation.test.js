const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac, randomUUID } = require('node:crypto');
const express = require('express');
const day = 86400000;

test('owner switches → original recipient → published quote → signed status and STOP', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Needs isolated MongoDB',
}, async t => {
  const settings = '/api/studio/settings/enquiry-form', hook = '/api/studio-whatsapp/webhook';
  const server = await require('../integration/supportFixture.cjs').fixture(t, ({ app }) => {
    const intake = require('../routes/enquiryForms');
    const access = require('../saas/access').createWorkspaceMiddleware();
    const gate = require('../services/studioArchiveGate').middleware();
    const workspace = require('../saas/publicTokens').createPublicWorkspaceMiddleware();
    app.use(hook, require('../routes/studioWhatsAppWebhook'));
    app.use(settings, express.json(), access, gate, intake.manage);
    app.use('/api/enquiry-forms', express.json(), access, workspace, gate, intake.publicForm);
    app.post('/api/leads/:id/whatsapp-permission', express.json(), access, gate, require('../middleware/auth'), require('../middleware/requireAdmin'), intake.recordPermission);
  });
  const { Workspace } = require('../saas/models');
  const { runInWorkspace } = require('../saas/tenantContext');
  const owner = await server.studio('Fictional studio', 'Anika');
  const studio = await Workspace.findByIdAndUpdate(owner.scope.workspaceId, { $set: { planId: 'scale' } }, { returnDocument: 'after' });
  const run = fn => runInWorkspace(studio, () => require('../services/studioArchiveGate').withShared(fn, { integrations: true }));
  const auth = { 'Content-Type':'application/json', Authorization:'Bearer ' + owner.session.token };
  const service = require('../services/clientDispatch');
  const Lead = require('../models/Lead'), Quote = require('../models/Quotation');
  const input = { name: 'Nila Fictional', email: 'client@example.test', phone: '+12025550102', contactConsent: true,
    whatsapp: true, eventType: 'Wedding', requestId: 'c'.repeat(32), whatsappScope: 'booking-v2' };
  async function send(path, body, status = 200, headers = auth) {
    const result = await fetch(server.base + path, { headers, method: !body ? 'GET' : path === settings ? 'PUT' : 'POST', body: body && JSON.stringify(body) });
    assert.equal(result.status, status, path);
    return result.json();
  }
  const origin = 'https://studio.example.test';
  const portal = 'https://couples.example.test';
  process.env.SAAS_ENABLED = 'true';
  process.env.SAAS_VERIFIED_CLIENT_PORTALS = JSON.stringify([[studio.id, portal]]);
  Object.assign(process.env, { FRONTEND_URL: origin, SAAS_WHATSAPP_APP_SECRET: randomUUID(),
    SAAS_WHATSAPP_VERIFY_TOKEN: randomUUID(), SAAS_STUDIO_CHANNELS: JSON.stringify({ [studio.id]: { whatsapp: {
      phoneNumberId: '1234567', businessAccountId: '6543210', version: 'v22.0', language: 'en_US',
      quote: 'quote', quoteReminder: 'follow_up', token: 'fake-whatsapp-provider-for-test',
    } } }) });
  const messaging = require('../services/workspaceChannels');
  const posts = [];
  const graph = async request => {
    if (request.path.endsWith('/phone_numbers')) return { data:[{id:'1234567', status: 'CONNECTED' }] };
    if (request.method === 'POST') {
      posts.push(request.body);
      return { messages: [{ id: 'wamid.outgoing' + posts.length }] };
    }
    return { data: [{ name: request.query.name, language: 'en_US', status: 'APPROVED', category: 'UTILITY',
      components: [{ type: 'BODY', text: 'From {{1}}. Quote {{2}}. View {{3}}. Reply STOP.' }] }] };
  };
  const submit = messaging.submitTemplate;
  t.mock.method(messaging, 'submitTemplate', (kind, to, params, _, config, hooks) =>
    submit(kind, to, params, graph, config, hooks));
  const inspect = messaging.inspectTemplates;
  t.mock.method(messaging, 'inspectTemplates', () => inspect(graph));
  const inspection = await send(settings + '/verify-whatsapp', {});
  assert.equal(inspection.templates.whatsappQuote, 'approved');
  assert.equal(inspection.templates.whatsappPayment, 'missing');
  assert.equal(posts.length,0);
  const first = await send(settings);
  assert.equal(first.channels.whatsappQuote, true);
  assert.equal(first.channels.whatsappReceipt, false);
  await send(settings, { ...first.form, whatsappReceipt:true }, 409);
  const { form } = await send(settings, { ...first.form, enabled: true, whatsappQuote: true, whatsappQuoteReminder: true });
  const path = '/api/enquiry-forms/' + form.path.split('/').pop();
  assert.equal((await send(path)).whatsapp, true);
  await send(path, input, 202, { 'Content-Type': 'application/json' });
  const lead = await run(() => Lead.findOne({ email: input.email }));
  assert.ok(lead.whatsappUpdatesAt);
  async function shared(record, documentNumber) {
    const quote = await run(() => Quote.create({ clientName: record.name, email: record.email, lead: record._id,
      title: 'Wedding', totalPaise: 15000000, expiryEnabled: false, remindersEnabled: true, documentNumber }));
    return send('/api/studio/quotations/' + quote.id + '/share', {});
  }
  const { token } = await shared(lead, 'Q-100');
  const tick = now => run(() => service.runClientUpdates(now));
  await Promise.all([tick(),tick()]);
  assert.equal(posts.length,1);
  assert.equal(posts[0].to,'12025550102');
  assert.equal(posts[0].template.components[0].parameters[2].text,portal + '/quote/' + token);
  const later = new Date(Date.now() + 2 * day);
  await tick(later); await tick(later);
  assert.deepEqual(posts.map(p => p.template.name), ['quote','follow_up']);
  const callback = async value => {
    const body = JSON.stringify({ object:'whatsapp_business_account', entry:[{ id:'6543210', changes:[{ field:'messages', value: {
      metadata:{phone_number_id:'1234567'}, messaging_product:'whatsapp', ...value,
    } }] }] });
    const signature = createHmac('sha256', process.env.SAAS_WHATSAPP_APP_SECRET).update(body).digest('hex');
    const response = await fetch(server.base + hook, { method:'POST', headers:{'content-type':'application/json','x-hub-signature-256':'sha256=' + signature}, body });
    assert.equal(response.status,200);
  };
  assert.deepEqual((await send(settings)).delivery, {}, 'provider submission alone is not a receipt');
  await callback({statuses:[{status:'delivered',recipient_id:'12025550102',id:'wamid.outgoing1', timestamp:String(Math.floor(Date.now()/1000))}]});
  const history = await send(settings);
  assert.equal(history.recent.find(v=>v.kind==='whatsappQuote').state,'delivered');
  assert.deepEqual(Object.keys(history.delivery), ['whatsappQuote']);
  assert.equal(history.delivery.whatsappQuote.state, 'delivered');
  assert.ok(Date.parse(history.delivery.whatsappQuote.at));
  const originalMapping = process.env.SAAS_STUDIO_CHANNELS;
  const remapped = JSON.parse(originalMapping);
  remapped[studio.id].whatsapp.quote = 'replacement';
  process.env.SAAS_STUDIO_CHANNELS = JSON.stringify(remapped);
  assert.deepEqual((await send(settings)).delivery, {}, 'a replacement template needs a fresh receipt');
  process.env.SAAS_STUDIO_CHANNELS = originalMapping;
  for (const secret of [token,input.email,'12025550102','wamid.outgoing','fake-whatsapp']) assert.ok(!JSON.stringify(history).includes(secret));
  await callback({messages:[{from:'12025550102',id:'wamid.received',type:'text',text:{body:'STOP'}}]});
  assert.ok((await run(() => Lead.findById(lead.id))).whatsappRevokedAt);
  // A second intake cannot silently bypass a number-wide STOP.
  await send(path, {...input,requestId:'d'.repeat(32),email:'another@example.test'},202);
  const blocked = await run(() => Lead.findOne({email:'another@example.test'}));
  assert.equal(blocked.whatsappConsentAt,undefined);
  const confirm = (lead,status,phone=lead.phone) => send('/api/leads/' + lead.id + '/whatsapp-permission',
    {phone,email:lead.email,confirmed:true,source:'written'},status);
  await confirm(blocked,409);
  const manual = await run(()=>Lead.create({name:'Example couple',email:'manual@example.test',phone:'+12025550103'}));
  await confirm(manual,409,'+12025550104');
  await confirm(manual,200);
  await shared(manual,'Q-101');
  const off = await send(settings,{...history.form,whatsappQuote:false,whatsappQuoteReminder:false});
  await new Promise(resolve=>setTimeout(resolve,5));
  await send(settings,{...off.form,whatsappQuote:true,whatsappQuoteReminder:true});
  await tick(); await tick(new Date(Date.now()+2*day));
  assert.equal(posts.length,2,'reenabling does not send previous issues');
  // A cached, narrower opt-in must not authorize private documents.
  await send(path,{...input,whatsappScope:undefined,requestId:'e'.repeat(32),email:'old@example.test',phone:'+12025550104'},202);
  const legacy=await run(()=>Lead.findOne({email:'old@example.test'}));
  assert.ok(!legacy.whatsappUpdatesAt);
  await shared(legacy,'Q-102');
  await tick();
  assert.equal(posts.length,2);
});
