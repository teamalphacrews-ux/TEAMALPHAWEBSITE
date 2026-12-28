const { validDay, validTimezone, dateStart } = require('./calendarDateRange');
const { DEFAULT_STUDIO_TIMEZONE } = require('./studioDay');

// Calendar-day arithmetic stays independent of the length of a local day.
const shift = (day, days) => new Date(Date.parse(day + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
function localDay(value, timezone, dateField = false) {
  if (value == null || value === '') return '';
  const date = new Date(value);
  if (!Number.isFinite(+date)) return '';
  // Project and enquiry date inputs are persisted as UTC midnight, including
  // in studios west of Greenwich. Calendar start/end stamps are real instants.
  if (dateField && date.toISOString().endsWith('T00:00:00.000Z')) return date.toISOString().slice(0, 10);
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(date);
  const { year, month, day } = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return year + '-' + month + '-' + day;
}

function resolveDeadlineBase({ timezone, lead, project, timedEnd, allDayEnd, now = new Date() }) {
  if (!validTimezone(timezone)) timezone = DEFAULT_STUDIO_TIMEZONE;
  // All-day sessions have a literal exclusive end date. A timed session
  // ending exactly at midnight also belongs to the preceding shoot day.
  const lastAllDay = validDay(allDayEnd) ? shift(allDayEnd, -1) : '';
  const lastTimed = timedEnd ? localDay(+new Date(timedEnd) - 1, timezone) : '';
  const session = lastTimed > lastAllDay ? lastTimed : lastAllDay;
  const end = localDay(project?.endDate, timezone, true);
  const start = localDay(project?.startDate, timezone, true);
  const projectDay = end || start;
  if (session && session >= projectDay) return { day: session, source: 'session', timezone };
  if (projectDay) return { day: projectDay, source: end ? 'projectEnd' : 'projectStart', timezone };
  const enquiry = localDay(lead?.eventDate, timezone, true);
  if (enquiry) return { day: enquiry, source: 'enquiry', timezone };
  return { day: localDay(now, timezone), source: 'today', timezone };
}

function dueAtEndOfDay(base, days) {
  const nextDay = shift(base.day, days + 1);
  return new Date(+dateStart(nextDay, base.timezone) - 1);
}

module.exports = { resolveDeadlineBase, dueAtEndOfDay, localDay };
