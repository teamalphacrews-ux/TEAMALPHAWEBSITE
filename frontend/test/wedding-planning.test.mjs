import test from 'node:test';
import assert from 'node:assert/strict';
import { planSummary, planningSnapshot, weeklyPlan } from '../src/admin/components/integrations/weddingPlanner.js';

test('owner can add a seven-day snapshot without including client, crew or venue details', () => {
  const secret = 'fictional@example.test';
  const data = planningSnapshot([
    { title:secret, dueDate:'2026-05-01', status:'pending' },
    { dueDate:'2026-05-02', status:'completed' },
    { title:secret, productionStage:'In review', dueDate:'2026-05-02' },
    { title:secret },
  ], [{ title:secret, location:secret, start:'2026-05-01T21:30:00Z' }], 'Asia/Kolkata', new Date('2026-05-01T22:00:00Z'));
  assert.match(data, /3 total, 1 in review, 1 overdue, 1 without a date/);
  assert.match(data, /2026-05-02 · 1 deadline, 1 event$/m);
  assert.equal(data.match(/0 deadlines, 0 events$/gm).length, 6);
  assert.ok(!data.includes(secret));
  assert.throws(() => planningSnapshot([], null));
});

test('the nearest scheduling risks take priority, with real filtered task and day agenda links', () => {
  const privateText = 'private-studio-detail';
  const tasks = [
    { status: 'pending', dueDate: '2026-05-01', productionStage: 'In review', _id: privateText },
    { status: 'pending', dueDate: '2026-05-02', title: privateText },
    { status: 'pending', dueDate: '2026-05-03', client: privateText },
    { status: 'completed', dueDate: '2026-04-10' },
    { status: 'pending', dueDate: '2026-02-30' },
  ];
  const events = [
    { start: '2026-05-03T12:00:00Z', end: '2026-05-03T14:00:00Z', title: privateText },
    { start: '2026-05-04T10:00:00Z', end: '2026-05-04T13:00:00Z', location: privateText },
    { start: '2026-05-04T09:00:00Z', end: '2026-05-04T11:00:00Z', _id: privateText },
  ];
  const plan = weeklyPlan(tasks, events, 'Asia/Kolkata', new Date('2026-05-02T07:00:00Z'));
  assert.equal(plan.today, '2026-05-02');
  assert.deepEqual([plan.total, plan.overdue, plan.review, plan.undated], [4, 1, 1, 1]);
  assert.equal(plan.steps[0].to, '/admin/post-production?status=overdue&view=list');
  assert.match(plan.steps[1].title, /due today/);
  assert.match(plan.steps[2].title, /Protect editing time/);
  assert.equal(plan.steps[2].to, '/admin/calendar?view=agenda&scope=day&date=2026-05-03');
  assert.match(plan.steps[3].title, /overlapping events/);
  assert.equal(plan.steps[4].to, '/admin/post-production?status=pending&view=board');
  assert.match(plan.steps[5].title, /undated task/);
  assert.equal(plan.week.length, 7);
  assert.ok(!JSON.stringify(plan).includes(privateText));
  assert.doesNotMatch(planSummary(plan), /private-studio-detail|admin|overlapping|editing/);
});

test('multi-day events appear on each covered day, with a single start and exclusive end across DST', () => {
  const plan = weeklyPlan([{ dueDate: '2026-03-08T00:00:00.000Z' }], [
    { allDay: true, startDate: '2026-03-07', endDateExclusive: '2026-03-10' },
    { start: '2026-03-08T04:00:00Z', end: '2026-03-08T08:00:00Z' },
    { start: '2026-03-08T08:00:00Z', end: '2026-03-09T04:00:00Z' },
    { start: '2026-03-14T05:00:00Z', end: '2026-03-14T06:00:00Z' },
  ], 'America/New_York', new Date('2026-03-07T18:00:00Z'));
  assert.equal(plan.today, '2026-03-07');
  assert.deepEqual(plan.week.map(d => d.sessions), [2, 3, 1, 0, 0, 0, 0]);
  assert.deepEqual(plan.week.map(d => d.starts), [2, 1, 0, 0, 0, 0, 0]);
  assert.equal(plan.week[1].tasks, 1);
  assert.ok(plan.week.every(d => !d.overlap));
  assert.match(planSummary(plan), /2026-03-08 · 1 deadline, 1 event/);
});

test('only upcoming or active overlaps outrank overdue work, and empty weeks have no invented actions', () => {
  const now = new Date('2026-05-02T11:30:00Z');
  const timed = (from, to) => ({ start: '2026-05-02T' + from + ':00Z', end: '2026-05-02T' + to + ':00Z' });
  const tasks = [{ status: 'pending', dueDate: '2026-05-01' }];
  const past = [timed('09:00', '10:00'), timed('09:30', '11:00')];
  const done = weeklyPlan(tasks, past, 'UTC', now);
  assert.equal(done.week[0].sessions, 2);
  assert.equal(done.week[0].remaining, 0);
  assert.equal(done.week[0].overlap, false);
  assert.equal(done.steps.length, 1);
  const active = weeklyPlan(tasks, [timed('11:00', '12:15'), timed('12:00', '14:00')], 'UTC', now);
  assert.match(active.steps[0].title, /overlapping events/);
  assert.match(active.steps[1].title, /overdue/);
  assert.deepEqual(weeklyPlan([], [], 'UTC', now).steps, []);
  for (const malformed of [null, [null], [{} , []], {}]) assert.throws(() => weeklyPlan(malformed, [], 'UTC', now));
});
