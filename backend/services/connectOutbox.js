'use strict';
const { randomUUID, createHash } = require('node:crypto');
const wedding = require('./metaWedding');
const events = require('./connectEvents');
const billing = require('./connectCampaigns');

function fail(message, status=409, code='META_POLICY') {
  throw Object.assign(new Error(message), {status,code});
}
function sameSender(data,t) {
  return data.enabled === true && data.connection?.connected && data.connection.phoneNumberId===t.sender &&
      data.connection.portfolioId===t.scope;
}
function check(data,t,input,now) {
  const agent = data.agents.find(a=>a.id===input.actorId);
  if (!agent || (input.restricted && !agent.owner)) return 'A current authorized team member is required.';
  if (!sameSender(data,t) || !data.features.send || input.epoch !== data.connection.connectedAt) return 'Reconnect the correct studio sender.';
  if (t.blocked || t.status!=='open' || t.identityReview) return 'Review the conversation, identity and opt-out status.';
  if (input.scheduled && (!data.features.automation || t.handoff || input.version!==t.version ||
      !wedding.canRemind(data,t,now))) return 'Review the client reply or updated booking.';
  if (input.campaignId && (!data.features.campaigns || t.handoff || t.snoozeUntil>now || !agent.owner || !data.campaigns.some(c=>c.id===input.campaignId &&
     !['cancelled','paused'].includes(c.status)))) return 'Campaign has been paused.';
  if (input.template) {
    const q=input.template;
    const tpl=data.templates.find(x=>x.name===q.name && x.language===q.language);
    if (!tpl || tpl.status!=='APPROVED' || !['UTILITY','MARKETING'].includes(tpl.category) ||
        tpl.body!==input.text || !Array.isArray(q.parameters) || q.parameters.length) return 'Choose an approved, current template.';
    const scope=tpl.category.toLowerCase();
    if (input.campaignId && scope!=='marketing') return 'Use a marketing template.';
    if (!t.consent[scope]) return 'Record the client’s '+scope+' permission first.';
  } else if (!(t.windowUntil>now)) return 'The reply window closed. Choose an approved template.';
  if (!billing.withinBudget(data,now,t,input)) return 'Budget unavailable or exceeded. Review messaging costs.';
  return null;
}
function enqueue(data,t,actor,body,now,extra={}) {
  const {text,requestId,version,replyTo,template,mediaGrant}=body;
  if (!requestId || typeof requestId!=='string' || !/^[a-zA-Z0-9_-]{10,90}$/.test(requestId)) fail('A request ID is required.',400);
  if (typeof text!=='string' || !text.trim() || text.length>4096 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text))
    fail('Check your message.',400);
  const hash=createHash('sha256').update(JSON.stringify([actor.id,t.id,text,template,replyTo,mediaGrant])).digest('hex');
  const previous=data.outbox.find(x=>x.requestId===requestId);
  if (previous) {
    if (previous.hash!==hash) fail('This request ID was already used.');
    return {id:previous.id,duplicate:true};
  }
  if (version!==t.version) fail('A teammate or client updated the thread. Review before sending.');
  const reply=replyTo && t.messages.find(m=>m.id===replyTo && m.providerId);
  if (replyTo!=null && (!reply || template)) fail('Choose a message in this conversation.');
  if (mediaGrant && template) fail('Choose one message type.');
  const job={id:randomUUID(),thread:t.id,actorId:actor.id,requestId,hash,text,template,version,mediaGrant,
    epoch:data.connection.connectedAt,replyTo:reply?.providerId,attempts:0, dueAt:now,state:'queued',...extra};
  const reason=check(data,t,job,now);
  if (reason) fail(reason);
  if (!job.scheduled) {
    events.cancel(data,t);
    t.version++;
  }
  t.messages.push({id:job.id,at:now,direction:'out',status:'queued',kind:template?'template':mediaGrant?'media':'text',
    text,replyTo,restricted:!!job.restricted,campaignId:job.campaignId,
    category:template?data.templates.find(x=>x.name===template.name && x.language===template.language)?.category:"service"});
  data.outbox.push(job);
  return {id:job.id};
}
function schedule(data,t,actor,now) {
  if (t.reminderAt) return {reminderAt:t.reminderAt};
  if (!data.features.automation || !wedding.canRemind(data,t,now)) fail('Review this enquiry before scheduling.');
  const tpl=data.templates.find(q=>q.name==='wedding_follow_up');
  const due = new Date(now+events.DAY+330*60000);
  due.setUTCHours(10,0,0,0);
  const dueAt=due.getTime()-330*60000;
  enqueue(data,t,actor,{text:tpl.body,template:{name:tpl.name,language:tpl.language,parameters:[]},
    version:t.version,requestId:randomUUID()},now,{scheduled:true,dueAt});
  t.reminderAt=dueAt;
  return {reminderAt:dueAt};
}
function claim(data,now) {
  for (const job of data.outbox) {
    const t=data.threads.find(x=>x.id===job.thread);
    const m=t?.messages.find(x=>x.id===job.id);
    if (job.state==='sending' && job.claimedAt+120000<=now) {
      job.state='unknown';
      if (m) m.status='unknown';
    }
    if (job.state!=='queued' || job.dueAt>now) continue;
    if (job.scheduled && t) t.reminderAt=null;
    if (!m || check(data,t,job,now)) {
      job.state='cancelled';
      if (m) m.status=job.state;
      continue;
    }
    const args={phoneNumberId:t.sender,to:t.participant,type:job.template?'template':'text',
      text:job.text,template:job.template,replyTo:job.replyTo};
    if (job.mediaGrant) {
      try {
        const agent=data.agents.find(a=>a.id===job.actorId);
        Object.assign(args,require('../routes/connectMedia').resolve(data,agent,t.id,job.mediaGrant,now));
      } catch { job.state=m.status='cancelled'; continue; }
    }
    job.claimedAt=now;
    job.attempts++;
    job.state=m.status='sending';
    return {id:job.id,args};
  }
}
async function dispatch(store,studioId,provider,clock) {
  // An acknowledged STOP or revocation can still be awaiting application.
  // Don't claim the next message until verified intake is clear for this studio.
  if (store.pending(studioId)) return false;
  const task=store.change(studioId,data=>claim(data,clock()));
  if (!task) return false;
  let result, error;
  try { result=await provider.send(task.args); } catch(e) { error=e; }
  store.change(studioId,data=>{
    const job=data.outbox.find(x=>x.id===task.id);
    const t=data.threads.find(x=>x.id===job.thread);
    const m=t.messages.find(x=>x.id===task.id);
    if (!result?.id) {
      if (error && error.status===429 && error.ambiguous===false && job.attempts<4 && sameSender(data,t)) {
        job.dueAt=clock() + 1000 * 2**job.attempts + Math.floor(Math.random()*500);
        job.state=m.status='queued';
      } else job.state=m.status=error?.ambiguous===false?'failed':'unknown';
      return;
    }
    job.state=m.status='accepted';
    m.providerId=result.id;
    const pending=data.orphans.filter(s=>s.id===result.id);
    data.orphans=data.orphans.filter(s=>s.id!==result.id);
    for (const s of pending) events.status(data,s);
  });
  return true;
}
module.exports={fail,check,enqueue,schedule,dispatch,sameSender};
