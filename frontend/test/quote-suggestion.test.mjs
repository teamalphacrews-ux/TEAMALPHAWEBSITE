import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestQuoteTemplate } from '../src/utils/quoteSuggestion.js';

const lead = { eventType: 'Wedding', remarks: 'Photography, a film and an album', enquiryBudget: 'not a number' };
const wedding = { name: 'Wedding collection', items: [
  { title: 'Photo', quantity: 1, unitPricePaise: 7000000 },
  { title: 'Film', quantity: 1, unitPricePaise: 6000000 },
  { title: 'Albums', quantity: 2, unitPricePaise: 1000000 },
] };

test('new quotation suggests a saved package by event and coverage without changing client or template', () => {
  const inputs = [lead, [{ name: 'Wedding · photos', items: wedding.items.slice(0,1) }, wedding]];
  const before = structuredClone(inputs);
  const suggestion = suggestQuoteTemplate(...inputs);
  assert.equal(suggestion.template.name, wedding.name);
  assert.deepEqual(suggestion.services, ['Photo','Film','Album']);
  assert.equal(suggestion.subtotal, 15000000);
  assert.deepEqual(inputs, before);
});

test('hidden, mismatched and unrelated packages never become recommendations', () => {
  for (const overrides of [{ name: 'Pre-wedding' }, { name: 'Family portraits' }, { archived: true },
    { name: 'Package A', title: 'Wedding photography' }, { items: [] }]) {
    assert.equal(suggestQuoteTemplate(lead, [{ ...wedding, ...overrides }]), null);
  }
  assert.equal(suggestQuoteTemplate({ ...lead, remarks: 'Drone coverage' }, [wedding]), null);
  assert.equal(suggestQuoteTemplate({ ...lead, status: 'Archived' }, [wedding]), null);
});
