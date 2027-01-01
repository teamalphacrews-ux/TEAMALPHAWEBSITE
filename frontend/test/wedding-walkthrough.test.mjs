import test from 'node:test';
import assert from 'node:assert/strict';
import { albumItem, changeWedding, firstStep, portraits, weddingSummary } from '../src/saas/weddingSample.js';
import { instalments, sampleQuote, sampleSummary } from '../src/saas/clientPhoneSample.js';

test('the walkthrough defaults to the existing fictional Smart Link example', () => {
  const result = weddingSummary(firstStep);
  assert.equal(result.total, sampleQuote.totalPaise);
  assert.equal(result.paid, 0);
  assert.equal(result.balance, result.total);
  assert.deepEqual(result.schedule.map(item => item.amount), instalments.map(item => item.amountPaise));
  assert.equal(portraits.title, 'First look portraits');
  const published = ['quote', 'draft', 'issued', 'received', 'published'].reduce(changeWedding, firstStep);
  const final = weddingSummary(published);
  assert.equal(final.paid / 100, sampleSummary.invoice.paid);
  assert.equal(final.balance / 100, sampleSummary.invoice.balance);
  assert.equal(final.delivered, true);
  assert.doesNotMatch(JSON.stringify(final), /https?:|upi:|tel:|mailto:|token|paymentLink|@/i);
});

test('the album choice carries through acceptance, draft, issue, receipt and delivery', () => {
  let state = changeWedding(firstStep, 'album');
  const total = sampleQuote.totalPaise - albumItem[1] * 100;
  assert.equal(weddingSummary(state).total, total);
  assert.equal(weddingSummary(state).items.includes(albumItem), false);
  for (const phase of ['quote', 'draft', 'issued', 'received', 'published']) {
    state = changeWedding(state, phase);
    assert.equal(state.phase, phase);
    assert.equal(changeWedding(state, phase), state);
    assert.equal(changeWedding(state, 'album'), state);
    const result = weddingSummary(state);
    assert.equal(result.total, total);
    assert.deepEqual(result.schedule.map(row => row.amount), [7800000, 10400000, 7800000]);
    assert.equal(result.schedule.reduce((sum, row) => sum + row.amount, 0), total);
    assert.equal(result.paid, ['received', 'published'].includes(phase) ? 7800000 : 0);
    assert.equal(result.balance, total - result.paid);
    assert.equal(result.delivered, phase === 'published');
  }
  assert.deepEqual(changeWedding(state, 'reset'), firstStep);
});

test('back rewinds the simulation without changing the client phone example or double-counting payment', () => {
  assert.equal(changeWedding(firstStep, 'published'), firstStep);
  assert.equal(changeWedding(firstStep, 'back'), firstStep);
  const received = ['quote', 'draft', 'issued', 'received'].reduce(changeWedding, firstStep);
  const back = changeWedding(received, 'back');
  assert.equal(weddingSummary(back).paid, 0);
  assert.deepEqual(weddingSummary(changeWedding(back, 'received')), weddingSummary(received));
  assert.equal(sampleSummary.invoice.paid, 84000);
  assert.equal(sampleQuote.totalPaise, 28000000);
});
