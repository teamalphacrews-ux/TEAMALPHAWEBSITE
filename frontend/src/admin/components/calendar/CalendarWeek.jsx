import { useMemo } from 'react';
import { ChevronRight } from 'lucide-react';
import { eventOnStudioDay, hasAllDayRange, studioDateTimeInput } from '../../../utils/studioTime';
import './calendarWeek.css';
import { calendarWeekDays } from './calendarData';

function minuteOfDay(value, day, timezone) {
  const wallTime = studioDateTimeInput(value, timezone);
  const localDay = wallTime.slice(0, 10);
  if (localDay < day) return 0;
  if (localDay > day) return 1440;
  return Number(wallTime.slice(11, 13)) * 60 + Number(wallTime.slice(14, 16));
}

function daySchedule(events, day, timezone) {
  const allDay = [], timed = [];
  for (const event of events) {
    if (!eventOnStudioDay(event, day, timezone)) continue;
    if (hasAllDayRange(event) || event.allDay) allDay.push(event);
    else {
      const start = minuteOfDay(event.start, day, timezone);
      const end = Math.max(start + 1, minuteOfDay(event.end, day, timezone));
      timed.push({ event, start, end, lane: 0, columns: 1 });
    }
  }
  timed.sort((a, b) => a.start - b.start || b.end - a.end);
  let group = [], laneEnds = [];
  const finishGroup = () => {
    for (const item of group) item.columns = laneEnds.length;
    group = [];
    laneEnds = [];
  };
  for (const item of timed) {
    if (group.length && laneEnds.every(end => end <= item.start)) finishGroup();
    const free = laneEnds.findIndex(end => end <= item.start);
    item.lane = free === -1 ? laneEnds.length : free;
    laneEnds[item.lane] = item.end;
    group.push(item);
  }
  finishGroup();
  return { day, timed, allDay };
}

const hourHeight = 48;
const minBookingHeight = 44;
const needsAgendaRow = ({ start, end, columns }) => (end - start) / 60 * hourHeight < minBookingHeight || columns > 2;
const wallHour = hour => String(hour).padStart(2, '0') + ':00';

function timeRange(event, day, timezone, time) {
  if (event.allDay) return 'All day';
  const beginsBefore = studioDateTimeInput(event.start, timezone).slice(0, 10) < day;
  const endsAfter = studioDateTimeInput(event.end, timezone).slice(0, 10) > day;
  if (beginsBefore && endsAfter) return 'Continues through the day';
  if (beginsBefore) return 'Until ' + time(event.end);
  if (endsAfter) return 'Starts ' + time(event.start) + ' · Overnight';
  return time(event.start) + ' – ' + time(event.end);
}

function WeekDates({ week, selected, today, dateLabel, onSelectDay, compact }) {
  return week.map(({ day, allDay, timed }) => {
    const count = allDay.length + timed.length;
    const label = count === 1 ? '1 event' : count + ' events';
    return <button type="button" key={day}
      className={'sx-week-date' + (day === today ? ' is-today' : '') + (day === selected ? ' is-selected' : '')}
      aria-current={day === today ? 'date' : undefined}
      aria-label={'View agenda for ' + dateLabel(day, { dateStyle: 'full' }) + ', ' + label}
      onClick={() => onSelectDay(day)}>
      <span className="sx-week-weekday">{dateLabel(day, { weekday: 'short' })}</span>
      <strong>{Number(day.slice(-2))}</strong>
      <span className="sx-week-date-count" aria-hidden="true">{count > 0 && (compact ? count : label)}</span>
    </button>;
  });
}

function AgendaDay({ day, events, dateLabel, eventTime, openEvent, dense = false }) {
  const heading = dateLabel(day, { weekday: 'long', day: 'numeric', month: 'short' });
  return <section className="sx-week-agenda-day">
    {dense ? <h4>{heading}</h4> : <h3>{heading}</h3>}
    <div className="sx-week-agenda-events">
      {events.map(event => (
        <button className="sx-week-agenda-event" type="button" key={event._id} onClick={() => openEvent(event)}>
          <span>
            <strong>{event.title}</strong>
            <small><span className="sx-week-agenda-time">{eventTime(event, day)}</span>{event.location && ' · ' + event.location}</small>
          </span>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      ))}
    </div>
  </section>;
}

function WeekTimeline({ week, today, dateLabel, start, end, eventTime, openEvent }) {
  const duration = (end - start) * 60;
  return <div className="sx-week-body">
    <div className="sx-week-clock" aria-hidden="true">
      {Array.from({ length: end - start }, (_, index) => <time key={index}>{wallHour(start + index)}</time>)}
    </div>
    {week.map(({ day, timed }) => <div className={'sx-week-day' + (day === today ? ' is-today' : '')} key={day}
      role="group" aria-label={dateLabel(day, { dateStyle: 'full' })}>
      {timed.map(item => {
        const { event, start: from, end: to, lane, columns } = item;
        const style = {
          top: (from - start * 60) / duration * 100 + '%',
          height: (to - from) / duration * 100 + '%',
          left: lane / columns * 100 + '%',
          width: 'calc(' + 100 / columns + '% - 4px)',
        };
        if (needsAgendaRow(item)) return <span key={event._id} className="sx-week-booking sx-week-marker" data-event-type={event.type} aria-hidden="true" style={style} />;
        const range = eventTime(event, day);
        const description = [event.title, range, event.location].filter(Boolean).join(' · ');
        return <button type="button" key={event._id} className="sx-week-booking" data-event-type={event.type} style={style}
          title={description} aria-label={description} onClick={() => openEvent(event)}>
          <strong>{event.title}</strong><small>{range}</small>
        </button>;
      })}
    </div>)}
  </div>;
}

export default function CalendarWeek({ selected, today, events, timezone, time, dateLabel, onSelectDay, openEvent, filtered }) {
  const week = useMemo(() => calendarWeekDays(selected).map(day => daySchedule(events, day, timezone)), [selected, events, timezone]);
  const timedEvents = week.flatMap(day => day.timed);
  const start = timedEvents.reduce((min, item) => Math.min(min, Math.floor(item.start / 60)), 8);
  const end = timedEvents.reduce((max, item) => Math.max(max, Math.min(24, Math.ceil(item.end / 60))), 18);
  const hasAllDay = week.some(day => day.allDay.length);
  const visibleDays = week.filter(({ allDay, timed }) => allDay.length || timed.length);
  const denseDays = week.map(({ day, timed }) => ({ day, events: timed.filter(needsAgendaRow).map(({ event }) => event) }))
    .filter(({ events }) => events.length);
  const eventTime = (event, day) => timeRange(event, day, timezone, time);
  const dates = { week, selected, today, dateLabel, onSelectDay };
  const empty = <p className="sx-week-empty">{filtered ? 'No matching events this week.' : 'No events scheduled this week.'}</p>;
  return <div className="sx-week-schedule" style={{ '--week-hour-height': hourHeight + 'px' }}>
    <div className="sx-week-compact">
      <div className="sx-week-compact-dates" role="group" aria-label={'Week schedule in ' + timezone}><WeekDates {...dates} compact /></div>
      {visibleDays.map(({ day, allDay, timed }) => <AgendaDay key={day} day={day} events={[...allDay, ...timed.map(({ event }) => event)]}
        dateLabel={dateLabel} eventTime={eventTime} openEvent={openEvent} />)}
      {!visibleDays.length && empty}
    </div>
    <div className="sx-week-scroll" role="region" aria-label={'Week schedule in ' + timezone}>
      <div className="sx-week-head"><span aria-hidden="true" /><WeekDates {...dates} /></div>
      {hasAllDay && <div className="sx-week-all">
        <span>All day</span>
        {week.map(({ day, allDay }) => <div key={day}>{allDay.map(event => (
          <button type="button" className="sx-week-booking" data-event-type={event.type} key={event._id} onClick={() => openEvent(event)}>{event.title}</button>
        ))}</div>)}
      </div>}
      {timedEvents.length > 0 && <WeekTimeline week={week} today={today} dateLabel={dateLabel} start={start} end={end}
        eventTime={eventTime} openEvent={openEvent} />}
      {!visibleDays.length && empty}
    </div>
    {denseDays.length > 0 && <section className="sx-week-dense" aria-label="Short or overlapping events">
      <h3>Short or overlapping events</h3>
      <div>{denseDays.map(({ day, events }) => <AgendaDay key={day} day={day} events={events}
        dense dateLabel={dateLabel} eventTime={eventTime} openEvent={openEvent} />)}</div>
    </section>}
  </div>;
}
