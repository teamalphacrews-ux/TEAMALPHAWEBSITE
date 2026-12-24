import { deadlineDay, hasAllDayRange, studioDayBounds } from '../../../utils/studioTime.js';

// Prefer the first unfinished deadline. Undated work stays discoverable even
// when every dated task in the current view has finished.
export function nextProductionTask(tasks, timezone) {
  let next;
  let earliest = '';
  for (const task of tasks) {
    if (!task?._id || task.status === 'completed') continue;
    const day = deadlineDay(task.dueDate, timezone);
    if (!next || (day && (!earliest || day < earliest))) {
      next = task;
      earliest = day;
    }
  }
  return next;
}

export function nextCalendarSession(events, now, timezone) {
  return upcomingCalendarSessions(events, now, timezone, 1)[0];
}

export function upcomingCalendarSessions(events, now, timezone, limit = 4) {
  const upcoming = [];
  for (const event of events) {
    if (!event?._id) continue;
    const allDay = hasAllDayRange(event);
    const start = Date.parse(allDay ? studioDayBounds(event.startDate, timezone).start : event.start);
    const end = Date.parse(allDay ? studioDayBounds(event.endDateExclusive, timezone).start : event.end);
    if (!(end > now && end > start)) continue;
    const position = upcoming.findIndex(item => start < item.start);
    if (position >= 0) upcoming.splice(position, 0, { start, event });
    else if (upcoming.length < limit) upcoming.push({ start, event });
    if (upcoming.length > limit) upcoming.pop();
  }
  return upcoming.map(item => item.event);
}
