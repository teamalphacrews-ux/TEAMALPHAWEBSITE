import test from 'node:test';
import assert from 'node:assert/strict';
import { taskWorkload } from '../src/admin/components/operations/taskWorkload.js';
import { buildTaskRegister } from '../src/admin/utils/taskRegister.js';

const today = '2026-11-01', timezone = 'America/Los_Angeles';
const task = (id, dueDate, status = 'pending', lead = 'project') => ({ _id: id, title: id, dueDate, status, lead });
const tasks = [
  task('Photo print', '2026-11-01T01:00:00Z'),
  task('Photo album', '2026-11-01T00:00:00Z'),
  task('Photo edit', '2026-11-01'),
  task('Film', '2026-11-02'),
  task('Photo proofs', '2026-11-07'),
  task('Photo retouch', '2026-11-08'),
  task('Photo export', null),
  task('Missing', 'invalid'),
  task('Completed', '2026-10-01', 'completed'),
  task('Photo on another job', '2026-10-31', 'pending', 'other'),
];

test('delivery estimates include every filtered open item and ignore completed and out-of-scope records', () => {
  const context = { today, timezone, query: 'Photo', projectFilter: 'project', preferences: {} };
  const { filteredTasks, nextTasks } = buildTaskRegister(tasks, context);
  const result = taskWorkload(filteredTasks, today, timezone, '2');
  assert.equal(nextTasks.length, 4);
  assert.equal(result.open, 6);
  assert.equal(result.daysNeeded, 3);
  assert.equal(result.overdue, 1);
  assert.equal(result.undated, 1);
  assert.equal(result.later, 1);
  assert.equal(result.upcoming, 3);
  assert.deepEqual(result.days.map(item => item.due), [2, 0, 0, 0, 0, 0, 1]);
  assert.equal(result.days.at(-1).date, '2026-11-07');
  assert.deepEqual(result.firstGap, { date: today, due: 3, room: 2, short: 1 });
  const { filteredTasks: completed } = buildTaskRegister(tasks, { today, timezone, filter: 'completed' });
  assert.equal(taskWorkload(completed, today, timezone, 3).open, 0);
});

test('an early shortfall is visible even with spare capacity later, and advance work counts', () => {
  const rows = Array.from({ length: 5 }, (_, i) => task(String(i), '2026-11-02'));
  assert.deepEqual(taskWorkload(rows, today, timezone, '2').firstGap, {
    date: '2026-11-02', due: 5, room: 4, short: 1,
  });
  assert.equal(taskWorkload(rows, today, timezone, '3').firstGap, null);
  assert.equal(taskWorkload(rows.slice(1), today, timezone, 2).daysNeeded, 2);
});

test('no guessed capacity or dates for undated work, invalid inputs or missing units', () => {
  for (const value of [undefined, '', 0, -1, '0.5', '2e1', ' 4', '1000', NaN]) {
    const result = taskWorkload(tasks, today, timezone, value);
    assert.equal(result.daily, null);
    assert.equal(result.daysNeeded, null);
    assert.equal(result.firstGap, null);
    assert.equal(result.undated, 2);
    assert.equal(result.open, 9);
  }
  const undated = taskWorkload([task('One', null), task('Two', 'bad-date')], today, timezone, 1);
  assert.equal(undated.daysNeeded, 2);
  assert.equal(undated.upcoming, 0);
  assert.equal(undated.firstGap, null);
});
