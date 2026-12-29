'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { usage, withinBudget, campaign, collectDue } = require('../services/connectCampaigns');

const now = Date.UTC(2026, 11, 5, 12);
const owner = { id: 'demo-owner', owner: true };
const template = { name: 'demo_offer', language: 'en', parameters: [] };
const plan = { action: 'plan', name: 'Studio open day', template, threadIds: ['a', 'a', 'b', 'c', 'missing'] };
const participant = id => ({ id, participant: 'IN.' + id, status: 'open', market: 'TEST', messages: [], consent: { marketing: true } });
function fixture() {
  return {
    studioId: 'demo', connection: { connected: true, connectedAt: now }, features: { campaigns: true },
    threads: [participant('a'), { ...participant('b'), consent: { utility: true } }, participant('c')],
    templates: [{ ...template, category: 'MARKETING', status: 'APPROVED', body: 'Visit the studio.' }],
    campaigns: [], outbox: [],
  };
}
const apply = (data, body) => campaign(data, owner, body, now);
function schedule(data) {
  const { id } = apply(data, plan);
  apply(data, { action: 'approve', id, acceptUnknownCost: true });
  return apply(data, { action: 'schedule', id, scheduledAt: now + 1000 });
}
// Arbitrary integer units for a fictitious market only. These are not Meta rates.
const card = { currency: 'INR', market: 'TEST', validFrom: now - 1000, validUntil: now + 10000,
  ratesMinor: { service: 1, marketing: 5, utility: 2 } };

test('campaign management is owner-only and opt-in, with no unrestricted audience', () => {
  const data = fixture();
  assert.throws(() => campaign(data, { id: 'staff' }, plan, now), { status: 403 });
  data.features.campaigns = false;
  assert.throws(() => apply(data, plan), { status: 403 });
  data.features.campaigns = true;
  assert.throws(() => apply(data, { ...plan, threadIds: ['b'] }), { status: 409 });
  assert.throws(() => apply(data, { ...plan, threadIds: Array(251).fill('a') }), { status: 400 });
  assert.throws(() => apply(data, { ...plan, studioId: 'another' }), { status: 400 });
  data.templates[0].category = 'UTILITY';
  assert.throws(() => apply(data, plan), { status: 409 });
  assert.equal(data.campaigns.length, 0);
});

test('unpriced campaigns require approval, respect pause and cancel, and suppress same-recipient duplicates', () => {
  const data = fixture();
  data.threads[2].participant = data.threads[0].participant;
  const record = apply(data, plan);
  assert.equal(record.estimatedMinor, null);
  assert.deepEqual(record.threadIds, ['a']);
  const { id } = record;
  assert.throws(() => apply(data, { action: 'schedule', id, scheduledAt: now }), { status: 409 });
  assert.throws(() => apply(data, { action: 'approve', id }), { status: 409 });
  apply(data, { action: 'approve', id, acceptUnknownCost: true });
  apply(data, { action: 'schedule', id, scheduledAt: now });
  apply(data, { action: 'pause', id });
  assert.deepEqual(collectDue(data, now), []);
  apply(data, { action: 'cancel', id });
  assert.throws(() => apply(data, { action: 'approve', id, acceptUnknownCost: true }), { status: 409 });
});

test('collection rechecks permission, frequency limits, sender epoch and templates before queueing', () => {
  const data = fixture();
  const first = schedule(data);
  schedule(data);
  assert.deepEqual(collectDue(data, now), []);
  data.threads[2].consent.marketing = false;
  const due = collectDue(data, now + 1000);
  assert.equal(due.length, 1);
  assert.deepEqual({ ...due[0], requestId: true }, {
    threadId: 'a', actorId: owner.id, template, text: 'Visit the studio.', requestId: true, campaignId: first.id,
  });
  assert.deepEqual(collectDue(data, now + 1000), []);
  for (const change of [d => { d.templates[0].status = 'PAUSED'; }, d => { d.templates[0].body = 'Changed'; },
    d => { d.connection.connectedAt++; }, d => { d.features.campaigns = false; }, d => { d.agents = []; },
    d => { d.features.send = false; }]) {
    const studio = fixture();
    schedule(studio);
    change(studio);
    assert.deepEqual(collectDue(studio, now + 1000), []);
  }
});

test('monthly totals exclude imports and echoes, deduplicate receipts and keep unknown prices uncertain', () => {
  const data = fixture();
  data.billingTimeZone = 'Asia/Kolkata';
  data.rateCard = card;
  const row = { at: now, direction: 'out', status: 'delivered', pricing: { billable: true, category: 'utility' } };
  data.threads[0].messages.push({ ...row, providerId: '1' }, { ...row, status: 'read', providerId: '1' },
    { ...row, origin: 'history' }, { ...row, origin: 'echo' }, { ...row, direction: 'in' },
    { ...row, status: 'failed' }, { ...row, pricing: { subtype: 'free_tier' } });
  const u = usage(data, now);
  assert.equal(u.delivered, 2);
  assert.equal(u.failed, 1);
  assert.equal(u.free, 1);
  assert.equal(u.estimatedMinor, 2);
  data.threads[0].messages.push({ ...row, pricing: undefined }, { ...row, status: 'unknown', pricing: undefined });
  assert.equal(usage(data, now).estimatedMinor, null);
  assert.equal(usage(data, now).unknown, 1);
  assert.equal(usage(data, Date.UTC(2026, 11, 31, 18, 30)).delivered, 0);
});

test('optional cap blocks unknown costs, rate expiry, changed pricing and overspend without double counting reservations', () => {
  const data = fixture();
  assert.equal(withinBudget(data, now), true);
  apply(data, { action: 'budget', currency: 'INR', limitMinor: 10 });
  assert.equal(withinBudget(data, now), false);
  data.rateCard = card;
  assert.equal(withinBudget(data, now), true);
  assert.equal(withinBudget(data, card.validUntil), false);
  assert.equal(schedule(data).estimatedMinor, 10);
  data.rateCard = { ...card, ratesMinor: { ...card.ratesMinor, marketing: 6 } };
  assert.deepEqual(collectDue(data, now + 1000), []);
  const job = { id: '123', template };
  data.outbox.push(job);
  const t = data.threads[0];
  t.messages.push({ id: job.id, at: now, direction: 'out', status: 'queued' });
  assert.equal(withinBudget(data, now, t, job), true);
  assert.equal(withinBudget(data, now, t, { ...job, id: '456' }), false);
  apply(data, { action: 'budget', limitMinor: null });
  assert.equal(withinBudget(data, now), true);
});
