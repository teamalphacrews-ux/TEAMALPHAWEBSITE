import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceReport, salesQueue } from '../src/admin/components/studio/enquirySources.js';
import { scheduleKeys, schedules, messageStates, activityPath } from '../src/admin/components/studio/whatsappSchedules.js';

test('Telnyx only adds verified templates and still allows all nine switches to be disabled offline', () => {
  const keys = schedules.flatMap(([, items]) => items.map(([key]) => key));
  assert.equal(keys.length, 9);
  const states = value => Object.fromEntries(keys.map(key => [key, value]));
  const channels = { whatsappProvider: 'telnyx', ...states(true) };
  const form = { enabled: true, emailReply: true, ...states(false) };
  assert.deepEqual(scheduleKeys(channels, form, true), form);
  const ready = scheduleKeys(channels, form, true, states('approved'));
  assert.deepEqual(ready, { ...form, ...states(true) });
  const limited = scheduleKeys(channels, { ...form, enabled: false }, true,
    { ...states('approved'), whatsappQuote: 'ineligible', whatsappReceipt: 'unavailable', whatsappInvoice: 'missing' });
  assert.deepEqual(limited, { ...ready, enabled: false, whatsappReply: false, whatsappQuote: false,
    whatsappReceipt: false, whatsappInvoice: false });
  assert.deepEqual(scheduleKeys({ whatsappProvider: 'telnyx' }, ready, false), form);
});

test('enquiry source conversion includes archived enquiries in the denominator and scopes owner correctly', () => {
  const rows=[{source:'Referral',status:'Converted',salesOwner:'m'},{source:'Referral',status:'Archived'},
    {source:'Referral',status:'New',salesOwner:'s'},{status:'Meeting'}];
  assert.deepEqual(sourceReport(rows),[{source:'Referral',booked:1,open:1,count:3,rate:33.3},
    {source:'Not recorded',booked:0,open:1,count:1,rate:0}]);
  assert.deepEqual(salesQueue(rows,'mine','m'),[rows[0]]);
  assert.deepEqual(salesQueue(rows,'unassigned'),[rows[1],rows[3]]);
  assert.deepEqual(salesQueue(rows,'all'),rows);
});
test('bulk selection respects readiness and intake, and preserves separate form and email choices', () => {
  const form={enabled:false,ownerAlert:true,version:4,whatsappPayment:true};
  const channels={whatsappReply:true,whatsappQuote:true,whatsappReceipt:false};
  const selected=scheduleKeys(channels,form,true);
  assert.deepEqual(selected,{...form,whatsappQuote:true});
  const paused=scheduleKeys(channels,selected,false);
  assert.equal(paused.ownerAlert,true);assert.equal(paused.version,4);
  assert.ok(schedules.every(([,options])=>options.every(([key])=>paused[key]===false)));
  assert.equal(activityPath({task:'a',invoice:'b'}),'/admin/post-production?task=a');
  assert.equal(activityPath({quotation:'c'}),'/admin/quotations?quote=c');
  assert.equal(messageStates.delivered,'Delivered');
});
