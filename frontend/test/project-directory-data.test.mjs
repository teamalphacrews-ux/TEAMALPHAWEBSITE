import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProjectDirectory, projectClientName, projectDay, projectTaskProgress } from '../src/admin/components/projects/projectDirectoryData.js';

const projects = [
  { _id: 'p1', name: 'Event 12', status: 'Booked', type: 'Wedding', startDate: '2026-11-30T00:00:00.000Z', createdAt: '2026-09-01' },
  { _id: 'p2', name: 'Event 2', location: 'Púné', contactId: { _id: 'c', firstName: 'Zoë', lastName: 'Shah', email: 'ZS@example.test' }, createdAt: '2026-10-03' },
  { _id: 'p3', name: 'March ceremony', status: 'Completed', startDate: '2026-03-01', createdAt: '2026-10-01' },
  { _id: 'p4', name: 'Archived shoot', status: 'Archived' },
];
const ids = rows => rows.map(row => row._id);

test('active status counts match their filters, including legacy inquiries, and pins only count existing projects', () => {
  const options = { pinned: ['p1', 'p1', 'p4', 'deleted'] };
  const { visible, counts } = buildProjectDirectory(projects, options);
  assert.deepEqual(counts, { All: 3, Inquiry: 1, Booked: 1, Completed: 1, Pinned: 1 });
  assert.deepEqual(ids(visible), ['p1', 'p2', 'p3']);
  for (const [status, count] of Object.entries(counts)) {
    const results = buildProjectDirectory(projects, { ...options, status });
    assert.equal(results.visible.length, count);
    assert.deepEqual(results.counts, counts);
  }
  assert.deepEqual(ids(buildProjectDirectory(projects, { ...options, status: 'Pinned' }).visible), ['p1']);
});

test('schedule sorts by saved calendar day and unknown dates stay last in either date sort', () => {
  assert.equal(projectDay('2026-03-01T00:00:00.000Z').toISOString(), '2026-03-01T00:00:00.000Z');
  assert.equal(projectDay(new Date('2026-03-01')).getUTCDate(), 1);
  assert.equal(projectDay('2026-02-31'), null);
  const rows = [...projects, { _id: 'unknown', startDate: 'invalid' }];
  assert.deepEqual(ids(buildProjectDirectory(rows, { sort: 'schedule' }).visible), ['p3', 'p1', 'p2', 'unknown']);
  assert.deepEqual(ids(buildProjectDirectory(rows, { sort: 'recent' }).visible), ['p2', 'p3', 'p1', 'unknown']);
  assert.deepEqual(ids(buildProjectDirectory(projects, { sort: 'name', pinned: ['p1'] }).visible), ['p2', 'p1', 'p3']);
  assert.equal(projects[0]._id, 'p1');
});

test('active ordering puts pins first, then active shoots in schedule order; schedule ordering ignores pin and completion state', () => {
  const rows = [...projects, { _id: 'soon', status: 'Inquiry', startDate: '2026-10-01' }];
  assert.deepEqual(ids(buildProjectDirectory(rows).visible), ['soon', 'p1', 'p2', 'p3']);
  const pinned = ['p3', 'p2', 'p1'];
  assert.deepEqual(ids(buildProjectDirectory(rows, { pinned, sort: 'active' }).visible), ['p1', 'p2', 'p3', 'soon']);
  assert.deepEqual(ids(buildProjectDirectory(rows, { pinned, sort: 'schedule' }).visible), ['p3', 'soon', 'p1', 'p2']);
});

test('search finds project fields, and names and emails only when contacts are readable', () => {
  for (const query of ['PUNE', ' zoe   SHAH ', 'zs@EXAMPLE.test']) {
    assert.deepEqual(ids(buildProjectDirectory(projects, { query, canReadClients: true }).visible), ['p2']);
  }
  assert.deepEqual(buildProjectDirectory(projects, { query: 'shah' }).visible, []);
  assert.deepEqual(buildProjectDirectory(projects, { query: 'zs@example.test', canReadClients: false }).visible, []);
  assert.deepEqual(ids(buildProjectDirectory(projects, { query: ' wedding ' }).visible), ['p1']);
  assert.deepEqual(buildProjectDirectory(projects, { query: 'Pune', status: 'Completed' }).visible, []);
  const legacy = [
    { _id: 'p5', contactId: { name: 'Zoë Legacy' } },
    { _id: 'p6', contactId: { fullName: 'Anna Legacy' } },
    { _id: 'p7', contactId: { _id: 'c7' } },
  ];
  assert.equal(projectClientName(legacy[0]), 'Zoë Legacy');
  assert.equal(projectClientName(legacy[2]), '');
  assert.deepEqual(ids(buildProjectDirectory(legacy, { query: 'ZOE LEGACY', canReadClients: true }).visible), ['p5']);
  assert.deepEqual(ids(buildProjectDirectory(legacy, { query: 'anna legacy', canReadClients: true }).visible), ['p6']);
  assert.deepEqual(buildProjectDirectory(legacy, { query: 'legacy', canReadClients: false }).visible, []);
  assert.deepEqual(buildProjectDirectory(legacy, { query: 'unnamed contact', canReadClients: true }).visible, []);
});

test('production progress matches project details for populated links, scalar enquiries, and conflicting or ambiguous owners', () => {
  const records = [
    { _id: 'p1', contactId: 'c1', leadId: { _id: 'l1' } },
    { _id: 'p2', contactId: { _id: 'c2' } },
    { _id: 'p3', contactId: 'c3', leadId: 'l3' },
    { _id: 'p4', leadId: 'shared' }, { _id: 'p5', leadId: 'shared' },
    { _id: 'p6', leadId: 'moved' }, { _id: 'p7' },
  ];
  const tasks = [
    { lead: 'l1', status: 'completed' }, { lead: { _id: 'l1', contactId: 'c1' }, status: 'pending' },
    { lead: { _id: 'l2', contactId: 'c2', studioProjectId: { _id: 'p2' } }, status: 'completed' },
    { lead: { _id: 'l3', contactId: 'other' }, status: 'completed' },
    { lead: 'shared' }, { lead: { _id: 'moved', studioProjectId: 'removed' } },
    { lead: { _id: 'duplicate1', studioProjectId: 'p7' } }, { lead: { _id: 'duplicate2', studioProjectId: 'p7' } },
    { lead: null }, {},
  ];
  assert.deepEqual([...projectTaskProgress(records, tasks)], [
    ['p1', { total: 2, done: 1 }], ['p2', { total: 1, done: 1 }],
  ]);
  assert.deepEqual([...projectTaskProgress(records)], []);
});
