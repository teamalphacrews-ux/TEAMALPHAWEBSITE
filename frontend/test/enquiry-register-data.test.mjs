import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEnquiryRegister, registerStages } from '../src/admin/components/studio/enquiryRegisterData.js';

const clock = { today: '2026-12-03', timezone: 'America/Los_Angeles' };
const leads = [
  { name: 'Legacy client', totalAmount: 10 },
  { name: 'Follow up', status: 'Meeting', totalAmount: 90, followUpDate: '2026-12-03T00:00:00Z' },
  { name: 'Later', status: 'Negotiation', projectName: 'Garden portraits', followUpDate: '2026-12-07' },
  { name: 'Booked client', status: 'Converted', quotationNumber: 'Quote-42', totalAmount: 1000, followUpDate: '2026-11-15' },
  { name: 'Closed', status: 'Archived', followUpDate: '2026-11-01' },
  { name: 'Overdue', status: 'Follow-up', followUpDate: '2026-12-02' },
];

test('counts match each stage filter and old enquiries participate in New and attention', () => {
  const register = buildEnquiryRegister(leads, clock);
  const names = status => buildEnquiryRegister(leads, { ...clock, status }).filtered.map(row => row.name);
  for (const stage of registerStages) assert.equal(names(stage).length, register.stageCounts[stage], stage);
  assert.deepEqual(names('New'), ['Legacy client']);
  assert.deepEqual(names('Attention'), ['Legacy client', 'Follow up', 'Overdue']);
  assert.equal(register.openValue, 100);
});

test('enquiry search trims and ignores case across clients, related projects and quote references', () => {
  for (const [query, name] of [['  LEGACY CLIENT  ', 'Legacy client'], [' GARDEN PORTRAITS ', 'Later'], [' QUOTE-42  ', 'Booked client']]) {
    const { filtered } = buildEnquiryRegister(leads, { ...clock, query });
    assert.deepEqual(filtered.map(row => row.name), [name]);
  }
  assert.equal(buildEnquiryRegister(leads, { ...clock, query: '  LEGACY  ', status: 'Converted' }).filtered.length, 0);
});

test('follow-up sort prioritizes actionable days and keeps undated and inactive records in stable order', () => {
  const { filtered, followUpFor } = buildEnquiryRegister(leads, { ...clock, sort: 'followup' });
  assert.deepEqual(filtered.map(row => row.name), ['Overdue', 'Follow up', 'Later', 'Legacy client', 'Booked client', 'Closed']);
  assert.deepEqual(followUpFor(leads[1]), { day: '2026-12-03', timing: 'today' });
  assert.deepEqual(followUpFor(leads[3]), { day: '2026-11-15', timing: 'inactive' });
  assert.equal(leads[0].name, 'Legacy client');
});
