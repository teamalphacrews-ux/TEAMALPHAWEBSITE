import test from 'node:test';
import assert from 'node:assert/strict';
import { buildContactDirectory, contactDirectoryType, contactDisplayName } from '../src/admin/components/contacts/contactDirectoryData.js';

const contacts = [
  { firstName: '  Zoë ', lastName: ' Bailey', email: 'zoe@studio.test', phone: '+91 (98765) 43210', createdAt: '2025-10-01T18:00:00Z' },
  { firstName: 'Élodie', lastName: 'Cruz', contactType: ' Lead ', company: 'Élan Photography', createdAt: '2025-10-01T10:00:00Z' },
  { name: 'Arun  Kumar', contactType: 'Supplier', createdAt: '2025-11-01' },
  { company: 'Studio 10', contactType: 'other', createdAt: 'invalid' },
  { fullName: 'Studio 2', contactType: 'CLIENT' },
];

test('all records belong to exactly one type including legacy contacts and the backend default', () => {
  const { counts, visible } = buildContactDirectory(contacts);
  assert.deepEqual(counts, { All: 5, Client: 2, Lead: 1, Other: 2 });
  assert.equal(contactDirectoryType({ contactType: '' }), 'Client');
  for (const type of ['Client', 'Lead', 'Other']) {
    const part = buildContactDirectory(contacts, { type });
    assert.equal(part.visible.length, counts[type]);
    assert.ok(part.visible.every(contact => contactDirectoryType(contact) === type));
    assert.deepEqual(part.counts, counts);
  }
  assert.deepEqual(new Set(visible), new Set(contacts));
});

test('display and alphabetical ordering use canonical or legacy names and natural numbering', () => {
  assert.deepEqual(buildContactDirectory(contacts).visible.map(contactDisplayName), ['Arun Kumar', 'Élodie Cruz', 'Studio 2', 'Studio 10', 'Zoë Bailey']);
  assert.equal(contactDisplayName({ firstName: 'Isha', name: 'Old name' }), 'Isha');
  assert.equal(contactDisplayName({ email: 'legacy@studio.test' }), 'legacy@studio.test');
  assert.equal(contactDisplayName({}), 'Unnamed contact');
  assert.equal(contacts[0].email, 'zoe@studio.test');
});

test('search normalizes Latin accents, case and whitespace while respecting other writing systems', () => {
  for (const term of [' ZOE    bAiLeY ', 'ZOE@STUDIO.TEST', '9876543210', '987-654-3210', '+91 98765']) {
    assert.deepEqual(buildContactDirectory(contacts, { query: term }).visible, [contacts[0]]);
  }
  assert.deepEqual(buildContactDirectory(contacts, { query: ' elan ' }).visible, [contacts[1]]);
  assert.deepEqual(buildContactDirectory(contacts, { query: 'ARUN KUMAR' }).visible, [contacts[2]]);
  assert.deepEqual(buildContactDirectory(contacts, { query: 'Studio', type: 'Other' }).visible, [contacts[3]]);
  assert.deepEqual(buildContactDirectory(contacts, { query: 'office 98765' }).visible, []);
  const devanagari = [{ firstName: 'कला' }, { firstName: 'किला' }];
  assert.deepEqual(buildContactDirectory(devanagari, { query: 'किला' }).visible, [devanagari[1]]);
});

test('recent and oldest sort by creation time, keeping unknown dates last and all records intact', () => {
  assert.deepEqual(buildContactDirectory(contacts, { sort: 'recent' }).visible, [contacts[2], contacts[0], contacts[1], contacts[3], contacts[4]]);
  assert.deepEqual(buildContactDirectory(contacts, { sort: 'oldest' }).visible, [contacts[1], contacts[0], contacts[2], contacts[3], contacts[4]]);
  assert.deepEqual(buildContactDirectory(), { visible: [], counts: { All: 0, Client: 0, Lead: 0, Other: 0 } });
});
