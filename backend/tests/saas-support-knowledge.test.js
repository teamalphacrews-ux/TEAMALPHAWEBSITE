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
