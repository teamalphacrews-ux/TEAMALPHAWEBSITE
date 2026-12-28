import test from 'node:test';
import assert from 'node:assert/strict';
import { enquiryPriorities } from '../src/admin/components/studio/enquiryPriorities.js';

test('priorities use the studio day and give a reason without inferring value or marking calendar conflicts', () => {
  const records = [
    { _id: 'booked', status: 'Converted', eventDate: '2026-12-30', followUpDate: '2026-12-01' },
    { _id: 'new', status: 'New', createdAt: '2026-12-23', totalAmount: 900000 },
    { _id: 'today', status: 'Meeting', followUpDate: '2026-12-28T21:30:00Z' },
    { _id: 'late', status: 'New', followUpDate: '2026-12-28' },
    { _id: 'soon', status: 'Negotiation', eventDate: '2026-12-30' },
    { _id: 'earliest', status: 'New', followUpDate: '2026-12-10' },
  ];
  const rows = enquiryPriorities(records, records, '2026-12-29', 'Asia/Kolkata');
  assert.deepEqual(rows.map(row => row.lead._id), ['earliest', 'late', 'today', 'soon', 'new', 'booked']);
  assert.equal(rows[1].reason, 'Follow-up overdue by 1 day');
  assert.equal(rows[3].overlap, true);
  assert.equal(rows[5].overlap, false);
  assert.equal(records[0]._id, 'booked');
});

test('a search keeps other records hidden while a matching booked day still prompts a staffing check', () => {
  const wanted = { name: 'A', eventDate: '2026-12-29T00:00:00Z', status: 'New' };
  const other = { name: 'Other client', status: 'Converted', eventDate: '2026-12-29' };
  const rows = enquiryPriorities([wanted], [wanted, other], '2026-12-29', 'America/New_York');
  assert.equal(rows.length, 1);
  assert.ok(rows[0].overlap);
  assert.equal(rows[0].reason, 'Shoot requested for today');
  assert.doesNotMatch(JSON.stringify(rows), /Other client/);
});
