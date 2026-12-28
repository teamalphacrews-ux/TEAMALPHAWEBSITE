import { dayKeyDifference, deadlineDay, shiftDayKey } from '../../../utils/studioTime.js';

export const taskCapacity = value => /^[1-9]\d{0,2}$/.test(String(value)) ? Number(value) : null;

// A seven-calendar-day window includes today. Earlier spare capacity can be
// used on later work, but spare capacity tomorrow cannot repair a miss today.
export function taskWorkload(tasks, today, timezone, capacity) {
  const daily = taskCapacity(capacity);
  const days = Array.from({ length: 7 }, (_, index) => ({ date: shiftDayKey(today, index), due: 0 }));
  let open = 0, overdue = 0, undated = 0, later = 0;
  for (const task of tasks) {
    if (task.status === 'completed') continue;
    open++;
    const date = deadlineDay(task.dueDate, timezone);
    const offset = date && dayKeyDifference(date, today);
    if (!date || !Number.isInteger(offset)) undated++;
    else if (offset < 0) overdue++;
    else if (offset >= days.length) later++;
    else days[offset].due++;
  }
  let due = overdue;
  let firstGap = null;
  if (daily) {
    for (const [index, day] of days.entries()) {
      due += day.due;
      const room = daily * (index + 1);
      if (due > room) {
        firstGap = { date: day.date, due, room, short: due - room };
        break;
      }
    }
  }
  return { days, open, overdue, undated, later, upcoming: open - overdue - undated - later, firstGap,
    daily, daysNeeded: daily ? Math.ceil(open / daily) : null };
}
