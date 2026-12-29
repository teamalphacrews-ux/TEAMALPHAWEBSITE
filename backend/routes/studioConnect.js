'use strict';
// Mount on a disposable, loopback-only server, never inside the live webhook or
// legacy WhatsApp router. Workspace and role always come from SaaS middleware.
const express = require('express');
const {randomUUID} = require('node:crypto');
const {currentWorkspace} = require('../saas/tenantContext');
const wedding = require('../services/metaWedding');
const events = require('../services/connectEvents');
const {safe} = require('../services/connectStore');
const {fail,schedule,enqueue,dispatch,sameSender} = require('../services/connectOutbox');
const {campaign,collectDue,usage} = require('../services/connectCampaigns');
const {createSimulatedProvider} = require('../services/metaConnect');

const clean = (text,limit) => {
  if (typeof text!=='string' || !text.trim() || text.length>limit) fail('Check the text length.',400);
  return text.trim();
};
function findThread(data,id) {
  const t=data.threads.find(item=>item.id===id);
  if (!t || !sameSender(data,t)) fail('This conversation is unavailable.',404);
  return t;
}
function owner(actor) { if (!actor?.owner) fail('Studio owner access required.',403); }
function inbox(data,actor,now,cursor) {
  const c=data.connection;
  const rows=data.threads.filter(t=>sameSender(data,t)).sort((a,b)=>
    (b.messages.at(-1)?.at||0)-(a.messages.at(-1)?.at||0) || a.id.localeCompare(b.id));
  const start=cursor ? rows.findIndex(t=>t.id===cursor)+1 : 0;
  if (cursor && !start) fail('Invalid studio cursor.',400);
  const threads=rows.slice(start,start+60).map(t=>{
    const view={...t};
    delete view.referral;
    delete view.scope;
    view.messages=t.messages.slice(-100).map(m=>{
      if (m.restricted && !actor.owner) return {id:m.id,direction:m.direction,at:m.at,text:'Private client update',status:m.status};
      const {id,text,direction,at,status,kind,replyTo,origin}=m;
      return {id,text,direction,at,status,kind,replyTo,origin};
    });
    if (!actor.owner && view.client) {
      view.client={...t.client};
      for (const field of ['budget','quoteTotal','balance','advanceAmount','receipts','priorityReason']) delete view.client[field];
    }
    return view;
  });
  return {simulation:true,studio:{id:data.studioId,name:data.studioName},actor,agents:data.agents,now,
    connection:{connected:c.connected,displayPhone:c.displayPhone,mode:c.mode,history:c.history,state:c.state},
    sync:actor.owner && c.history?{contacts:data.contactBook?.filter(row=>!row.removed).length||0,
      progress:data.history?.progress||0,missingChunks:Object.values(data.history?.gaps || {}).flat().length,expired:!!data.history?.expired,denied:!!data.history?.denied}:undefined,
    threads,nextCursor:start+threads.length<rows.length?threads.at(-1)?.id:null,
    templates:data.templates,usage:usage(data,now),campaigns:actor.owner?data.campaigns:[],features:data.features};
}
function act(data,t,actor,body,now) {
  const {action}=body;
  if (action==='read') {t.unread=0; return {};}
  if (action==='suggest') {
    if (!data.features.ai || t.blocked || t.status!=='open') fail('Draft assistance is unavailable.');
    const suggestion=wedding.suggest(data,t,body.language);
    if (!suggestion) fail('A teammate should review this conversation.');
    return {suggestion};
  }
  if (['quote','accept','advance','edit','deliver','link','revokeLink','remind','consent'].includes(action)
    && body.version!==t.version) fail('The conversation changed. Review the latest version before continuing.');
  if (action==='remind') return schedule(data,t,actor,now);
  if (action==='assign') {
    if (body.assignee!=='' && !data.agents.some(a=>a.id===body.assignee)) fail('Choose a studio teammate.');
    t.assignee=body.assignee;
    events.cancel(data,t);
  } else if (action==='note') {
    t.notes.push({by:actor.id,text:clean(body.text,2000),at:now});
    return {};
  } else if (action==='label') {
    t.labels=[...new Set([...t.labels,clean(body.text,40)])].slice(-16);
    return {};
  } else if (action==='resolve' || action==='reopen') {
    t.status=action==='resolve'?'resolved':'open';
    if (t.status==='resolved') events.cancel(data,t,true);
  } else if (action==='snooze') {
    t.snoozeUntil=now+3600000;
    return {};
  } else if (action==='block') {
    owner(actor); events.block(data,t,now);
  } else if (action==='consent') {
    owner(actor);
    if (!['utility','marketing'].includes(body.scope) || typeof body.granted!=='boolean' || body.source!=='written')
      fail('Record written permission for this purpose.',400);
    if (body.granted && t.blocked && t.withdrawnAt>=now) fail('Fresh consent is required.');
    if (body.granted) t.blocked=false;
    t.consent[body.scope]=body.granted;
    if (!body.granted) events.cancel(data,t,true);
  } else if (['quote','accept','advance','edit','deliver','link','revokeLink'].includes(action)) {
    owner(actor);
    if (action==='quote' && (!Number.isInteger(body.revision) || t.client?.quoteRevision!==body.revision))
      fail('Review the latest quote version.');
    if (t.identityReview || (action!=='revokeLink' && (t.blocked || t.status!=='open'))) fail('Review this client first.');
    if (action==='revokeLink' || action==='link') {
      for (const job of data.outbox.filter(j=>j.thread===t.id && j.link && j.state==='queued')) {
        job.state='cancelled';
        const m=t.messages.find(x=>x.id===job.id);
        if (m) m.status='cancelled';
      }
    }
    const result=wedding.advance(data,t,action,{revision:body.revision},now);
    if (result.duplicate) return {duplicate:true};
    events.cancel(data,t);
    if (result.text) {
      // No message contents or transaction amounts come from the browser.
      return enqueue(data,t,actor,{text:result.text,version:t.version,requestId:randomUUID()},now,{restricted:true,link:action==='link'});
    }
  } else fail('Unsupported action.',400);
  t.version++;
  return {};
}
function mount(app,{store,clock=Date.now,env,authenticate,secret,token,studios}) {
  safe();
  if (env?.STUDIO_CONNECT_ENABLED!=='true') return;
  const provider=createSimulatedProvider();
  const base='/api/studio-connect';
  let drainError=false;
  function drain() {
    try { store.drain((data,c)=>events.apply(data,c,clock())); drainError=false; }
    catch { drainError=true; } // Leave durable intake pending for recovery.
  }
  app.use(base+'/webhook',events.webhook({store,secret,token,drain}));
  const router=express.Router();
  app.use(base,authenticate,router);
  router.use(express.json({limit:'32kb',inflate:false}));
  router.use((req,res,next)=>{
    res.set('Cache-Control','no-store');
    const studioId=currentWorkspace()?._id;
    const actorId=req.saas?.membership?.localUserId;
    if (!studioId || !studios.includes(studioId) || !actorId || req.saas?.workspace._id!==studioId)
      return res.status(403).json({error:'Choose an authorized studio.'});
    const data=store.read(studioId);
    const actor=data.agents.find(a=>a.id===String(actorId));
    if (!data.enabled || !actor || actor.owner!==(req.saas.membership.role==='owner')) return res.sendStatus(403);
    req.actor=actor; req.studioId=studioId;
    if (req.method==='POST' && (!req.is('application/json') || !req.body || Array.isArray(req.body) ||
        ['studioId','actor','sender','owner','phoneNumberId','workspaceId'].some(k=>Object.hasOwn(req.body,k))))
      return res.status(400).json({error:'Invalid request.'});
    next();
  });
  router.use('/connection',require('./metaConnect')({store,env,clock}));
  router.use('/media',require('./connectMedia')({store,clock}));
  const run = handler => (req,res,next)=>Promise.resolve().then(()=>handler(req)).then(x=>res.json(x)).catch(next);
  router.get('/inbox',run(req=>inbox(store.read(req.studioId),req.actor,clock(),req.query.cursor)));
  router.post('/campaigns',run(req=>store.change(req.studioId,data=>{
    owner(req.actor);
    if (!data.connection.connected || !data.features.campaigns) fail('Campaigns are disabled.');
    return campaign(data,req.actor,req.body,clock());
  })));
  router.post('/threads/:id/client-preview',run(req=>{
    owner(req.actor);
    const d=store.read(req.studioId);
    return wedding.resolveLink(d,findThread(d,req.params.id),req.body.token,clock());
  }));
  for (const route of ['action','send']) router.post('/threads/:id/'+route,run(async req=>{
    if (store.pending(req.studioId) && !['read','note','block','revokeLink'].includes(req.body.action))
      fail('A verified client update is pending. Refresh after processing.');
    const result=store.change(req.studioId,d=>{
      const t=findThread(d,req.params.id);
      const action=route==='send'?'send':req.body.action;
      if (route==='send' && Object.keys(req.body).some(k=>!['version','requestId','text','replyTo','template','mediaGrant'].includes(k))) fail('Unexpected message field.',400);
      if (action==='send' && req.body.mediaGrant) {
        owner(req.actor);
        const asset=require('./connectMedia').resolve(d,req.actor,t.id,req.body.mediaGrant,clock());
        if (asset.caption!==req.body.text) fail('Use the reviewed attachment caption.');
      }
      const output=route==='send'?enqueue(d,t,req.actor,req.body,clock()):act(d,t,req.actor,req.body,clock());
      if (!['read','suggest'].includes(action) && !output.duplicate) {
        d.audit.push({at:clock(),by:req.actor.id,thread:t.id,action,
          ...(action==='consent'?{scope:req.body.scope,source:'written',granted:req.body.granted}:{})});
      }
      return output;
    });
    if (result.id) {
      if (!result.duplicate) await dispatch(store,req.studioId,provider,clock);
      result.status=store.read(req.studioId).outbox.find(j=>j.id===result.id)?.state;
    }
    return result;
  }));
  app.use(base,(error,req,res,_next)=>{
    const known=typeof error.code==='string' && /^META_[A-Z_]+$/.test(error.code) && [400,401,403,404,409,413,422,429].includes(error.status);
    res.status(known?error.status:error.type==='entity.parse.failed'?400:503)
      .json({error:known?error.message:'Request unavailable.',code:known?error.code:'META_UNAVAILABLE'});
  });
  async function tick() {
    drain();
    if (drainError) return;
    // One dispatch per workspace per pass. The next studio never waits for
    // another tenant's entire backlog to empty.
    const blocked=[];
    for (const id of studios) {
      try {
      if (store.pending(id)) { blocked.push(id); continue; }
      const data=store.read(id);
      if (!data.enabled || !data.connection.connected) continue;
      if (data.features.campaigns && data.campaigns.length) store.change(id,d=>{
        for (const job of collectDue(d,clock())) {
          const t=findThread(d,job.threadId);
          const actor=d.agents.find(x=>x.id===job.actorId && x.owner);
          if (!actor) continue;
          enqueue(d,t,actor,{...job,version:t.version},clock(),{campaignId:job.campaignId,restricted:true});
        }
      });
      if (data.outbox.some(j=>['queued','sending'].includes(j.state)) || data.campaigns.length)
        await dispatch(store,id,provider,clock);
      } catch {blocked.push(id);}
    }
    if (blocked.length) throw new Error('Review paused simulation queues.');
  }
  return {tick,drain};
}
module.exports={mount,act,inbox};
