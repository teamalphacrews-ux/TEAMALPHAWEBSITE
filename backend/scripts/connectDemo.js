'use strict';
const express = require('express');
const {randomBytes,createHmac} = require('node:crypto');
const {join} = require('node:path');
const {safe,createStore} = require('../services/connectStore');
const {simulatedAssets} = require('../services/metaConnect');
const events = require('../services/connectEvents');
const wedding = require('../services/metaWedding');
const {enterWorkspace} = require('../saas/access');
const {workspaceDatabase} = require('../saas/tenantContext');
const {mount} = require('../routes/studioConnect');

const A='a'.repeat(24), B='b'.repeat(24);
const templates = [
  ['wedding_follow_up','Would you like to discuss the wedding coverage you asked about?','MARKETING'],
  ['quote_ready','Your requested wedding quotation is ready to review.'],
  ['booking_confirmed','Your wedding coverage booking has been confirmed.'],
  ['payment_due','A payment is due on your confirmed booking. Please review your invoice.'],
  ['receipt_ready','Your payment receipt is ready.'],
  ['shoot_reminder','A reminder about your upcoming scheduled shoot.'],
  ['editing_update','Editing has started for your wedding project.'],
  ['delivery_ready','Your wedding deliverables are ready for review.'],
  ['album_offer','Would you like to see our new wedding album options?','MARKETING'],
].map(([name,body,category='UTILITY'])=>({name,body,category,language:'en',status:'APPROVED'}));
function newStudio(studioId,now,enabled=false,features={}) {
  const data={studioId,enabled,studioName:studioId===A?'Team Alpha · Demo':'Iris Studio · Demo',billingTimeZone:'Asia/Kolkata',
    priorityBudget:studioId===A?150000:null,agents:[{id:'1'.repeat(24),owner:true,name:'Asha'},{id:'2'.repeat(24),owner:false,name:'Dev'}],
    features:{send:false,ai:false,history:false,automation:false,campaigns:false,...features},templates:structuredClone(templates),
    connection:{...simulatedAssets(studioId),mode:'coexistence',history:!!features.history,connected:enabled,connectedAt:now-3*events.DAY},
    campaigns:[],audit:[],threads:[],outbox:[],orphans:[]};
  wedding.fixture(data);
  return data;
}
function envelope(data,{messages=[],statuses=[],contacts=[],field='messages',extra={}}) {
  return {object:'whatsapp_business_account',entry:[{id:data.connection.businessAccountId,changes:[{field,
    value:{messaging_product:'whatsapp',metadata:{phone_number_id:data.connection.phoneNumberId},messages,statuses,contacts,...extra}}]}]};
}
function message(data,idx,at,body,name='Priya & Arjun',extra={},phone='12025550123') {
  const sender=phone ? {from:phone,from_user_id:'IN.'+phone}:{from_user_id:'IN.DemoAlias'};
  return envelope(data,{messages:[{id:'wamid.fixture.'+idx,timestamp:String(Math.floor(at/1000)),...sender,
    type:'text',text:{body},...extra}],contacts:[{wa_id:phone,user_id:sender.from_user_id,profile:{name}}]});
}
function seed(store,id,now) {
  const data = newStudio(id,now,true,{send:true,history:true,ai:true,automation:true,campaigns:true});
  store.seed(data);
  const list=[
    message(data,1,now-9*60000,'We’re planning a Bengaluru wedding. Photography and cinematography, budget ₹2,00,000. Email priya@example.invalid',
      'Priya & Arjun',{referral:{source_type:'ad',source_url:'https://www.instagram.com/',source_id:'sample-ad',ctwa_clid:'demo-click'}}),
    message(data,2,now-2*60000,'Our wedding date is 2027-11-13. Are you available?'),
    message(data,3,now-65*60000,'Can you cover our wedding in Bengaluru on 2027-12-25? Budget ₹95,000.','Neha & Vikram',{},'12025550128'),
    message(data,4,now-140*60000,'Could you share your engagement photography packages?','Meera',{},null),
    message(data,5,now-28*3600000,'We would like an album. Can we discuss sizes?','Rohan & Kavya',{},'12025550129'),
  ];
  for (const item of list) events.intake(store,item);
  store.drain((d,c)=>events.apply(d,c,now));
  return list;
}
function createDemo({clock=Date.now,enabled=true,seeded=true}={}) {
  safe();
  const store=createStore(),app=express(),studios=[A,B],secret=randomBytes(32).toString('hex'),token=randomBytes(24).toString('hex');
  const sessions=new Map(),keys=[];
  const env={NODE_ENV:'test',STUDIO_CONNECT_SIMULATION:'true',STUDIO_CONNECT_ENABLED:String(enabled),STUDIO_CONNECT_HISTORY:'true'};
  for (const id of studios) {
    if (seeded) seed(store,id,clock());
    else store.seed(newStudio(id,clock(),true,{send:true,history:true,ai:true,automation:true,campaigns:true}));
    for (const member of store.read(id).agents) {
      const key=randomBytes(24).toString('hex');
      keys.push(key);
      sessions.set(key,{workspace:{_id:id,databaseName:workspaceDatabase(id),state:'active',planId:'scale',subscriptionStatus:'active'},
        membership:{localUserId:member.id,role:member.owner?'owner':'admin'},account:{frozen:false}});
    }
  }
  app.disable('x-powered-by');
  app.use((req,res,next)=>{
    if (req.socket.remoteAddress!=='127.0.0.1' || req.get('host')!=='127.0.0.1:'+req.socket.localPort ||
        (req.get('origin') && req.get('origin')!=='http://'+req.get('host'))) return res.sendStatus(403);
    res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
      'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; form-action 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'"});
    next();
  });
  const authenticate=(req,res,next)=>{
    const session=sessions.get(req.get('x-demo-session'));
    if (!session) return res.status(401).json({error:'Start a new local review.'});
    return enterWorkspace(session,req,res,next,()=>{});
  };
  const worker=mount(app,{store,clock,env,authenticate,secret,token,studios});
  const assetRoot=join(__dirname,'../../frontend/.vite/connect');
  app.get('/',(req,res)=>{
    const key=keys[req.query.role==='admin'?1:req.query.studio==='iris'?2:0];
    res.type('html').send(`<!doctype html><html lang="en"><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>StudioXOS Connect • Offline review</title><link href="/index.css" rel="stylesheet"><body style="margin:0;background:#101217">
    <div id="root" data-session="${key}"></div><script src="/index.js" defer></script></body></html>`);
  });
  for (const asset of ['index.js','index.css']) app.get('/'+asset,(_req,res)=>res.sendFile(join(assetRoot,asset)));
  app.use((req,res)=>res.status(404).json({error:'Not available in the local simulation.'}));
  return {app,store,worker,keys,token,sign:raw=>'sha256='+createHmac('sha256',secret).update(raw).digest('hex')};
}
if (require.main===module) {
  const demo=createDemo();
  const server=demo.app.listen(0,'127.0.0.1',()=>console.log('Offline StudioXOS review http://127.0.0.1:'+server.address().port));
  let active=false;
  const timer=setInterval(async()=>{
    if (active) return;
    active=true;
    try { await demo.worker.tick(); } catch { console.error('Offline worker paused. Review the current demo state.'); }
    finally { active=false; }
  },2000);
  function stop(){ clearInterval(timer);server.close(()=>demo.store.close()); }
  process.once('SIGINT',stop); process.once('SIGTERM',stop);
}
module.exports={A,B,newStudio,createDemo,message,envelope,seed};
