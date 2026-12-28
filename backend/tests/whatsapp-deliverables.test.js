const test = require('node:test');
const assert = require('node:assert/strict');
const { markPublication, deliveryEvents } = require('../services/whatsappDeliverables');
const { fixture } = require('../integration/supportFixture.cjs');

const scan = async options => {
  const events = [];
  for await (const event of deliveryEvents(options)) events.push(event);
  return events;
};
test('only visible publication changes stamp a delivery, and standalone calls cannot produce WhatsApp links', async () => {
  const row = { isNew:true, lead:'sample', clientVisible:false, deliveryUrl:'https://files.example.test/album',
    productionStage:'Ready',isModified:fields => fields.includes(row.changed) };
  markPublication.call(row);
  assert.equal(row.deliveryPublishedAt,undefined);
  Object.assign(row, {isNew:false,clientVisible:true,changed:'clientVisible'});
  markPublication.call(row);
  assert.ok(row.deliveryPublishedAt instanceof Date);
  row.changed = 'assignee';
  const stamp = row.deliveryPublishedAt;
  markPublication.call(row);
  assert.equal(row.deliveryPublishedAt,stamp);
  row.productionStage = 'Editing';
  row.changed = 'productionStage';
  markPublication.call(row);
  assert.equal(row.deliveryPublishedAt,undefined);
  assert.deepEqual(await scan({since:new Date(1), origin:'https://studio.example.test'}),[]);
});

test('delivery updates revalidate the tenant, recipient, Smart Link, issued invoice and exact album version before dispatch', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Provide an isolated local MongoDB executable',
}, async t => {
  const f = await fixture(t, ({app}) => {
    const json = require('express').json();
    const gate = require('../services/studioArchiveGate');
    app.use('/api/quotes', json, require('../saas/publicTokens').createPublicWorkspaceMiddleware(),
      gate.middleware(),require('../routes/publicQuoteRoutes'));
    app.use('/api/tasks', json,require('../saas/access').createWorkspaceMiddleware(),
      gate.middleware(),require('../routes/taskRoutes'));
  });
  const a = await f.studio('Fictional Studio','Aditi');
  const { Workspace } = require('../saas/models');
  const workspace = await Workspace.findByIdAndUpdate(a.scope.workspaceId,{$set:{planId:'scale'}},{returnDocument:'after'});
  const origin = 'https://studio.example.test';
  Object.assign(process.env,{
    FRONTEND_URL:origin, SAAS_WHATSAPP_APP_SECRET:'test-application-secret', SAAS_WHATSAPP_VERIFY_TOKEN:'test-verification-token',
    SAAS_STUDIO_CHANNELS:JSON.stringify({ [workspace._id]:{ whatsapp:{
      token:'fake-access-token-for-mocked-provider',language:'en_US',version:'v22.0',phoneNumberId:'1234567',
      businessAccountId:'999999',delivery:'delivery_ready',deliveryReminder:'review_reminder',
    } } }),
  });
  const client = require('../services/clientDispatch');
  const sent = [];
  t.mock.method(require('../services/workspaceChannels'),'submitTemplate',async (kind,to,parameters,_graph,_config,hooks) => {
    if (!await hooks.authorize()) return { skipped:true };
    sent.push({kind,to,parameters});
    await hooks.accepted('fake-message-' + sent.length);
    return {submitted:true};
  });
  const { runInWorkspace } = require('../saas/tenantContext');
  const { withShared } = require('../services/studioArchiveGate');
  const { createShareToken } = require('../saas/publicTokens');
  const { tokenHash } = require('../utils/quoteLifecycle');
  const Contact = require('../models/StudioContact'), Project = require('../models/StudioProject');
  const Quote = require('../models/Quotation'), Invoice = require('../models/Invoice');
  const Task = require('../models/Task'), Lead = require('../models/Lead');
  const { projectView, saveMessage } = require('../services/clientProject');
  await runInWorkspace(workspace, () => withShared(async () => {
    const day = 86400000, since = new Date(Date.now() - 60000), earlier = new Date(+since - day);
    const phone = '+12025550123', email = 'client@example.test';
    const consent = (email,phone) => ({
      whatsappConsentAt:since,whatsappUpdatesAt:since,
      formPhoneKey:client.keyFor(phone.slice(1)),formEmailKey:client.keyFor(email),
    });
    const Form = require('../models/EnquiryForm');
    await Form.create({_id:'studio',enabled:true,whatsappDelivery:true,whatsappDeliveryReminder:true,
      whatsappSince:{whatsappDelivery:since,whatsappDeliveryReminder:since}});
    const contact = await Contact.create({ firstName:'Client',phone,email });
    const project = await Project.create({ name:'Unshared project name',contactId:contact._id,status:'Booked' });
    const target = { contactId:contact._id,studioProjectId:project._id };
    const lead = await Lead.create({ ...target,name:'Client',email,phone,status:'Converted' });
    const token = createShareToken();
    const quote = await Quote.create({ ...target,lead:lead._id,clientName:'Client',email,title:'Private quote',
      status:'Accepted',acceptedAt:earlier,sharedAt:earlier,shareToken:token,shareTokenHash:tokenHash(token) });
    const invoice = await Invoice.create({ ...target, leadId:lead._id, sourceQuotation:quote._id, sourceRevision:quote.revision,
      approvedAt:earlier,clientName:'Client',clientEmail:email,clientPhone:'+1 202 555 0123',
      invoiceDate:earlier,documentStatus:'Sent',status:'Paid',total:5000,advancePaid:5000 });
    project.leadId = lead._id;
    lead.quotationId = quote._id;
    quote.invoiceId = invoice._id;
    await Promise.all([project.save(),lead.save(),quote.save()]);
    const task = await Task.create({title:'Internal title',clientTitle:'Private album name',clientUpdate:'Private update',
      productionStage:'Ready',lead:lead._id,deliveryUrl:'https://files.example.test/login-key',
      clientVisible:false,deliveryType:'Album'});
    const events = (options={}) => scan({since,origin,...options});
    assert.deepEqual(await events(),[]);
    task.clientVisible = true;
    await task.save();
    const at = +task.deliveryPublishedAt;
    assert.ok(at > +since);
    const atAge = ms => new Date(at + ms);
    const reminder = () => events({now:atAge(2 * day)});
    const link = origin + '/quote/' + token + '#project-delivery';
    const [event] = await events();
    assert.equal(event.kind,'delivery');
    assert.equal(event.taskId,task.id);
    assert.equal(event.quoteId,quote.id);
    assert.equal(event.invoiceId,invoice.id);
    assert.equal(event.leadId,lead.id);
    assert.equal(event.contactId,contact.id);
    assert.equal(event.projectId,project.id);
    assert.equal(event.phone,phone);
    assert.equal(event.email,email);
    assert.deepEqual(event.parameters,['Album','Review requested',link]);
    assert.ok(!/Private|Internal|login-key/.test(JSON.stringify(event)));
    assert.equal(await event.validate(),true);
    assert.equal((await events())[0].key,event.key);
    assert.deepEqual(await events({since:atAge(0)}),[]);
    assert.deepEqual(await events({since:undefined}),[]);
    assert.deepEqual(await events({now:atAge(day)}),[]);
    assert.deepEqual(await events({now:atAge(day*3)}),[]);
    assert.deepEqual(await events({origin:'http://studio.example.test'}),[]);
    assert.deepEqual(await events({origin:'https://root:secret@studio.example.test'}),[]);
    assert.equal(await runInWorkspace(null,event.validate),false);
    const [followup] = await reminder();
    assert.equal(followup.kind,'deliveryReminder');
    assert.notEqual(followup.key,event.key);
    assert.deepEqual(followup.parameters,['Album','Review pending',link]);

    async function temporarily(model, id, field, value, restore) {
      await model.updateOne({_id:id},{$set:{[field]:value}},{timestamps:false});
      assert.deepEqual(await events(),[],field);
      assert.equal(await event.validate(),false,field);
      await model.updateOne({_id:id},{$set:{[field]:restore}},{timestamps:false});
      assert.equal(await event.validate(),true,field);
    }
    await Task.updateOne({_id:task.id},{$set:{deliveryUrl:'https://files.example.test/changed'}},{timestamps:false});
    assert.equal(await event.validate(),false);
    await Task.updateOne({_id:task.id},{$set:{deliveryUrl:task.deliveryUrl}},{timestamps:false});
    await temporarily(Task,task.id,'deliveryUrl','https://127.0.0.1/album',task.deliveryUrl);
    await temporarily(Task,task.id,'deliveryUrl','https://user:pass@files.example.test/',task.deliveryUrl);
    await temporarily(Task,task.id,'clientVisible',false,true);
    await temporarily(Task,task.id,'productionStage','Editing','Ready');
    await temporarily(Project,project.id,'status','Archived','Booked');
    await temporarily(Contact,contact.id,'archived',true,false);
    await temporarily(Contact,contact.id,'phone','+12025550142',phone);
    await temporarily(Lead,lead.id,'status','Archived','Converted');
    await temporarily(Lead,lead.id,'quotationId',invoice.id,quote.id);
    await temporarily(Quote,quote.id,'clientPhone','+12025550142','');
    await temporarily(Quote,quote.id,'email','other@example.test',email);
    await temporarily(Quote,quote.id,'clientLinkOptions.showDeliverables',false,true);
    await temporarily(Quote,quote.id,'linkExpiresAt',earlier,null);
    await temporarily(Quote,quote.id,'linkRevokedAt',earlier,null);
    await temporarily(Quote,quote.id,'shareTokenHash','0'.repeat(64),tokenHash(token));
    await temporarily(Quote,quote.id,'shareToken','0'.repeat(24)+token.slice(24),token);
    await temporarily(Invoice,invoice.id,'documentStatus','Draft','Sent');
    await temporarily(Invoice,invoice.id,'status','Cancelled','Paid');
    await temporarily(Invoice,invoice.id,'leadId',invoice.id,lead.id);
    await temporarily(Invoice,invoice.id,'clientEmail','else@example.test',email);
    await temporarily(Invoice,invoice.id,'clientPhone','+12025550142',phone);
    await temporarily(Invoice,invoice.id,'approvedAt',atAge(day),earlier);
    await temporarily(Invoice,invoice.id,'linkExpiresAt',earlier,null);
    await temporarily(Invoice,invoice.id,'linkRevokedAt',earlier,null);
    await Quote.updateOne({_id:quote.id},{$set:{'clientLinkOptions.allowChat':false}});
    assert.deepEqual(await reminder(),[]);
    assert.equal((await events())[0].parameters[1],'Ready to view');
    await Quote.updateOne({_id:quote.id},{$set:{'clientLinkOptions.allowChat':true}});
    // The scan only nominates a delivery. The central sender independently
    // checks the named client's original opt-in and per-rule activation dates.
    await client.runClientUpdates(atAge(100));
    assert.equal(sent.length,0);
    await Lead.updateOne({_id:lead.id},{$set:{...consent(email,phone),whatsappUpdatesAt:atAge(1)}});
    await client.runClientUpdates(atAge(120));
    assert.equal(sent.length,0,'No alerts about pre-consent publications');
    await Lead.updateOne({_id:lead.id},{$set:consent(email,phone)});
    await Form.updateOne({_id:'studio'},{$set:{'whatsappSince.whatsappDelivery':atAge(10)}});
    await client.runClientUpdates(atAge(150));
    assert.equal(sent.length,0,'The active reminder switch cannot backfill older update events');
    await Form.updateOne({_id:'studio'},{$set:{'whatsappSince.whatsappDelivery':since}});
    await client.runClientUpdates(atAge(200));
    await client.runClientUpdates(atAge(300));
    assert.equal(sent.length,1);
    assert.equal(sent[0].kind,'delivery');
    assert.equal(sent[0].to,phone.slice(1));
    assert.deepEqual(sent[0].parameters.slice(1),event.parameters);
    await client.runClientUpdates(atAge(day*2));
    await client.runClientUpdates(atAge(day*2+100));
    assert.equal(sent.length,2);
    assert.equal(sent[1].kind,'deliveryReminder');
    assert.deepEqual(sent[1].parameters.slice(1),followup.parameters);
    const logs = await require('../models/ClientDispatch').find({task:task._id}).lean();
    assert.equal(logs.filter(log => log.state === 'submitted').length,2);
    assert.ok(!JSON.stringify(logs).includes(token));
    const version = async () => (await projectView(quote)).production.deliveries[0].reviewVersion;
    const original = await version();
    await saveMessage(quote,'client',{requestId:'review-request-000001',
      albumReview:{version:original,decision:'changes',notes:'Please revise page 4.'}});
    assert.deepEqual(await events(),[]);
    assert.equal(await followup.validate(),false);
    task.title = 'Revised internal title';
    await task.save();
    assert.equal(+task.deliveryPublishedAt,at);
    assert.equal(await version(),original);
    assert.deepEqual(await reminder(),[]);

    task.deliveryUrl = 'https://files.example.test/revision2';
    await task.save();
    assert.notEqual((await events())[0].key,event.key);
    const revised = await version();
    assert.notEqual(revised,original);
    await saveMessage(quote,'client',{requestId:'review-request-000002',
      albumReview:{version:revised,decision:'approve',notes:''}});
    assert.deepEqual(await events({now:new Date(+task.deliveryPublishedAt+day*2)}),[]);
    task.deliveryType = 'Photos';
    task.productionStage = 'Delivered';
    task.status = 'completed';
    await task.save();
    assert.deepEqual((await events())[0].parameters,['Photos','Delivered',link]);
    assert.deepEqual(await events({now:new Date(+task.deliveryPublishedAt+day*2)}),[]);
    await Lead.updateOne({_id:lead.id},{$set:{whatsappRevokedAt:new Date()}});
    await client.runClientUpdates(new Date());
    assert.equal(sent.length,2);
    await Task.updateOne({_id:task.id},{$unset:{deliveryPublishedAt:1}});
    assert.deepEqual(await events(),[]);

    // Web enquiry without a separate contact or project. Exercise actual
    // acceptance, issue and publication routes instead of assigning statuses.
    const otherEmail = 'creator@example.test', otherPhone = '+12025550124';
    const enquiry = await Lead.create({name:'Creator',email:otherEmail,phone:otherPhone,...consent(otherEmail,otherPhone)});
    const otherToken = createShareToken();
    await Quote.create({ lead:enquiry._id,title:'Wedding',clientName:enquiry.name,email:otherEmail,documentNumber:'Q-402',
      status:'Sent',expiryEnabled:false,sharedAt:new Date(),shareToken:otherToken,shareTokenHash:tokenHash(otherToken),
      items:[{title:'Photography',quantity:1,unitPricePaise:500000}],subtotalPaise:500000,totalPaise:500000,
      discountValue:0,taxRateBps:0,taxPaise:0 });
    const post = async (path,body,auth=true) => {
      const response = await fetch(f.base + '/api/' + path,{
        method:'POST',body:JSON.stringify(body),headers:{'Content-Type':'application/json',
          ...(auth && {Authorization:'Bearer ' + a.session.token})},
      });
      const result = await response.json();
      assert.ok(response.ok,result.error || result.msg || response.statusText);
      return result;
    };
    await post('quotes/' + otherToken + '/accept',{revision:1,acceptedBy:'Creator',consent:true},false);
    const issued = await Invoice.findOne({leadId:enquiry.id});
    assert.equal(issued.clientPhone,otherPhone);
    await post('invoices/' + issued.id + '/approve',{editVersion:issued.editVersion});
    await post('tasks',{lead:enquiry.id,title:'Private title',deliveryType:'Photos',productionStage:'Ready',
      clientVisible:true,deliveryUrl:'https://files.example.test/portraits'});
    const [delivery] = await events();
    assert.equal(delivery.contactId,'');
    assert.equal(delivery.projectId,'');
    assert.equal(delivery.phone,otherPhone);
    await client.runClientUpdates(new Date());
    assert.equal(sent.length,3);
    assert.equal(sent[2].to,otherPhone.slice(1));
    assert.deepEqual(sent[2].parameters.slice(1),['Photos','Ready to view',origin+'/quote/'+otherToken+'#project-delivery']);
    await Invoice.updateOne({_id:issued.id},{$set:{contactId:contact.id}});
    assert.equal(await delivery.validate(),false);
  }, {integrations:true}));
});
