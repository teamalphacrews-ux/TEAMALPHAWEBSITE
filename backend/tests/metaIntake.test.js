'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, a, b, message, payload, start, beginPath } = require('./metaWorkflowHarness');
const { simulatedAssets } = require('../services/metaConnect');
const tester = '12025550100', other = '12025550101';
function pins(h) {
  h.env.STUDIO_META_TEST_STUDIOS = JSON.stringify(Object.fromEntries([a, b].map((studio, i) => {
    const { portfolioId, businessAccountId, phoneNumberId } = simulatedAssets(studio._id);
    return [studio._id, { portfolioId, businessAccountId, phoneNumberId, recipient: i ? other : tester }];
  })));
}

test('pinned signup refuses history and strips foreign inbound, profile, receipt, opt-out and echo data', async () => {
  const h = fixture();
  pins(h);
  assert.equal((await h.call('/connection')).body.canHistory, false);
  assert.equal((await h.call(beginPath, { ...start, history: true })).status, 400);
  await h.connect();
  const mixed = message('Only the tester');
  const item = mixed.value.messages[0];
  mixed.value.contacts = [{ wa_id: other, profile: { name: 'Foreign' } },
    { wa_id: tester, profile: { name: 'Private' } }];
  mixed.value.messages.push({ ...item, from: other, id: 'foreign', text: { body: 'STOP' } },
    { ...item, from: undefined, from_user_id: 'IN.someone', id: 'unverified' });
  mixed.value.statuses = [{ id: 'unknown', recipient_id: other, timestamp: item.timestamp, status: 'read' }];
  const change = (field, data) => ({ field, value: {
    messaging_product: 'whatsapp', metadata: mixed.value.metadata, ...data } });
  const echo = change('smb_message_echoes', { message_echoes: [
    { ...item, id: 'other-echo', to: other }, { ...item, id: 'own-echo', to: tester, text: { body: 'Echo' } }] });
  const contact = change('smb_app_state_sync', { state_sync: [{ type: 'contact', action: 'add',
    metadata: { timestamp: item.timestamp }, contact: { phone_number: other, full_name: 'Foreign' } }] });
  const receipt = await h.post(payload([mixed, echo, contact]));
  assert.equal(receipt.status, 200);
  const db = h.stores[a._id];
  assert.deepEqual(db.Message.map(m => m.text).sort(), ['Echo', 'Only the tester']);
  assert.equal(db.Thread.length, 1);
  assert.equal(db.Suppression.length, 0);
  assert.doesNotMatch(JSON.stringify([db.Thread, db.Message]), /Foreign|Private|12025550101|IN\.someone/);
  assert.deepEqual(h.stores[b._id].Message, []);
  assert.ok(!h.calls.includes('smb_app_data'));
});

test('pinned receipt matches a unique business-scoped ID carried only by the verified contact', async () => {
  const h = fixture();
  pins(h);
  await h.connect();
  const inbound = message('Enquiry');
  const user = 'IN.ENT.testclient';
  inbound.value.contacts = [
    { wa_id: other, user_id: 'IN.other', profile: { name: 'Foreign' } },
    { wa_id: tester, user_id: user, profile: { name: 'Unnecessary' } },
  ];
  assert.equal((await h.post(payload([inbound]))).status, 200);
  const db = h.stores[a._id];
  assert.equal(db.Thread[0].participant, user);
  assert.doesNotMatch(JSON.stringify(db.Thread), /Unnecessary|Foreign|IN\.other|12025550101/);
  const [thread] = (await h.call('/inbox')).body.threads;
  h.changes.now += 2000;
  const result = await h.call('/threads/' + thread.id + '/send',
    { text: 'Confirmed', requestId: 'pinned-contact-send', version: thread.version });
  assert.equal(result.body.status, 'accepted');
  const outgoing = () => db.Message.find(row => row.direction === 'out');
  for (const [identity, expected] of [['IN.other', 'accepted'], [user, 'delivered']]) {
    const event = message();
    delete event.value.messages;
    event.value.statuses = [{ id: 'wamid.sent', status: 'delivered', recipient_id: tester,
      recipient_user_id: identity, timestamp: String(h.changes.now / 1000) }];
    assert.equal((await h.post(payload([event]))).status, 200);
    assert.equal(outgoing().status, expected);
  }
});

test('ambiguous contact mappings cannot assign a business-scoped identity to the pinned phone', async () => {
  for (const second of [{ wa_id: tester, user_id: 'IN.second' }, { wa_id: other, user_id: 'IN.first' }]) {
    const h = fixture();
    pins(h);
    await h.connect();
    const inbound = message();
    inbound.value.contacts = [{ wa_id: tester, user_id: 'IN.first' }, second];
    assert.equal((await h.post(payload([inbound]))).status, 200);
    assert.equal(h.stores[a._id].Thread[0].participant, tester);
  }
});

test('lapsed or unfinished workspaces withhold incoming content but honor authorized STOP across renewal', async () => {
  for (const state of [{ subscriptionStatus: 'expired' }, { subscriptionStatus: 'cancelled' },
    { subscriptionStatus: 'past_due' }, { subscriptionStatus: 'trialing', trialEndsAt: new Date(1) },
    { setupStep: 1 }, { subscriptionStatus: undefined }]) {
    const h = fixture();
    pins(h);
    await h.connect();
    const db = h.stores[a._id];
    Object.assign(h.workspaces[0], state);
    const foreign = message('STOP', 'foreign');
    foreign.value.messages[0].from = other;
    const withheld = message('Do not retain', 'hidden');
    withheld.value.statuses = [{ id: 'unknown', recipient_id: tester, status: 'delivered',
      timestamp: withheld.value.messages[0].timestamp }];
    assert.equal((await h.post(payload([foreign, withheld]))).status, 200);
    assert.equal(db.Suppression.length, 0);
    assert.equal((await h.post(payload([message('STOP', 'stop')]))).status, 200);
    assert.equal(db.Thread.length, 0);
    assert.equal(db.Message.length, 0);
    assert.equal(db.Suppression.length, 1);
    assert.doesNotMatch(JSON.stringify(db.Suppression), /1202555010|STOP|hidden/);
    Object.assign(h.workspaces[0], { subscriptionStatus: 'expired', setupStep: null, bonusUntil: new Date(Date.now() + 60000) });
    assert.equal((await h.post(payload([message('After renewal', 'later')]))).status, 200);
    assert.equal(db.Message.length, 1);
    assert.equal(db.Thread[0].blocked, true);
  }
});

test('an interrupted batch stays empty on storage failure and loses content when teardown wins', async () => {
  const h = fixture();
  await h.connect();
  const db = h.stores[a._id];
  const events = payload([message('Should not survive'), message('STOP', 'optout')]);
  h.registry.fenceIntake = async () => { throw new Error('Synthetic write failure'); };
  assert.equal((await h.post(events)).status, 503);
  assert.deepEqual([db.Thread.length, db.Message.length, db.Suppression.length], [0, 0, 0]);
  h.registry.fenceIntake = async () => false;
  assert.equal((await h.post(events)).status, 200);
  assert.deepEqual([db.Thread.length, db.Message.length, db.Suppression.length], [0, 0, 1]);
});

test('a long delivery rechecks its binding before each transaction', async () => {
  const h = fixture();
  await h.connect();
  const batch = message();
  const item = batch.value.messages[0];
  batch.value.messages = Array.from({ length: 26 }, (_, i) => ({ ...item, id: 'wamid.' + i }));
  const check = h.registry.fenceIntake;
  let count = 0;
  h.registry.fenceIntake = (binding, session) => ++count === 1 && check(binding, session);
  assert.equal((await h.post(payload([batch]))).status, 200);
  assert.equal(count, 2);
  assert.equal(h.stores[a._id].Message.length, 25);
  assert.equal(h.stores[a._id].Thread[0].unread, 25);
});
