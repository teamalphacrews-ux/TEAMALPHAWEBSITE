import assert from 'node:assert/strict';
import test from 'node:test';
import { groupTasksByClient, indexTaskClients, taskProjectLabel } from '../src/admin/utils/taskClientGroups.js';

test('tasks group by contact across projects and keep stable client labels after filtering', () => {
  const wedding = { _id: 'wedding', name: 'Anika & Rohan', contactId: 'anika', projectName: 'Wedding' };
  const portraits = { _id: 'portraits', name: 'Portrait enquiry', contactId: 'anika', projectName: 'Portraits' };
  const tasks = [
    { _id: 'video', lead: wedding },
    { _id: 'photos', lead: portraits._id },
    { _id: 'album', lead: { _id: 'other', name: 'Anika & Rohan', contactId: 'another-client' } },
  ];
  const clients = indexTaskClients(tasks, task => task.lead === portraits._id ? portraits : task.lead);

  const groups = groupTasksByClient([tasks[1], tasks[2], tasks[0]], clients);
  assert.deepEqual(groups.map(group => [group.name, group.tasks.map(task => task._id)]), [
    ['Anika & Rohan', ['photos', 'video']],
    ['Anika & Rohan', ['album']],
  ]);
  assert.equal(groupTasksByClient([tasks[1]], clients)[0].name, 'Anika & Rohan');
  assert.equal(taskProjectLabel(tasks[1], portraits), 'Portraits');
});

test('contact names take precedence and legacy, missing and unlinked records remain visible', () => {
  const tasks = [
    { _id: 'unlinked', lead: null },
    { _id: 'old', lead: { _id: 'lead', name: 'Legacy client' } },
    { _id: 'stale', lead: 'missing' },
    { _id: 'first', lead: { _id: 'project1', name: 'Old name', contactId: 'contact' } },
    { _id: 'second', lead: { _id: 'project2', contactId: { _id: 'contact', firstName: 'Isha', lastName: 'Rao' } } },
  ];
  const clients = indexTaskClients(tasks, task => typeof task.lead === 'object' && task.lead);
  assert.deepEqual(groupTasksByClient(tasks, clients).map(group => [group.name, group.tasks.length]), [
    ['Legacy client', 1],
    ['Linked client', 1],
    ['Isha Rao', 2],
    ['Unlinked tasks', 1],
  ]);
});
