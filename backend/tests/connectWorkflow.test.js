'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {createDemo,A,B,message,envelope}=require('../scripts/connectDemo');
const request=require('../scripts/connectRequest');
const {enqueue,dispatch}=require('../services/connectOutbox');
const {apply,intake,DAY,status}=require('../services/connectEvents');
const {safe}=require('../services/connectStore');
const run=global[Symbol.for('sx.connect.fixture')]?test:test.skip;
const initial=Date.parse('2026-12-29T04:00:00Z');
const wait=()=>new Promise(resolve=>setImmediate(resolve));

function setup(t,opts={}) {
  let now=initial;
  const d=createDemo({...opts,clock:()=>now});
  t.after(async()=>{await wait();d.store.close();});
  const read=()=>d.store.read(A);
  const target=()=>read().threads[0];
  const path=()=>'/threads/'+target().id;
  const api=(...args)=>request(d,...args);
  const action=(action,fields={},role=0)=>api(path()+'/action',{action,version:target().version,...fields},role);
  const send=(text,fields={},role=0)=>api(path()+'/send',{text,requestId:randomUUID(),version:target().version,...fields},role);
  async function post(payload,expected=200) {
    const raw=JSON.stringify(payload);
    const r=await api('/webhook',raw,0,{'x-hub-signature-256':d.sign(raw)});
    assert.equal(r.status,expected);
    await wait();
  }
  return {d,api,read,target,path,action,send,post,tick:ms=>{now+=ms;},clock:()=>now};
}
run('fail closed on environment and network, including workers and disabled routes',async t=>{
  const {api,d}=setup(t,{enabled:false});
  assert.equal((await api('/inbox')).status,404);
  for (const bad of [{NODE_ENV:'production'},{STUDIO_CONNECT_SIMULATION:''},{MONGO_URI:'mongodb://fixture.invalid'},{STUDIO_CONNECT_HOST:'remote.invalid'}])
    assert.throws(()=>safe({...process.env,...bad}),/isolated/);
  assert.throws(()=>require('node:net').connect({host:'fixture.invalid',port:443}),{code:'CONNECT_OFFLINE'});
  assert.throws(()=>require('node:tls').connect({host:'fixture.invalid',port:443}),{code:'CONNECT_OFFLINE'});
  assert.throws(()=>require('node:net').connect({host:'127.0.0.1',port:27017}),{code:'CONNECT_OFFLINE'});
  const flag=process.env.STUDIO_CONNECT_SIMULATION;
  try {
    delete process.env.STUDIO_CONNECT_SIMULATION;
    assert.throws(()=>d.store.change(A,()=>{}),/isolated/);
    await assert.rejects(dispatch(d.store,A,{send:assert.fail},Date.now),/isolated/);
  } finally {process.env.STUDIO_CONNECT_SIMULATION=flag;}
});
run('end-to-end simulated wedding stays unique after replay, revocation and restart', async t=>{
  const {d,read,action,api,target,path,post}=setup(t);
  assert.equal(read().weddings.length,4);
  const first=target();
  assert.equal(first.source,'Instagram ad');
  assert.equal(first.client.budget,200000);
  assert.equal(first.client.priority,true);
  assert.equal(first.client.availability,'Available');
  assert.equal(first.client.date,'2027-11-13');
  assert.ok(first.assignee);
  const second=read().threads[1];
  assert.equal(second.client.availability,'Conflict');
  assert.equal(second.client.priority,false);
  assert.equal(read().threads[2].client.budget,null);
  assert.equal(read().threads[2].phone,'');
  assert.match((await action('suggest')).body.suggestion,/venue/i);
  assert.equal((await action('quote',{revision:12})).status,409);
  for (const key of ['quote','accept','advance','edit','deliver']) {
    const fields=key==='quote'?{revision:1}:{};
    const result=await action(key,fields);
    assert.equal(result.status,200,JSON.stringify(result));
    assert.equal((await action(key,fields)).body.duplicate,true);
  }
  assert.equal((await action('link')).status,200);
  const token=target().messages.at(-1).text.split('/').at(-1);
  const preview=()=>api(path()+'/client-preview',{token});
  assert.equal((await preview()).body.balancePaise,15000000);
  assert.equal((await api(path()+'/client-preview',{token},1)).status,403);
  assert.equal((await api('/threads/'+second.id+'/client-preview',{token})).status,409);
  await action('revokeLink');
  assert.equal((await preview()).status,409);
  await post(message(read(),2,initial-120000,'Replay of an existing provider ID'));
  d.store.reopen();
  assert.equal(read().weddings.length,4);
  assert.equal(read().weddings.filter(w=>!!w.project).length,1);
  assert.equal(read().weddings[0].receipts.length,1);
  assert.equal(target().client.stage,'Delivered');
  assert.equal(target().client.balance,150000);
  assert.equal(target().messages.length,8);
  assert.equal(read().outbox.length,6);
  assert.ok(read().outbox.every(j=>j.state==='accepted'));
});
run('SaaS identity, role restrictions, owner-only actions and note boundaries',async t=>{
  const {d,api,action,path,read}=setup(t);
  assert.equal((await api('/inbox',undefined,9)).status,401);
  assert.equal((await action('quote',{revision:1},1)).status,403);
  assert.equal((await action('assign',{assignee:'not-a-team-member'})).status,409);
  assert.equal((await api(path()+'/action',{action:'note',text:'internal',studioId:B})).status,400);
  assert.equal((await action('note',{text:'Private crew note'},2)).status,404);
  assert.equal((await action('note',{text:'Private crew note'},1)).status,200);
  assert.equal(read().outbox.length,0);
  assert.equal((await action('quote',{revision:1})).status,200);
  const visible=(await api('/inbox',undefined,1)).body.threads[0];
  assert.equal(visible.client.balance,undefined);
  assert.equal(visible.client.quoteTotal,undefined);
  assert.equal(visible.messages.at(-1).text,'Private client update');
  assert.equal(d.store.read(B).threads[0].messages.length,2);
  assert.equal(d.store.read(B).threads[0].notes.length,0);
  assert.equal((await api('/connection/disconnect',{},1)).status,403);
  d.store.change(A,x=>{x.enabled=false;});
  assert.equal((await api('/inbox')).status,403);
});
run('verified raw webhook, ambiguous mappings, duplicate batches, durable intake and consent withdrawal',async t=>{
  const {api,d,read,post,target,action,send,clock}=setup(t);
  const q='/webhook?hub.mode=subscribe&hub.challenge=123&hub.verify_token=';
  assert.equal((await api(q+d.token)).body,'123');
  assert.equal((await api(q+'nope')).status,403);
  const inbound=message(read(),6,initial,'What is next?');
  const raw=JSON.stringify(inbound);
  assert.equal((await api('/webhook',raw+' ',0,{'x-hub-signature-256':d.sign(raw)})).status,403);
  assert.equal(target().messages.length,2);
  const unmapped=structuredClone(inbound);
  unmapped.entry[0].id='987654321';
  await post(unmapped);
  assert.equal(d.store.count('quarantined'),1);
  const batch={...inbound,entry:[...inbound.entry,...message(d.store.read(B),7,initial,'Another client').entry]};
  await post(batch);
  await post(batch);
  assert.equal(target().messages.length,3);
  assert.equal(d.store.read(B).threads[0].messages.length,3);
  const original=d.store.intake;
  d.store.intake=()=>{throw new Error('Offline persistence unavailable');};
  await post(inbound,503);
  d.store.intake=original;
  await action('consent',{scope:'marketing',source:'written',granted:true});
  assert.equal((await action('remind')).status,200);
  intake(d.store,message(read(),8,clock(),'STOP'));
  d.store.reopen();
  d.worker.drain();
  assert.equal(target().blocked,true);
  assert.equal(read().outbox.at(-1).state,'cancelled');
  assert.equal((await send('Do not send')).status,409);
});
run('history, echo and ordinary client events have different side effects',async t=>{
  const {read,post,d,action,target}=setup(t);
  d.store.change(A,data=>{data.connection.connectedAt=initial-60000;});
  const history=envelope(read(),{field:'history',extra:{history:[{
    metadata:{phase:1,chunk_order:3,progress:40},threads:[{context:{user_id:'IN.Another'},
      messages:[{id:'wamid.old',type:'text',text:{body:'Wedding enquiry'},timestamp:String(initial/1000-7200),from_user_id:'IN.Another'}]}]}]}});
  await post(history);
  assert.equal(read().history.progress,40);
  assert.equal(read().weddings.length,4);
  assert.equal(read().threads[4].windowUntil,0);
  const before=target().windowUntil;
  await action('consent',{scope:'marketing',source:'written',granted:true});
  await action('remind');
  await post(envelope(read(),{field:'smb_message_echoes',extra:{message_echoes:[{
    id:'wamid.echo',type:'text',timestamp:String(initial/1000),to_user_id:target().participant,text:{body:'Handled by phone'}
  }]}}));
  assert.equal(target().handoff,true);
  assert.equal(target().windowUntil,before);
  assert.equal(read().outbox.at(-1).state,'cancelled');
  assert.equal((await action('suggest')).status,409);
});
run('scheduled reminder cancels on handoff and paused template, 24h gate cannot be bypassed by free pricing',async t=>{
  const {send,action,read,target,tick,clock,d,post}=setup(t);
  tick(target().windowUntil-clock()-1000);
  const key=randomUUID(),version=target().version;
  const pair=await Promise.all([send('One reply',{requestId:key,version}),send('One reply',{requestId:key,version})]);
  assert.ok(pair.every(r=>r.status===200));
  assert.equal(read().outbox.length,1);
  assert.equal((await send('Stale draft',{version})).status,409);
  tick(1000);
  assert.equal((await send('Free form')).status,409);
  const tpl=read().templates[1],template={name:tpl.name,language:tpl.language,parameters:[]};
  assert.equal((await send(tpl.body,{template})).status,409);
  await action('consent',{scope:'utility',granted:true,source:'written'});
  assert.equal((await send(tpl.body,{template})).status,200);
  await action('consent',{scope:'marketing',granted:true,source:'written'});
  assert.equal((await action('remind')).status,200);
  const reminder=read().templates[0];
  await post(envelope(read(),{field:'message_template_status_update',extra:{
    message_template_name:reminder.name,message_template_language:reminder.language,event:'PAUSED'}}));
  tick(2*DAY);
  await d.worker.tick();
  assert.equal(read().outbox.at(-1).state,'cancelled');
});
run('ambiguous acceptance never auto-retries and late receipts only advance status',async t=>{
  const {d,read,clock,tick,target,send,post}=setup(t);
  d.store.change(A,data=>enqueue(data,data.threads[0],data.agents[0],{text:'Test',requestId:randomUUID(),version:target().version},clock()));
  let sends=0;
  const fake={send:async()=>{sends++;throw Object.assign(new Error('Uncertain'),{ambiguous:true});}};
  await dispatch(d.store,A,fake,clock);
  tick(3*60000);
  await dispatch(d.store,A,fake,clock);
  assert.equal(sends,1);
  assert.equal(target().messages.at(-1).status,'unknown');
  await send('Separate reply');
  const id=target().messages.at(-1).providerId;
  await post(envelope(read(),{statuses:['read','delivered','sent'].map(s=>({id,status:s,recipient_user_id:target().participant}))}));
  assert.equal(target().messages.at(-1).status,'read');
  d.store.change(A,data=>{
    status(data,{id:'future',status:'delivered'});
    enqueue(data,data.threads[0],data.agents[0],{text:'Next',requestId:randomUUID(),version:target().version},clock());
  });
  await dispatch(d.store,A,{send:async()=>({id:'future'})},clock);
  assert.equal(target().messages.at(-1).status,'delivered');
  assert.equal(read().orphans.length,0);
});
run('owner campaign with consent, cancellation and explicit pricing review',async t=>{
  const {d,api,action,target,read,clock}=setup(t);
  const campaign=body=>api('/campaigns',body);
  await action('consent',{scope:'marketing',source:'written',granted:true});
  const plan=await campaign({action:'plan',name:'Album packages',threadIds:[target().id],template:{name:'album_offer',language:'en',parameters:[]}});
  assert.equal(plan.status,200);
  const id=plan.body.id;
  assert.equal((await campaign({action:'approve',id})).status,409);
  assert.equal((await campaign({action:'approve',id,acceptUnknownCost:true})).status,200);
  assert.equal((await campaign({action:'schedule',id,scheduledAt:clock()})).status,200);
  await d.worker.tick();
  assert.equal(read().outbox.length,1);
  assert.equal(read().outbox[0].state,'accepted');
  await d.worker.tick();
  assert.equal(read().outbox.length,1);
});
run('a waiting STOP fences the outbox, even after a restart or a new sender identity',async t=>{
  const {d,read,clock,send}=setup(t);
  const store=d.store;
  store.change(A,data=>{
    const t=data.threads[0];
    t.consent.marketing=true;
    enqueue(data,t,data.agents[0],{text:'Pending',requestId:randomUUID(),version:t.version},clock());
  });
  intake(store,message(read(),27,clock(),'STOP','Other profile',{from_user_id:'IN.ChangedIdentity'}));
  store.reopen();
  assert.ok(store.pending(A));
  assert.equal(store.pending(B),false);
  assert.equal((await send('Check first')).status,409);
  assert.equal(await dispatch(store,A,{send:assert.fail},clock),false);
  d.worker.drain();
  assert.equal(store.pending(A),false);
  const data=read();
  const samePhone=data.threads.filter(row=>row.phone==='12025550123');
  assert.equal(samePhone.length,2);
  assert.ok(samePhone.every(t=>t.identityReview && t.blocked && !t.consent.marketing));
  assert.equal(data.outbox[0].state,'cancelled');
  assert.equal(data.weddings.length,4);
});
run('stale approvals, late revocation and previous account generation cannot send',async t=>{
  const {target,api,action,read,post,d}=setup(t);
  const v=target().version;
  await post(message(read(),'newDate',initial,'Can you confirm your availability?'));
  assert.equal((await action('quote',{version:v,revision:1})).status,409);
  assert.equal(read().weddings[0].interactions.length,1);
  await action('quote',{revision:1});
  await action('accept');
  const beforeLink=target().version;
  await action('link');
  assert.equal((await action('link',{version:beforeLink})).status,409);
  const prev=read().connection;
  const change={field:'account_update',value:{event:'PARTNER_REMOVED'}};
  intake(d.store,{object:'whatsapp_business_account',entry:[{id:prev.businessAccountId,changes:[change]}]});
  intake(d.store,message(read(),'stale',initial,'Old connection'));
  d.worker.drain();
  assert.equal(read().connection.connected,false);
  const begin=await api('/connection/begin',{mode:'coexistence',acknowledged:true,history:false});
  const finish=await api('/connection/finish',{state:begin.body.state,scenario:'success'});
  assert.equal(finish.status,200);
  assert.ok(read().connection.connectedAt>prev.connectedAt);
  assert.equal(d.store.count('quarantined'),1);
  assert.ok(!target().messages.some(m=>m.text==='Old connection'));
});
run('one quarantined studio cannot block another studio dispatch',async t=>{
  const {d,read,clock}=setup(t);
  intake(d.store,message(read(),700,initial,'Waiting for review'));
  d.store.drain(()=>{throw new Error('Simulated malformed entry');});
  assert.equal(d.store.count('review'),1);
  d.store.change(B,data=>enqueue(data,data.threads[0],data.agents[0],{
    text:'Other studio',requestId:randomUUID(),version:data.threads[0].version},clock()));
  await assert.rejects(d.worker.tick(),/paused/);
  assert.equal(d.store.read(B).outbox[0].state,'accepted');
  assert.equal(d.store.pending(A),true);
});
run('contact and history imports are scoped and never start automated sales',async t=>{
  const {d,read,post,api}=setup(t);
  d.store.change(A,data=>{data.connection.connectedAt=initial-3600000;});
  const sync=(action,timestamp)=>post(envelope(read(),{field:'smb_app_state_sync',extra:{
    state_sync:[{type:'contact',action,metadata:{timestamp},contact:{full_name:'Local fixture',user_id:'IN.DemoOther'}}]}}));
  const chunk=chunk_order=>post(envelope(read(),{field:'history',extra:{
    history:[{metadata:{chunk_order,phase:1,progress:33},threads:[{context:{user_id:'IN.DemoOther'},messages:[
      {id:'wamid.past',timestamp:String(initial/1000-8000),type:'text',text:{body:'Old conversation'},from_user_id:'IN.DemoOther'}]}]}]}}));
  await sync('add',77);
  await chunk(3);
  assert.equal(read().threads.at(-1).name,'Local fixture');
  assert.equal(read().threads.at(-1).windowUntil,0);
  assert.equal((await api('/inbox')).body.sync.missingChunks,2);
  await chunk(1); await chunk(2);
  assert.equal((await api('/inbox')).body.sync.missingChunks,0);
  await sync('remove',80);
  await sync('add',79);
  assert.equal((await api('/inbox')).body.sync.contacts,0);
  assert.equal(read().weddings.length,4);
  assert.equal(read().outbox.length,0);
  assert.equal(d.store.read(B).threads.length,4);
  d.store.change(A,data=>{data.connection.history=false;});
  await sync('add',81);
  assert.equal((await api('/inbox')).body.sync,undefined);
});
