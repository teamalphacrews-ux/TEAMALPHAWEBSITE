import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { editableSidebarOrder, moreMenuSections, moveSidebarItem, moveSidebarItemTo, sidebarItemKey, sortSidebarItems } from '../src/utils/sidebarOrder.js';
import { normalizeOverviewPreferences } from '../src/utils/overviewPreferences.js';

const { parsePreferences } = createRequire(import.meta.url)('../../backend/utils/studioPreferences');
const projects = { name: 'Projects', path: '/admin/studio-projects' };
const enquiries = { name: 'Enquiries', path: '/admin/crm' };
const calendar = { name: 'Calendar', path: '/admin/calendar' };
const section = [projects, enquiries, calendar];
const contacts = { name: 'Contacts', path: '/admin/contacts' };
const invoices = { name: 'Invoices', path: '/admin/invoices' };
const finance = { name: 'Finance', path: '/admin/finance' };
const teamChat = { name: 'Team chat', path: '/admin/team-chat' };
const sections = [
  { id: 'workspace', name: 'Workspace', items: [projects, enquiries, contacts, calendar] },
  { id: 'billing', label: 'Billing & payments', items: [invoices, finance] },
  { id: 'communication', label: 'Communication', items: [teamChat] },
];

test('default, localized alphabetical and custom sorts preserve the authorized item set', () => {
  const order = ['/admin/users', calendar.path, '/admin/retired'];
  assert.deepEqual(sortSidebarItems(section, 'default', order), section);
  assert.deepEqual(sortSidebarItems(section, 'alphabetical', order, 'en'), [calendar, enquiries, projects]);
  const translated = [projects, enquiries, calendar].sort((a, b) => {
    const names = { Projects: 'प्रोजेक्ट', Calendar: 'कैलेंडर', Enquiries: 'पूछताछ' };
    return names[a.name].localeCompare(names[b.name], 'hi');
  });
  assert.deepEqual(sortSidebarItems(section, 'alphabetical', order, 'hi'), translated);
  assert.deepEqual(sortSidebarItems(section, 'custom', order), [calendar, projects, enquiries]);
  assert.deepEqual(section, [projects, enquiries, calendar]);
});

test('moving an item updates only the visible section and retains unsorted new pages', () => {
  const hidden = '/admin/finance', outside = '/admin/email';
  const order = [projects.path, outside, hidden, enquiries.path];
  const moved = moveSidebarItem(order, section, enquiries.path, -1);
  assert.deepEqual(moved, [enquiries.path, outside, hidden, projects.path, calendar.path]);
  assert.deepEqual(sortSidebarItems(section, 'custom', moved), [enquiries, projects, calendar]);
  assert.deepEqual(moveSidebarItem([], section, projects.path, 1), [enquiries.path, projects.path, calendar.path]);
  for (const [path, delta] of [[hidden, -1], [projects.path, -1], [calendar.path, 1], [calendar.path, -2]]) {
    assert.deepEqual(moveSidebarItem(order, section, path, delta), order);
  }
});

test('absolute moves insert at the final index in either direction and preserve hidden slots', () => {
  const order = Object.freeze([projects.path, finance.path, enquiries.path, calendar.path]);
  const visible = Object.freeze([...section]);
  assert.deepEqual(moveSidebarItemTo(order, visible, projects.path, 2), [enquiries.path, finance.path, calendar.path, projects.path]);
  assert.deepEqual(moveSidebarItemTo(order, visible, calendar.path, 0), [calendar.path, finance.path, projects.path, enquiries.path]);
  assert.deepEqual(moveSidebarItemTo(order, visible, projects.path, 1), moveSidebarItem(order, visible, projects.path, 1));
});

test('invalid or unchanged drop targets and unknown items leave the original order untouched', () => {
  const order = [projects.path, enquiries.path];
  for (const index of [-1, 1, 3, 0.5, NaN, Infinity, '0', null, undefined]) {
    assert.equal(moveSidebarItemTo(order, section, enquiries.path, index), order);
  }
  assert.equal(moveSidebarItemTo(order, section, finance.path, 0), order);
  assert.equal(moveSidebarItemTo(order, [], projects.path, 0), order);
  assert.equal(moveSidebarItem(order, section, projects.path, 2), order);
});

test('dragging a More group across multiple links keeps desktop and dock positions intact', () => {
  const [tiles, billing, communication] = moreMenuSections(sections, [calendar, projects]);
  const order = editableSidebarOrder([...sections, tiles], 'default', [], 'en');
  const moved = moveSidebarItemTo(order, tiles.items, sidebarItemKey(communication), 0);
  assert.deepEqual(sortSidebarItems(tiles.items, 'custom', moved), [communication, enquiries, contacts, billing]);
  assert.deepEqual(sortSidebarItems(sections[0].items, 'custom', moved), sections[0].items);
  assert.deepEqual(parsePreferences({ sidebarOrder: moved }).sidebarOrder, moved);
});

test('saved sorts round trip and legacy or invalid cached values use safe defaults', () => {
  const patch = { sidebarSort: 'custom', sidebarOrder: [calendar.path, projects.path] };
  const restored = normalizeOverviewPreferences(JSON.parse(JSON.stringify(parsePreferences(patch))));
  assert.equal(restored.sidebarSort, 'custom');
  assert.deepEqual(restored.sidebarOrder, patch.sidebarOrder);
  assert.equal(normalizeOverviewPreferences({}).sidebarSort, 'default');
  assert.deepEqual(normalizeOverviewPreferences({ sidebarOrder: [calendar.path, 'https://example.com', calendar.path] }).sidebarOrder, [calendar.path]);
  for (const invalid of [{ sidebarSort: 'random' }, { sidebarOrder: [calendar.path, calendar.path] }, { sidebarOrder: [null] }, { sidebarOrder: ['//example.com'] }, { sidebarOrder: Array.from({ length: 65 }, (_, i) => '/admin/item-' + i) }]) {
    assert.throws(() => parsePreferences(invalid), { status: 400 });
  }
});

test('More editor includes only authorized links outside the current dock and groups with visible links', () => {
  const [tiles, billing, communication] = moreMenuSections(sections, [calendar, finance]);
  assert.deepEqual(tiles.items, [projects, enquiries, contacts, billing, communication]);
  assert.deepEqual(billing.items, [invoices]);
  assert.deepEqual(communication.items, [teamChat]);
  assert.equal(billing.path, undefined);
  assert.deepEqual(moreMenuSections([sections[1]], [finance, invoices]), []);
  const restricted = moreMenuSections([sections[2]], []);
  assert.deepEqual(restricted[0].items, [communication]);
  assert.deepEqual(sections[1].items, [invoices, finance]);
});

test('moving a group then a page survives a server round trip without displacing docked pages', () => {
  const [tiles, billing] = moreMenuSections(sections, [calendar, projects]);
  const original = editableSidebarOrder([...sections, tiles], 'default', ['/admin/users'], 'en');
  const moved = moveSidebarItem(original, tiles.items, sidebarItemKey(billing), -1);
  const reordered = moveSidebarItem(moved, billing.items, finance.path, -1);
  const { sidebarOrder } = normalizeOverviewPreferences(parsePreferences({ sidebarSort: 'custom', sidebarOrder: reordered }));
  assert.ok(sidebarOrder.includes('/admin/users'));
  assert.deepEqual(sortSidebarItems(tiles.items, 'custom', sidebarOrder), [enquiries, billing, contacts, tiles.items[3]]);
  assert.deepEqual(sortSidebarItems(billing.items, 'custom', sidebarOrder), [finance, invoices]);
  assert.deepEqual(sortSidebarItems(sections[0].items, 'custom', sidebarOrder), sections[0].items);
  const restricted = moreMenuSections(sections.slice(1), [finance]);
  assert.deepEqual(sortSidebarItems(restricted[0].items, 'custom', sidebarOrder), restricted.slice(1));
  assert.deepEqual(restricted[1].items, [invoices]);
});

test('first arrow move starts with the visible sort, even with stale or full preferences', () => {
  const [tiles, billing, communication] = moreMenuSections(sections, [calendar, projects]);
  assert.deepEqual(sortSidebarItems(tiles.items, 'alphabetical'), [billing, communication, contacts, enquiries]);
  const stale = Array.from({ length: 64 }, (_, i) => '/admin/item-' + i);
  for (const mode of ['default', 'alphabetical', 'custom']) {
    const order = editableSidebarOrder([...sections, tiles], mode, stale, 'en');
    assert.equal(order.length, 64);
    const sorted = sortSidebarItems(tiles.items, mode, stale);
    const moved = moveSidebarItem(order, sorted, sidebarItemKey(sorted[1]), -1);
    assert.deepEqual(sortSidebarItems(tiles.items, 'custom', moved), [sorted[1], sorted[0], ...sorted.slice(2)]);
    assert.deepEqual(parsePreferences({ sidebarOrder: moved }).sidebarOrder, moved);
    assert.deepEqual(sortSidebarItems(sections[1].items, 'custom', moved), sortSidebarItems(sections[1].items, mode));
  }
});
