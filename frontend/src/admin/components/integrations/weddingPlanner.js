import { taskBreakdown } from '../overview/workdeskStats.js';
import { deadlineDay, eventStartDay, hasAllDayRange, shiftDayKey, studioDayBounds, studioDayKey, studioTimezone } from '../../../utils/studioTime.js';

const openTasks = '/admin/post-production?status=pending&view=list';
const dateLabel = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const count = (n, noun) => n + ' ' + noun + (n === 1 ? '' : 's');

// Count ongoing work on each covered day. Keep the separate "starts" metric
// in the optional prompt so a three-day wedding still counts as one start.
function calendarLoad(events, week, timezone, now) {
  const windows = week.map(day => {
    const bounds = studioDayBounds(day.start, timezone);
    return { day, start: Date.parse(bounds.start), end: Date.parse(bounds.end), intervals: [] };
  });
  for (const event of events) {
    const allDay = hasAllDayRange(event);
    const first = eventStartDay(event, timezone);
    const start = Date.parse(event.start), end = Date.parse(event.end);
    const timed = !allDay && Number.isFinite(start) && end > start;
    for (const slot of windows) {
      const { day } = slot;
      const startsHere = first === day.start;
      if (startsHere) day.starts++;
      const present = allDay ? first <= day.start && day.start < event.endDateExclusive :
        timed ? start < slot.end && end > slot.start : startsHere;
      if (!present) continue;
      day.sessions++;
      if (timed && end <= now) continue;
      day.remaining++;
      if (timed) slot.intervals.push([Math.max(start, slot.start, now), Math.min(end, slot.end)]);
    }
  }
  for (const { day, intervals } of windows) {
    let latest = -Infinity;
    for (const [start, end] of intervals.sort((a, b) => a[0] - b[0])) {
      if (start < latest) { day.overlap = true; break; }
      latest = end;
    }
  }
}

function nextSteps({ week, overdue, review, undated }) {
  const steps = [];
  const [today] = week;
  const collision = week.find(day => day.overlap);
  const mixed = week.find(day => day.tasks && day.remaining && day !== collision);
  const nextEvent = week.find(day => day.remaining);
  const nextDeadline = week.find(day => day.tasks);
  const calendar = (day, title, detail) => steps.push({ title, detail, to: day.to, action: 'Open agenda' });
  const production = (title, detail) => steps.push({ title, detail, to: openTasks, action: 'Open tasks' });
  const coverage = day => calendar(day, 'Check overlapping events · ' + day.label,
    'Compare start times, travel and crew assignments before confirming coverage.');
  if (today.overlap) coverage(today);
  if (overdue) steps.push({ title: 'Review ' + count(overdue, 'overdue task'),
    detail: 'Check what is blocking delivery. Agree on an owner and a revised date for each open item.',
    to: '/admin/post-production?status=overdue&view=list', action: 'Open overdue tasks' });
  if (nextDeadline === today) production('Finish ' + count(today.tasks, 'task') + ' due today',
    today.remaining ? 'Reserve editing and approval time around today’s events.' : 'Start with work that needs a final review before delivery.');
  // After immediate risks, keep each kind of upcoming action in date order.
  for (const day of week) {
    if (day === collision && day !== today) coverage(day);
    if (day === mixed) calendar(day, 'Protect editing time · ' + day.label,
      count(day.tasks, 'deadline') + ' and ' + count(day.remaining, 'event') + ' share the day. Reserve a review slot before the shoot.');
    if (day === nextEvent && day !== collision && day !== mixed)
      calendar(day, 'Prepare for ' + count(day.remaining, 'event') + ' · ' + day.label,
        'Confirm locations, call times and equipment with the assigned crew.');
    if (day === nextDeadline && day !== today && day !== mixed)
      production('Plan ' + count(day.tasks, 'deadline') + ' · ' + day.label,
        'Confirm the handoff and leave time for revisions before delivery.');
  }
  if (review) steps.push({ title: 'Follow up on ' + count(review, 'review'),
    detail: 'Check which edits or selections need approval before the next handoff.',
    to: '/admin/post-production?status=pending&view=board', action: 'Open task board' });
  if (undated) production('Schedule ' + count(undated, 'undated task'),
    'Assign a realistic due date after checking upcoming shoots.');
  return steps;
}

// Return only computed labels, dates and counts. Never retain API rows, IDs,
// client text, locations or event titles in React state or assistant prompts.
export function weeklyPlan(tasks, events, zone, now = new Date()) {
  if (![tasks, events].every(rows => Array.isArray(rows) && rows.every(r => r && typeof r === 'object' && !Array.isArray(r))))
    throw new Error('Review the schedule in Overview first.');
  const timezone = studioTimezone(typeof zone === 'string' ? zone : '');
  const today = studioDayKey(now, timezone);
  if (!today) throw new Error('Check the studio date.');
  const week = Array.from({ length: 7 }, (_, offset) => {
    const start = shiftDayKey(today, offset);
    return { start, label: offset ? dateLabel.format(new Date(start)) : 'Today',
      tasks: 0, starts: 0, sessions: 0, remaining: 0, overlap: false,
      to: '/admin/calendar?view=agenda&scope=day&date=' + start };
  });
  const [pending, working, review] = taskBreakdown(tasks);
  const plan = { today, timezone, week, total: pending + working + review, review, overdue: 0, undated: 0 };
  for (const task of tasks) {
    if (task.status === 'completed') continue;
    const due = deadlineDay(task.dueDate, timezone);
    if (!due) plan.undated++;
    else if (due < today) plan.overdue++;
    else {
      const day = week.find(item => item.start === due);
      if (day) day.tasks++;
    }
  }
  calendarLoad(events, week, timezone, +new Date(now));
  return { ...plan, steps: nextSteps(plan) };
}

export function planSummary({ today, timezone, total, review, overdue, undated, week }) {
  return [
    'Seven days from ' + today + ' (' + timezone + ')',
    'Open tasks · ' + total + ' total, ' + review + ' in review, ' + overdue + ' overdue, ' + undated + ' without a date.',
    'Daily counts include open deadlines and calendar events that start that day.',
    ...week.map(({ start, tasks, starts }) =>
      start + ' · ' + count(tasks, 'deadline') + ', ' + count(starts, 'event')),
  ].join('\n');
}

export function planningSnapshot(tasks, events, zone, now) {
  return planSummary(weeklyPlan(tasks, events, zone, now));
}
