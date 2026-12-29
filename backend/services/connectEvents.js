'use strict';
const { randomUUID, createHash, timingSafeEqual } = require('node:crypto');
const express = require('express');
const { verifySignature } = require('./whatsappService');
const wedding = require('./metaWedding');

const DAY = 86400000;
const digest = value => createHash('sha256').update(value).digest('hex');
const id = s => typeof s === 'string' && /^[a-zA-Z0-9._=:+/-]{1,300}$/.test(s);
const validNumber = n => typeof n === 'string' && /^[1-9]\d{6,14}$/.test(n);
const validUser = s => typeof s === 'string' && /^[A-Z]{2}\.(?:ENT\.)?[A-Za-z0-9]{1,128}$/.test(s);
const clean = (s, max=96) => typeof s === 'string' ? s.trim().slice(0,max) : '';
const HIDE = /^(?:stop(?:\s+all)?|unsubscribe|opt[ -]?out|please (?:stop|unsubscribe)(?: messaging me)?|do not (?:contact|message) me|don't message me|ಸಂದೇಶ ಕಳುಹಿಸಬೇಡಿ|ನಿಲ್ಲಿಸಿ|बंद करो|मैसेज मत भेजो)[\s.!]*$/iu;
const states = ['queued','sending','unknown','accepted','sent','failed','delivered','read'];
const accountFields = ['account_update','message_template_status_update','message_template_quality_update'];
function intake(store, payload) {
  if (payload?.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) throw new TypeError('Invalid batch');
  const rows = [];
  for (const entry of payload.entry) {
    if (typeof entry?.id !== 'string' || !/^\d{5,30}$/.test(entry.id) || !Array.isArray(entry.changes)) throw new TypeError('Invalid entry');
    for (const change of entry.changes) {
      const v = change?.value;
      if (!v || typeof v !== 'object' || typeof change.field !== 'string' || rows.length >= 500) throw new TypeError('Invalid change');
      const phone = v.metadata?.phone_number_id;
      const studio = typeof phone === 'string' ? store.owner(phone) : accountFields.includes(change.field) ? store.ownerOfAccount(entry.id) : null;
      const data = studio && store.read(studio);
      const ok = data?.enabled && data.connection?.connected && data.connection.businessAccountId === entry.id &&
        (accountFields.includes(change.field) || v.messaging_product === 'whatsapp');
      rows.push({ studio:ok ? studio : null, epoch:ok ? String(data.connection.connectedAt) : null,
        fingerprint:digest(JSON.stringify([entry.id,change])),change });
    }
  }
  return store.intake(rows);
}
function cancel(data, thread, all = false) {
  for (const job of data.outbox) {
    if (job.thread !== thread.id || job.state !== 'queued' || (!all && !job.scheduled)) continue;
    job.state = 'cancelled';
    const m = thread.messages.find(x=>x.id===job.id);
    if (m) m.status = 'cancelled';
  }
  thread.reminderAt = null;
}
function block(data, thread, now) {
  thread.blocked = true;
  thread.consent = { utility:false, marketing:false };
  thread.withdrawnAt = now;
  cancel(data, thread, true);
}
function status(data, event) {
  if (!id(event?.id) || !['sent','failed','delivered','read'].includes(event.status)) return;
  const projection = { id:event.id,status:event.status,timestamp:event.timestamp,recipient_id:clean(event.recipient_id),
    recipient_user_id:clean(event.recipient_user_id,155), pricing:event.pricing && {
      category:clean(event.pricing.category), type:clean(event.pricing.type),
      billable:typeof event.pricing.billable === 'boolean' ? event.pricing.billable : undefined,
      subtype:clean(event.pricing.subtype) } };
  for (const thread of data.threads) {
    const message = thread.messages.find(m=>m.providerId === event.id && m.direction === 'out');
    if (!message) continue;
    if ((event.recipient_user_id && thread.participant !== event.recipient_user_id) ||
      (event.recipient_id && thread.phone && event.recipient_id !== thread.phone)) return;
    if (states.indexOf(event.status) > states.indexOf(message.status)) message.status = event.status;
    if (['read','delivered'].includes(event.status) && /^\d{1,12}$/.test(event.timestamp)) {
      const stamp=Number(event.timestamp)*1000;
      if (stamp>=message.at-1000) message.deliveredAt=Math.min(message.deliveredAt ?? Infinity,stamp);
    }
    if (projection.pricing && ['read','delivered'].includes(event.status)) message.pricing = projection.pricing;
    return;
  }
  if (!data.orphans.some(x=>x.id===event.id && x.status===event.status)) data.orphans.push(projection);
  data.orphans = data.orphans.slice(-512);
}
function receive(data, v, msg, origin, now, history) {
  if (!id(msg?.id) || !/^\d{1,12}$/.test(msg.timestamp)) return;
  const at = Number(msg.timestamp)*1000;
  if (at > now + 60000 || at <= 0) return;
  const echo = origin === 'echo', imported = origin === 'history';
  if (imported && (at < data.connection.connectedAt - 180*DAY || at > data.connection.connectedAt)) return;
  const phone = imported ? history.context?.wa_id || history.id : echo ? msg.to : msg.from;
  const bsuid = imported ? history.context?.user_id : echo ? msg.to_user_id : msg.from_user_id;
  const contact = Array.isArray(v.contacts) && v.contacts.find(c=>c && (bsuid ? c.user_id===bsuid : phone && c.wa_id===phone));
  const identity = bsuid || contact?.user_id;
  if (identity && !validUser(identity)) return;
  const who = identity || (validNumber(phone) ? phone : null);
  if (!who || data.threads.some(t=>t.messages.some(m=>m.providerId===msg.id))) return;
  const sender = data.connection.phoneNumberId;
  const saved = data.connection.history && data.features.history && data.contactBook?.find(row=>
    row.sender===sender && row.epoch===data.connection.connectedAt && row.participant===who && !row.removed);
  const scope = data.connection.portfolioId;
  let t = data.threads.find(x=>x.participant===who && x.sender===sender && x.scope===scope);
  if (!t) {
    t = { id:randomUUID(),participant:who,sender,scope,phone:validNumber(phone)?phone:'',
      name:clean(contact?.profile?.name) || saved?.name || 'WhatsApp client',version:0,windowUntil:0,unread:0,status:'open',
      consent:{utility:false,marketing:false},blocked:false,assignee:'',labels:[],messages:[],notes:[],source:'WhatsApp' };
    if (t.phone) for (const other of data.threads) {
      if (other.phone!==t.phone || other.sender!==sender || other.scope!==scope) continue;
      t.identityReview=other.identityReview=true;
      other.version++;
      cancel(data,other,true);
    }
    data.threads.push(t);
  }
  const direction = echo || (imported && !(msg.from_user_id || (phone && msg.from===phone))) ? 'out' : 'in';
  const body = clean(msg.text?.body || msg.button?.text || msg.interactive?.button_reply?.title ||
    msg.interactive?.list_reply?.title || msg[msg.type]?.caption,4096);
  const kind = clean(msg.type,25) || 'unsupported';
  t.messages.push({id:msg.id, providerId:msg.id, text:body || '['+kind+']', direction, at, origin, kind,
    status:direction==='in'?'received':'sent'});
  t.messages.sort((a,b)=>a.at-b.at);
  if (imported) return;
  if (!echo && t.name==='WhatsApp client' && clean(contact?.profile?.name)) t.name=clean(contact.profile.name);
  t.version++;
  cancel(data,t);
  if (echo) { t.handoff = true; return; }
  if (at < Math.floor(data.connection.connectedAt/1000)*1000) return;
  t.windowUntil = Math.max(t.windowUntil,Math.min(at,now)+DAY);
  t.unread++;
  t.snoozeUntil = null;
  t.status = 'open';
  if ([body, msg.button?.payload, msg.interactive?.button_reply?.id].some(x=>HIDE.test(clean(x)))) {
    block(data,t,now);
    if (t.phone) for (const other of data.threads) {
      if (other!==t && other.phone===t.phone && other.sender===sender && other.scope===scope) block(data,other,now);
    }
    return;
  }
  if (t.blocked || t.identityReview || !body || !['text','interactive','button'].includes(kind)) return;
  const ref = msg.referral;
  let referral;
  if (ref?.source_type === 'ad') {
    referral = {source_id:clean(ref.source_id),ctwa_clid:clean(ref.ctwa_clid,512),source_type:'ad'};
    t.referral ||= referral;
    if (!t.client) t.source = /instagram/i.test(ref.source_url || '') ? 'Instagram ad' : 'WhatsApp ad';
  }
  wedding.ingest(data,t,{id:msg.id,text:body,referral,at,name:t.name,phone:t.phone,participant:who},now);
  if (t.client?.priority && !t.assignee) t.assignee = data.agents[0]?.id || '';
}
function contactSync(data,events) {
  if (!data.features.history || !data.connection.history || data.connection.mode!=='coexistence') return;
  const sender=data.connection.phoneNumberId, epoch=data.connection.connectedAt;
  const book=data.contactBook ||= [];
  for (const item of events) {
    if (item?.type!=='contact' || !['add','remove'].includes(item.action) || !item.contact) continue;
    const {user_id:user,phone_number:phone,full_name:name}=item.contact;
    const participant=validUser(user)?user:!user && validNumber(phone)?phone:null;
    const timestamp=Number(item.metadata?.timestamp);
    if (!participant || !Number.isSafeInteger(timestamp) || timestamp<=0) continue;
    let saved=book.find(row=>row.sender===sender && row.participant===participant && row.epoch===epoch);
    if (saved && (saved.timestamp>timestamp || (saved.timestamp===timestamp && saved.removed))) continue;
    if (!saved) { saved={sender,epoch,participant};book.push(saved); }
    const removed=item.action==='remove';
    Object.assign(saved,{removed,timestamp,name:removed?'':clean(name)});
    // Imported labels are display hints only. They never merge CRM records,
    // create sales enquiries, grant consent or extend a reply window.
    const thread=data.threads.find(t=>t.sender===sender && t.participant===participant);
    if (thread && !thread.client && (thread.name==='WhatsApp client' || thread.importedLabel)) {
      thread.importedLabel=!removed;
      thread.name=saved.name || 'WhatsApp client';
    }
  }
}
function apply(data, change, now) {
  const v = change.value;
  const array = x=>Array.isArray(x)?x:[];
  if (change.field==='messages') {
    for (const m of array(v.messages)) receive(data,v,m,'live',now);
    for (const s of array(v.statuses)) status(data,s);
  } else if (change.field==='smb_message_echoes') {
    for (const m of array(v.message_echoes)) receive(data,v,m,'echo',now);
  } else if (change.field==='smb_app_state_sync') {
    contactSync(data,array(v.state_sync));
  } else if (change.field==='history' && data.features.history && data.connection.history && data.connection.mode==='coexistence') {
    const sync = data.history ||= { chunks:[],progress:0 };
    if (now >= data.connection.connectedAt+DAY) { sync.expired = true; return; }
    for (const batch of array(v.history)) {
      if (batch?.errors) { sync.denied = true; continue; }
      const info = batch?.metadata;
      if (!Number.isSafeInteger(info?.chunk_order) || !Number.isSafeInteger(info?.phase)) continue;
      if (info.chunk_order<0 || info.chunk_order>10000 || info.phase<0 || info.phase>10) continue;
      const key = info.phase + '/' + info.chunk_order;
      if (!sync.chunks.includes(key)) sync.chunks.push(key);
      const seen=new Set(sync.chunks.filter(x=>x.startsWith(info.phase+'/')).map(x=>Number(x.split('/')[1])));
      sync.gaps ||= {};
      sync.gaps[info.phase]=Array.from({length:Math.max(...seen)},(_,i)=>i+1).filter(x=>!seen.has(x));
      if (Number.isFinite(info.progress)) sync.progress=Math.min(100,Math.max(sync.progress,info.progress));
      for (const t of array(batch.threads)) for (const m of array(t?.messages)) receive(data,v,m,'history',now,t);
    }
  } else if (change.field === 'message_template_status_update' || change.field==='message_template_quality_update') {
    const t = data.templates.find(x=>x.name===v.message_template_name && x.language===v.message_template_language);
    if (t && change.field==='message_template_status_update') t.status = v.event==='APPROVED' ? 'PENDING_REVIEW' : clean(v.event);
    if (t && change.field==='message_template_quality_update') t.quality=clean(v.new_quality_score);
  } else if (change.field==='account_update' && ['PARTNER_REMOVED','DELETED','DISABLED','ACCOUNT_RESTRICTED','REVOKED'].includes(v.event)) {
    data.connection = {connected:false,state:'revoked',lastEpoch:data.connection.connectedAt};
    data.signup = null;
  }
}
function webhook({store, secret, token, drain}) {
  if (!secret || !token || secret===token) throw new Error('Missing independent webhook credentials');
  const router = express.Router();
  router.get('/',(req,res)=>{
    const q=req.query, challenge=q['hub.challenge'];
    if (q['hub.mode']!=='subscribe' || typeof q['hub.verify_token']!=='string' ||
      !timingSafeEqual(Buffer.from(digest(q['hub.verify_token'])),Buffer.from(digest(token))) ||
      typeof challenge!=='string' || !/^\d{1,64}$/.test(challenge)) return res.sendStatus(403);
    res.type('text/plain').send(challenge);
  });
  router.post('/',express.raw({type:'application/json',limit:'100kb',inflate:false}),(req,res)=>{
    if (!verifySignature(req.body,req.get('X-Hub-Signature-256'),secret)) return res.sendStatus(403);
    try { intake(store, JSON.parse(req.body.toString('utf8'))); }
    catch(e) { return res.sendStatus(e instanceof SyntaxError || e instanceof TypeError ? 400 : 503); }
    res.status(200).end();
    setImmediate(drain);
  });
  return router;
}
module.exports = {webhook,intake,apply,status,block,cancel,DAY};
