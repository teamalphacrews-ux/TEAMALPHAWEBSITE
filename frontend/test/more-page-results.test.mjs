import assert from 'node:assert/strict';
import test from 'node:test';
import { findMenuPages } from '../src/admin/components/common/morePageSearch.js';

const contacts = { name: 'Contacts', path: '/admin/contacts' };
const enquiries = { name: 'Enquiries', path: '/admin/crm' };
const chat = { name: 'Team chat', path: '/admin/team-chat' };
const sections = [
  { id: 'workspace', name: 'Workspace', label: 'कार्यक्षेत्र', items: [enquiries, contacts] },
  { id: 'communication', name: 'Communication', label: 'संचार', items: [chat] },
];

test('page finder matches translated labels, English group names and familiar terms', () => {
  const pages = query => findMenuPages(sections, { language: 'hi' }, query).flatMap(group => group.items);
  assert.deepEqual(pages('संपर्क'), [contacts]);
  assert.deepEqual(pages('  WoRkSpAcE '), [enquiries, contacts]);
  assert.deepEqual(pages('कार्यक्षेत्र'), [enquiries, contacts]);
  assert.deepEqual(pages('clients'), [contacts]);
  assert.deepEqual(pages('meetings'), [chat]);
  assert.deepEqual(pages('crm'), [enquiries]);
  assert.deepEqual(pages('follow    up'), [enquiries]);
  assert.deepEqual(pages('calls'), [chat]);
});

test('page finder preserves authorized items, deduplicates paths and ignores absent entries in saved order', () => {
  const prefs = { sidebarSort: 'custom', sidebarOrder: ['/admin/settings', contacts.path, enquiries.path] };
  const withDuplicate = [...sections, { id: 'duplicates', name: 'Other', items: [contacts] }];
  const visible = findMenuPages(withDuplicate, prefs, '  ');
  assert.equal(visible.length, 2);
  assert.deepEqual(visible[0].items, [contacts, enquiries]);
  assert.equal(visible[1].items[0], chat);
  assert.deepEqual(sections[0].items, [enquiries, contacts]);
  assert.deepEqual(findMenuPages(sections, prefs, 'Settings'), []);
  assert.deepEqual(findMenuPages(sections, prefs, 'quotes'), []);
  assert.deepEqual(findMenuPages([], prefs, ''), []);
});
