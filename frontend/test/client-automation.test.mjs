import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceReport, salesQueue } from '../src/admin/components/studio/enquirySources.js';
import { crewPermission } from '../src/admin/components/operations/crewConsent.js';
import { scheduleKeys, schedules, automationKeys, messageStates, messageLabels, recipient, activityPath,
  unavailableReason, ownerReady, ownerChanged, changeOwnerNumber, enquiryPreferences, automationPreferences } from '../src/admin/components/studio/whatsappSchedules.js';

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
  assert.deepEqual(scheduleKeys(channels,form,true),form);
  const selected=scheduleKeys(channels,form,true,{whatsappReply:'approved',whatsappQuote:'approved',whatsappReceipt:'approved'});
  assert.deepEqual(selected,{...form,whatsappQuote:true});
  const paused=scheduleKeys(channels,selected,false);
  assert.equal(paused.ownerAlert,true);assert.equal(paused.version,4);
  assert.ok(schedules.every(([,options])=>options.every(([key])=>paused[key]===false)));
  assert.equal(activityPath({task:'a',invoice:'b'}),'/admin/post-production?task=a');
  assert.equal(activityPath({quotation:'c'}),'/admin/quotations?quote=c');
  assert.equal(messageStates.delivered,'Delivered');
});

const legacy = ['whatsappReply', 'whatsappPayment', 'whatsappQuote', 'whatsappQuoteReminder', 'whatsappInvoice',
  'whatsappInvoiceReminder', 'whatsappReceipt', 'whatsappDelivery', 'whatsappDeliveryReminder'];
const added = ['whatsappOwnerAlert', 'whatsappWelcome', 'whatsappCrewAssignment', 'whatsappEditorAssignment', 'whatsappEventReminder'];
const all = value => Object.fromEntries(automationKeys.map(key => [key, value]));
const form = { version: 9, followUpDays: 2, enabled: true, ownerAlert: true, emailReply: true, autoAssign: false,
  ...all(false), whatsappOwnerConsent: false, whatsappOwnerPhone: '', path: '/enquiry/fictional' };
const ready = { ...all(true), whatsappSender: true, whatsappCallback: true, httpsLinks: true, payment: true, autoAssign: true };
const owner = { ...form, whatsappOwnerConsent: true, whatsappOwnerPhone: '+1 (202) 555-0111' };

test('Telnyx requires verification for each new switch and preserves existing switches until the owner turns them off', () => {
  const channels = { ...ready, whatsappProvider: 'telnyx' };
  const on = { ...owner, ...all(true) };
  for (const key of automationKeys) {
    assert.match(unavailableReason(key, channels, owner, null), /Verify the sender/);
    assert.match(unavailableReason(key, channels, on, null, owner), /Verify the sender/);
    assert.equal(unavailableReason(key, channels, on, null), '');
    assert.equal(unavailableReason(key, { ...channels, whatsappProvider: 'meta' }, owner, null), '');
    assert.equal(unavailableReason(key, channels, owner, { [key]: 'approved' }), '');
    assert.ok(unavailableReason(key, channels, owner, { [key]: 'unavailable' }));
  }
  assert.deepEqual(scheduleKeys(channels, owner, true), owner);
  assert.deepEqual(scheduleKeys(channels, owner, true, all('approved')), on);
  assert.deepEqual(scheduleKeys({ ...channels, whatsappSender: false }, on, false), owner);
  const changed = { ...on, whatsappOwnerPhone: '+12025550112' };
  assert.match(unavailableReason('whatsappOwnerAlert', channels, changed, null, on), /Verify the sender/);
  assert.equal(unavailableReason('whatsappOwnerAlert', channels, changed, all('approved'), on), '');
  assert.equal(scheduleKeys(channels, form, true, all('approved')).whatsappOwnerAlert, false);
});

test('all 14 choices have unique labels, distinct audiences and no activation from defaults', () => {
  assert.deepEqual([...automationKeys].sort(), [...legacy, ...added].sort());
  assert.equal(new Set(automationKeys.map(key => messageLabels[key])).size, 14);
  assert.deepEqual(added.map(recipient), ['Owner', 'Client', 'Crew', 'Crew', 'Client']);
  assert.notEqual(messageLabels.ownerAlert, messageLabels.whatsappOwnerAlert);
  assert.ok(legacy.every(key => recipient(key) === 'Client'));
  assert.deepEqual(scheduleKeys(ready, owner, true), owner);
  assert.deepEqual(scheduleKeys(ready, owner, true, {}), owner);
  assert.deepEqual(scheduleKeys(ready, owner, true, all('approved')), { ...owner, ...all(true) });
  assert.deepEqual(scheduleKeys({}, { ...owner, ...all(true) }, false), owner);
});

test('bulk selection rejects missing or failed verification and retains saved switches for explicit withdrawal', () => {
  for (const key of automationKeys) {
    for (const state of ['ineligible', 'missing', 'unavailable', 'unknown', undefined]) {
      const templates = { ...all('approved'), [key]: state };
      assert.ok(unavailableReason(key, ready, owner, templates));
      assert.equal(scheduleKeys(ready, owner, true, templates)[key], false);
      assert.equal(scheduleKeys(ready, { ...owner, [key]: true }, true, templates)[key], true);
    }
    assert.equal(scheduleKeys({ ...ready, [key]: false }, owner, true, all('approved'))[key], false);
    assert.equal(unavailableReason(key, ready, owner, null), '');
  }
  for (const field of ['whatsappSender', 'whatsappCallback']) {
    assert.deepEqual(scheduleKeys({ ...ready, [field]: false }, owner, true, all('approved')), owner);
  }
});

test('closed forms, plan limits and owner consent constrain both individual and bulk choices', () => {
  const closed = scheduleKeys(ready, { ...owner, enabled: false }, true, all('approved'));
  assert.equal(closed.whatsappReply, false);
  assert.equal(closed.whatsappOwnerAlert, false);
  assert.equal(closed.whatsappWelcome, true);
  const starter = scheduleKeys({ ...ready, autoAssign: false, payment: false }, owner, true, all('approved'));
  assert.deepEqual(automationKeys.filter(key => !starter[key]), ['whatsappEventReminder', 'whatsappQuoteReminder',
    'whatsappCrewAssignment', 'whatsappEditorAssignment', 'whatsappInvoiceReminder', 'whatsappPayment']);
  for (const invalid of [{}, { whatsappOwnerConsent: true }, { whatsappOwnerPhone: '+12025550112' },
    { whatsappOwnerConsent: 'true', whatsappOwnerPhone: '+12025550112' }, { whatsappOwnerConsent: true, whatsappOwnerPhone: '2025550112' }]) {
    const draft = { ...form, ...invalid };
    assert.equal(ownerReady(draft), false);
    assert.equal(scheduleKeys(ready, draft, true, all('approved')).whatsappOwnerAlert, false);
    assert.match(unavailableReason('whatsappOwnerAlert', ready, draft), /owner number/);
  }
});

test('owner number changes reset consent, require a fresh opt-in and preserve owner email preferences', () => {
  const on = { ...owner, whatsappOwnerAlert: true };
  const draft = changeOwnerNumber(on, '+1 202 555 0112');
  assert.equal(ownerChanged(on, draft), true);
  assert.equal(draft.whatsappOwnerConsent, false);
  assert.equal(draft.whatsappOwnerAlert, false);
  const replaced = automationPreferences(on, { ...draft, whatsappOwnerConsent: true, whatsappOwnerAlert: true });
  assert.equal(replaced.whatsappOwnerPhone, '+12025550112');
  assert.equal(replaced.whatsappOwnerConsent, true);
  const revoke = automationPreferences(on, changeOwnerNumber(on, ''));
  assert.equal(revoke.whatsappOwnerPhone, '');
  assert.equal(revoke.whatsappOwnerConsent, false);
  assert.equal(revoke.whatsappOwnerAlert, false);
  assert.equal(revoke.ownerAlert, true);
  assert.equal(revoke.version, on.version);
});

test('enquiry editor sends only its own preferences and automation edits omit unchanged private fields', () => {
  const saved = { ...owner, ...all(true) };
  const preferences = enquiryPreferences(saved, true);
  assert.deepEqual(preferences, { version: 9, followUpDays: 2, enabled: true, autoAssign: false,
    ownerAlert: true, emailReply: true, whatsappPayment: true, whatsappReply: true, rotate: true });
  const draft = { ...saved, whatsappEventReminder: false, whatsappQuote: false };
  assert.deepEqual(automationPreferences(saved, draft), { ...preferences, rotate: false, whatsappEventReminder: false, whatsappQuote: false });
});

test('activity distinguishes provider acceptance and routes new messages to the relevant record', () => {
  assert.equal(activityPath({ event: 'event', project: 'p', lead: 'l', photographer: 'c' }), '/admin/calendar?event=event');
  assert.equal(activityPath({ kind: 'whatsappWelcome', project: 'project', quotation: 'q', lead: 'l' }), '/admin/studio-projects/project');
  assert.equal(activityPath({ task: 'task', project: 'p', photographer: 'c' }), '/admin/post-production?task=task');
  assert.equal(activityPath({ photographer: 'c' }), '/admin/crew');
  assert.equal(activityPath({ lead: 'l&task=t' }), '/admin/crm?lead=l%26task%3Dt');
  assert.equal(activityPath({}), '');
  assert.equal(messageStates.submitted, 'Provider accepted');
  assert.equal(messageStates.unknown, 'Check with provider');
  assert.notEqual(messageStates.submitted, messageStates.delivered);
});

const member = { name: 'Mock Editor', email: 'fiction@example.test', phone: '+12025550112', status: 'Active' };
const granted = { ...member, whatsappAssignmentConsentAt: '2026-12-29T10:11:12Z' };
test('only a deliberate owner opt-in on an active crew profile with a valid phone produces a grant', () => {
  assert.deepEqual(crewPermission(null, member, 'owner').patch, {});
  assert.deepEqual(crewPermission(null, member, 'owner', 'true').patch, {});
  assert.deepEqual(crewPermission(null, member, 'owner', true).patch, { whatsappAssignmentConsent: true });
  for (const role of ['admin', 'staff', null]) {
    assert.equal(crewPermission(null, member, role, true).visible, false);
    assert.deepEqual(crewPermission(null, member, role, true).patch, {});
  }
  for (const patch of [{ status: 'Inactive' }, { phone: '2025550112' }, { phone: '' }]) {
    assert.deepEqual(crewPermission(null, { ...member, ...patch }, 'owner', true).patch, {});
  }
});

test('crew permission is bound to the active identity and cannot be transferred by editing a profile', () => {
  const formatted = { ...member, name: ' Mock Editor ', email: 'FICTION@example.test', phone: '+1 (202) 555-0112' };
  const unchanged = crewPermission(granted, formatted, 'owner');
  assert.equal(unchanged.checked, true);
  assert.deepEqual(unchanged.patch, {});
  for (const patch of [{ name: 'Another person' }, { email: 'other@example.test' }, { phone: '+12025550113' }, { status: 'Inactive' }]) {
    const changed = crewPermission(granted, { ...member, ...patch }, 'owner');
    assert.equal(changed.checked, false);
    assert.deepEqual(changed.patch, { whatsappAssignmentConsent: false });
  }
  for (const role of ['owner', 'admin']) {
    assert.deepEqual(crewPermission(granted, member, role, false).patch, { whatsappAssignmentConsent: false });
  }
  assert.deepEqual(crewPermission(granted, member, 'staff', false).patch, {});
  assert.equal(crewPermission(granted, { ...member, phone: '+12025550113' }, 'admin').editable, false);
  assert.equal(crewPermission({ ...granted, whatsappAssignmentRevokedAt: '2026-12-30' }, member, 'owner').checked, false);
});
