const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const express = require('express');
const mongoose = require('mongoose');
const { search,lookup }=require('../saas/supportKnowledge');
const { operatorRouter,SupportArticle }=require('../saas/supportArticles');
const { SupportAudit,SupportIssue }=require('../saas/supportCore');
const { PlatformTicket }=require('../saas/platformSupport');

function member(role='owner',moduleAccess=null,workspace={}) {
  return {user:{role:'admin',moduleAccess,studioOwner:role==='owner'},saas:{
    membership:{role,state:'active'},workspace:{state:'active',subscriptionStatus:'active',planId:'starter',...workspace},
  }};
}
test('retrieval uses the reviewed route and handles synonyms, typos, and exact error codes',async()=>{
  const req=member();
  for(const [query,expected] of [
    ['How do I share a quote?','share-quote'],['send a quotation','share-quote'],
    ['shrae a quote','share-quote'],['Client paid but it still says pending','payment-pending'],
    ['My wedding gallery is stuck at 82%','gallery-stalled'],['missing button','permissions'],
    ['GMAIL_RECONNECT','email'],['WORKSPACE_UNCERTAIN_READERS','maintenance'],
  ])assert.equal((await search(req,{query}))[0]?.id,expected,query);
  assert.equal((await lookup(req,'share-quote')).path,'/admin/quotations');
  assert.deepEqual(await search(req,{code:'UNKNOWN_PROBLEM',query:'How to share a quote'}),[]);
  assert.deepEqual(await search(req,{query:'repair microwave'}),[]);
  assert.deepEqual(await search(req,{query:'client questions',code:'LIMIT_FILE_SIZE'}),[]);
});
test('team chat guidance respects its own grant and stays separate from client support and invitations',async()=>{
  const { shortcuts, modules, infer } = require('../saas/supportDecision');
  const teammate=member('staff',['teamChat']);
  const clientSupport=member('staff',['support','team']);
  const [question]=shortcuts(teammate,'team-chat');
  assert.ok(modules.has('team-chat'));
  assert.match(question,/Team chat/);
  assert.equal(shortcuts(clientSupport,'team-chat').includes(question),false);
  assert.deepEqual(infer('I can’t see Team chat',{}),{kind:'permission',module:'team-chat'});
  assert.equal(infer('I can’t see team invitations',{}).module,'team');
  assert.equal((await lookup(teammate,'team-chat')).path,'/admin/team-chat');
  assert.equal(await lookup(clientSupport,'team-chat'),null);
  assert.equal(await lookup(member('admin',['teamChat']),'project-chat'),null);
  assert.equal(await lookup(member('staff',['teamChat','projects']),'project-chat'),null);
  assert.equal((await search(member('admin',['teamChat','projects']),{query:'assign team in project chat'}))[0]?.id,'project-chat');
  assert.equal((await search(member(),{query:question}))[0]?.id,'team-chat');
  for (const query of [question,'direct message','schedule meeting']) {
    assert.equal((await search(teammate,{query}))[0]?.id,'team-chat',query);
  }
  assert.equal((await search(member(),{query:'client support chat'}))[0]?.id,'client-support');
});
test('mixed-case error lookup and invoice recovery obey the same access checks',async()=>{
  const editor=member('admin',['invoices']);
  for(const [value,id] of [
    ['invoice_edit_conflict','invoice-conflict'], ['InVoIcE_EdIt_ConFliCt','invoice-conflict'],
    ['accessNotConfigured','calendar-sync'], ['session-expired','signin-check'],
    ['calendar_in_use','calendar-connection'], ['balance_unavailable','payment-amount'],
    ['preview_expired','support-preview'], ['WORKSPACE_RESET_CLEANUP_PENDING','cleanup-status'],
  ]){
    const [article]=await search(member(),{code:value,query:'unrelated question'});
    assert.equal(article.id,id,value);
    assert.ok(article.codes.includes(value.toUpperCase()));
    assert.equal((await search(member(),{query:value}))[0]?.id,id);
  }
  const code='invoice_edit_conflict';
  const [article]=await search(editor,{query:'Save failed with '+code});
  assert.equal(article.path,'/admin/invoices');
  assert.match(article.answer,/Review latest invoice/);
  assert.match(article.checks.join(' '),/first copy the changes/);
  assert.equal((await search(member(),{code:'invalid_grant'}))[0].gap.length>0,true);
  assert.deepEqual(await search(editor,{code:'expired'}),[]);
  for(const req of [member('staff',['invoices']),member('admin',['calendar']),member('owner',null,{subscriptionStatus:'expired'})])
    assert.deepEqual(await search(req,{code}),[]);
  const result=await require('../saas/supportDecision').decide(editor,
    {module:'invoices',code,turns:[]},'My invoice did not save.',
    {ranker:()=>assert.fail('The known code must use exact retrieval.')});
  assert.equal(result.articleId,article.id);
  assert.equal(result.source,'guide');
});
test('search and saved article lookup both recheck role, module, workspace, setup and plan',async()=>{
  const query='How do I share a quote?';
  for(const req of [member('staff'),member('admin',['quotations']),member('owner',null,{subscriptionStatus:'expired'})]){
    assert.equal((await search(req,{query}))[0]?.id,'quote-access');
    assert.equal(await lookup(req,'share-quote'),null);
  }
  for(const req of [member('admin',[]),member('owner',null,{state:'suspended'}),member('owner',null,{setupStep:1}),member('owner',null,{planId:'unsupported'})]){
    assert.deepEqual(await search(req,{query}),[]);
    assert.equal(await lookup(req,'share-quote'),null);
  }
  assert.equal(await lookup(member('admin'),'reset-status'),null);
  assert.equal(await lookup(member('staff',['finance']),'finance'),null);
});

test('staff-only article workflow, concurrent review, withdrawal and aggregated suggestions',{
  skip:!process.env.STUDIO_AUDIT_MONGOD && 'Requires a disposable local Mongo replica set',
},async t=>{
  await require('./platformRegistry').startRegistry(t);
  await Promise.all([SupportArticle,SupportAudit,SupportIssue,PlatformTicket].map(m=>m.init()));
  const app=express();
  app.use(express.json(),(req,_res,next)=>{if(req.headers.authorization==='fixture')req.operator={actorId:'fixture'};next();},operatorRouter());
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const call=async(path='',body,expected=200,staff=true)=>{
    const r=await fetch('http://127.0.0.1:'+server.address().port+'/articles'+path,{
      method:body?'POST':'GET',headers:{authorization:staff?'fixture':'','content-type':'application/json'},body:JSON.stringify(body),
    });
    const data=await r.json();
    if(expected)assert.equal(r.status,expected,JSON.stringify(data));
    return {status:r.status,...data};
  };
  await call('',undefined,403,false);
  const fields={module:'calendar',title:'Locate a ceremony',answer:'Check the selected month.',source:'Calendar guide',checks:['Confirm the event date.']};
  await call('',fields,403,false);
  await call('',{...fields,answer:'Private person@example.test'},400);
  await call('',{...fields,source:'https://example.test'},400);
  await call('',{...fields,path:'/admin/data'},400);
  const {article:{id}}=await call('',fields);
  const act=(action,revision,expected)=>call('/'+id+'/'+action,{revision},expected);
  const find=async(req=member())=>(await search(req,{query:'ceremony'})).find(row=>row.id.startsWith('staff-'));
  assert.equal(await find(),undefined);
  await act('publish',1,409);
  const results=await Promise.all([act('review',1,0),act('review',1,0)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  assert.equal(await find(),undefined);
  await act('publish',2);
  const published=await find();
  assert.equal(published.answer,fields.answer);
  assert.equal(await lookup(member('admin',[]),published.id),null);
  await SupportArticle.updateOne({_id:id},{$set:{'live.release':'prior-release'}});
  assert.equal(await lookup(member(),published.id),null);
  await SupportArticle.updateOne({_id:id},{$set:{'live.release':require('../saas/supportCore').RELEASE}});
  await call('',{...fields,id,revision:3,module:'data'},409);
  await call('',{...fields,id,revision:3,answer:'Check the selected week.'});
  assert.equal((await find()).answer,fields.answer);
  await act('review',4);
  await act('publish',5);
  assert.equal((await find()).answer,'Check the selected week.');
  assert.equal(await lookup(member(),published.id),null);
  await act('rollback',6);
  assert.equal((await find()).answer,fields.answer);
  assert.equal((await act('rollback',7)).article.status,'withdrawn');
  assert.equal(await find(),undefined);
  assert.ok(await SupportAudit.exists({action:'article.publish',target:id,outcome:'completed'}));

  const resolved=async(status='resolved',mismatch=false,kind='guide')=>{
    const workspaceId=new mongoose.Types.ObjectId(),accountId=new mongoose.Types.ObjectId();
    const {_id:issueId}=await SupportIssue.create({workspaceId,accountId,module:'calendar',kind,firstKey:randomUUID()});
    await PlatformTicket.create({accountId,workspaceId:mismatch?new mongoose.Types.ObjectId():workspaceId,issueId,
      requestId:randomUUID(),subject:'Private subject',description:'Private ticket details',reply:'Private reply',status});
  };
  await Promise.all([resolved(),resolved(),resolved('open'),resolved('resolved',true),resolved('resolved',false,'permission'),resolved('resolved',false,'Private text')]);
  assert.deepEqual((await call()).suggestions,[]);
  await resolved();
  assert.deepEqual((await call()).suggestions,[{module:'calendar',count:3,title:'Common questions about calendar'}]);
});

test('everyday questions resolve to the reviewed workflow, even away from its page', async () => {
  const { decide } = require('../saas/supportDecision');
  const { createRanker } = require('../saas/supportAssistant');
  const req = member('owner', null, { planId: 'scale' });
  const options = { ranker: createRanker({ env: {} }), runTool: assert.fail };
  const examples = {
    'organize-menu': ['How do I reorder my menu?', 'Where is the Organise button?', 'Can I sort the tiles alphabetically?', 'Organize option not working'],
    'phone-dock': ['Can I move Finance to the bottom bar?', 'How do I change my start page?'],
    appearance: ['Can I switch to day mode?', 'How do I change my font size?', 'Enable Vision mode'],
    'alert-sounds': ['Why don’t I hear notifications?', 'How do I mute alerts at night?', 'Set quiet hours'],
    'recover-password': ['How do I reset my password?'],
    'payment-details': ['How do I add my UPI ID?', 'How to share my bank details?'],
    'tax-settings': ['Where can I enter GST details?', 'How can I change my tax?'],
    'invoice-review': ['How do I add an invoice?'],
    'invoice-receipt': ['How do I record a payment on an invoice?'],
    'booking-payment': ['Can I record a payment?', 'How do I record a booking payment?'],
    'gallery-link': ['Can I upload photos to my gallery?', 'I want to add photos to my gallery', 'Where do I upload photos for delivery?', 'How to upload my gallery?'],
    'support-ticket': ['Where is Help?', 'How do I contact support?'],
    'create-enquiry': ['How do I add a lead?'],
    'follow-up': ['Can I set an enquiry follow up?'],
    'create-contact': ['How do I add a client?'],
    'create-project': ['Convert my enquiry to a project'],
    'create-quote': ['How do I prepare a quote?', 'Can you help me create a new quotation?'],
    'quote-design': ['How do I change the cover on my quotation?'],
    'document-brand': ['How do I change the default logo?'],
    'email-sending': ['How do I send my quote by email?'],
    'invoice-design': ['How do I edit the invoice design?'],
    'quote-to-invoice': ['Can you help me create an invoice from an accepted quotation?'],
    'payment-schedule': ['How do I split an invoice into instalments?', 'Can I create a payment schedule?'],
    'client-view': ['What can clients see in a Smart Link?', 'How do I share a CSL?'],
    'ledger-entry': ['How do I record an expense?'],
    'new-event': ['How can I schedule a shoot?'],
    'connect-calendar': ['How do I connect Google Calendar?'],
    'team-chat': ['How do I schedule a meeting?'],
    'chat-members': ['How do I add someone to my Team chat channel?'],
    'chat-task': ['How do I assign a task in Team chat?'],
    'chat-call': ['How do I make a video call?'],
    'chat-file': ['How do I send a voice note?'],
    'team-invite': ['How do I invite a team member?'],
    'new-task': ['How do I assign a task?'],
    'publish-update': ['How do I publish a delivery link?'],
    'ai-draft': ['How do I draft a reply with AI?'],
  };
  for (const [id,questions] of Object.entries(examples)) {
    for (const question of questions) {
      const reply = await decide(req, { module: 'overview', turns: [] }, question, options);
      assert.equal(reply.articleId, id, question);
      assert.equal(reply.state, 'checked', question);
    }
  }
  for (const query of ['How do I order lunch?', 'How do I buy a camera?', 'Can I edit a photo?']) {
    assert.deepEqual(await search(req,{query}),[],query);
  }
});

test('guide topics, suggestions and semantic candidates follow account visibility', async () => {
  const { topics, available, modules } = require('../saas/supportKnowledge');
  const { shortcuts } = require('../saas/supportDecision');
  const basic = member('staff',['teamChat']);
  assert.deepEqual(topics(basic).map(t=>t.id), ['account','team-chat']);
  assert.equal(shortcuts(basic,'team-chat').some(q=>q.includes('assign a task')),false);
  assert.equal(shortcuts(basic,'overview').some(q=>q.includes('theme')),false);
  assert.equal(await lookup(basic,'chat-task'),null);
  assert.equal(await lookup(member('staff',['teamChat','production']),'chat-task'),null);
  assert.equal(await lookup(member('admin',['teamChat']),'chat-task'),null);
  assert.equal(await lookup(member('owner'),'ai-draft'),null);
  assert.equal(await lookup(member('owner'),'team-invite'),null);
  assert.equal(await lookup(member('owner',null,{setupStep:1}),'organize-menu'),null);
  assert.equal(await lookup(member('owner',null,{subscriptionStatus:'expired'}),'create-quote'),null);
  assert.deepEqual(topics(member('owner',null,{state:'suspended'})),[]);
  const req = member('owner',null,{planId:'scale'});
  assert.ok(shortcuts(req,'team-chat').some(q=>q.includes('assign a task')));
  const candidates = await available(req,'integrations');
  assert.ok(candidates.length<=50 && candidates.some(a=>a.id==='ai-draft'));
  assert.ok((await available(basic,'integrations')).every(a=>['account','team-chat'].includes(a.module)));
  for (const {id,label} of topics(req)) {
    assert.ok(modules.has(id) && label.length);
    const entries = await search(req,{module:id});
    assert.ok(entries.length && entries.every(a=>a.module===id),id);
  }
});

test('how-to questions stay distinct from diagnostics and troubleshooting follow-ups', async () => {
  const { infer, decide } = require('../saas/supportDecision');
  assert.equal(infer('What is the Organize option?',{}).kind,'guide');
  assert.equal(infer('Why is the Organize button missing?',{}).kind,'permission');
  assert.equal(infer('My quotation is ready',{}).kind,'guide');
  assert.equal(infer('Check my upload quota',{}).kind,'upload');
  assert.equal(infer('My client cannot open the Smart Link',{}).kind,'link');
  assert.equal((await search(member(),{context:'invoices',query:'Can I record a payment?'}))[0].id,'invoice-receipt');
  assert.equal((await search(member(),{query:'How do I reset my password?'})).some(guide=>guide.id==='reset-status'),false);
  assert.equal(infer('My CSL is not opening',{}).kind,'link');
  assert.equal(infer('I recorded the payment but it is still pending',{}).kind,'payment');
  assert.equal((await search(member(),{query:'My client says the CSL is not opening'}))[0].id,'client-link');
  assert.equal(infer('The client paid, why is it pending?',{}).kind,'payment');
  const req=member();
  assert.equal((await search(req,{query:'My client cannot open the Smart Link'}))[0].id,'client-link');
  const { createRanker } = require('../saas/supportAssistant');
  const reply = await decide(req, {module:'quotes',turns:[{message:'How do I share a quote?',articleId:'share-quote'}]},
    'Where is the Organize button?', {ranker:createRanker({env:{}}),runTool:assert.fail});
  assert.equal(reply.articleId,'organize-menu');
});
