import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTaskRegister } from '../src/admin/utils/taskRegister.js';

const base = { today: '2026-11-01', timezone: 'America/Los_Angeles', preferences: { dateFormat: 'iso' } };
const ids = rows => rows.map(task => task._id);
const tasks = [
  { _id: 'late', title: 'Deliver album', dueDate: '2026-11-01T01:00:00Z', lead: 'a' },
  { _id: 'today', title: 'Show film', dueDate: '2026-11-01T00:00:00Z', lead: { _id: 'a', contactId: { id: 'c', name: 'Zoë Martin' } } },
  { _id: 'last', title: 'Final copy', dueDate: '2026-11-07', lead: { _id: 'b', contactId: 'c' } },
  { _id: 'later', title: 'Print', dueDate: '2026-11-08', lead: 'stale' },
  { _id: 'unknown', title: 'Edit', dueDate: 'bad-date', lead: null, createdAt: '2026-12-01' },
  { _id: 'done', title: 'Signed off', status: 'completed', dueDate: '2026-10-20', lead: 'a' },
];
const leads = [{ _id: 'a', name: 'Wedding client', projectName: 'Désért wedding', contactId: 'c' }];

test('task deadlines use the studio calendar across DST, preserve saved date-only deadlines and ignore invalid values', () => {
  const data = buildTaskRegister(tasks, base);
  assert.deepEqual(data.dueFor(tasks[0]), { day: '2026-10-31', label: '2026-10-31', overdue: true });
  assert.deepEqual(data.dueFor(tasks[1]), { day: '2026-11-01', label: '2026-11-01', overdue: false });
  assert.deepEqual(data.dueFor(tasks[4]), { day: '', label: 'No due date', overdue: false });
  assert.deepEqual(ids(data.dueSoon), ['today', 'last']);
  assert.deepEqual(ids(data.overdue), ['late']);
  assert.deepEqual(ids(data.filteredTasks), ['done', 'late', 'today', 'last', 'later', 'unknown']);
  assert.equal(data.dueFor(tasks[5]).overdue, false);
  assert.deepEqual(ids(buildTaskRegister(tasks, { ...base, filter: 'overdue' }).filteredTasks), ['late']);
});

test('the next action and the commercial deadlines respect filters even when the list uses another sort', () => {
  const context = { ...base, leads, canEnquiries: true, canContacts: true, sort: 'newest', query: '  ZOE  MARTIN ' };
  const data = buildTaskRegister(tasks, context);
  assert.deepEqual(ids(data.nextTasks), ['late', 'today', 'last']);
  assert.equal(data.nextTask._id, 'late');
  assert.equal(data.taskGroups.length, 1);
  assert.equal(data.taskGroups[0].name, 'Zoë Martin');
  assert.deepEqual(ids(buildTaskRegister(tasks, { ...context, query: 'DESERT wedding', filter: 'completed' }).filteredTasks), ['done']);
  const unlinked = buildTaskRegister(tasks, { ...base, projectFilter: 'unassigned' });
  assert.equal(unlinked.nextTask._id, 'unknown');
  assert.deepEqual(unlinked.nextTasks, []);
  assert.deepEqual(ids(buildTaskRegister(tasks, { ...base, scopeDeadlines: false, projectFilter: 'unassigned' }).nextTasks), ['late', 'today', 'last', 'later']);
});

test('lead choices recover safe task links when the roster is missing and never disclose hidden client or enquiry names', () => {
  const records = [{ _id: 'work', title: 'Edit', lead: { id: 'old', name: 'Private enquiry', projectName: 'Secret venue', contactId: { id: 'c', name: 'Private contact' } } }];
  const restricted = buildTaskRegister(records, { ...base, leads });
  assert.deepEqual(restricted.filterProjects, []);
  assert.equal(restricted.taskGroups[0].name, 'Linked client');
  for (const query of ['Secret venue', 'Private contact', 'Private enquiry']) {
    assert.deepEqual(buildTaskRegister(records, { ...base, leads, query }).filteredTasks, []);
  }
  const readEnquiries = buildTaskRegister(records, { ...base, canEnquiries: true });
  assert.deepEqual(readEnquiries.filterProjects, [{ id: 'old', label: 'Secret venue' }]);
  assert.equal(readEnquiries.taskGroups[0].name, 'Private enquiry');
  const readContacts = buildTaskRegister(records, { ...base, canContacts: true, query: 'Private contact' });
  assert.deepEqual(ids(readContacts.filteredTasks), ['work']);
  assert.equal(readContacts.getProject(records[0]).name, undefined);
  assert.equal(buildTaskRegister(tasks, { ...base, leads, canEnquiries: true }).filterProjects.find(row => row.id === 'stale').label, 'Linked project');
});

test('two projects with different booking aliases group and search by their shared contact name', () => {
  const records = [
    { _id: 'wedding', lead: { _id: 'a', contactId: { _id: 'c', firstName: 'Mira', lastName: 'Shah' } } },
    { _id: 'reception', lead: { _id: 'b', contactId: 'c' } },
  ];
  const roster = [{ _id: 'a', name: 'Wedding booking', contactId: { _id: 'c' } }, { _id: 'b', name: 'Reception booking', contactId: 'c' }];
  const data = buildTaskRegister(records, { ...base, canEnquiries: true, canContacts: true, leads: roster, query: 'Mira Shah' });
  assert.deepEqual(data.taskGroups.map(group => [group.name, ids(group.tasks)]), [['Mira Shah', ['wedding', 'reception']]]);
});
