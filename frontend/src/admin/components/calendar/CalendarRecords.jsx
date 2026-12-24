import { useId, useRef } from 'react';
import { ChevronRight } from 'lucide-react';
import { shiftDayKey } from '../../../utils/studioTime';
import StudioButton from '../common/StudioButton';

const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const fullDate = { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' };

function CalendarEventRows({ events, eventTime, openEvent }) {
  return <ul className="calendar-event-rows">
    {events.map(event => <li key={event._id}>
      <button type="button" className="calendar-event-row" onClick={() => openEvent(event)}>
        <span className="calendar-event-when">{eventTime(event)}</span>
        <span className="calendar-event-copy">
          <strong>{event.title}</strong>
          {event.location && <span>{event.location}</span>}
        </span>
        <span className="calendar-event-type">{event.type || 'Event'}</span>
        <ChevronRight size={16} aria-hidden="true" />
      </button>
    </li>)}
  </ul>;
}

export function CalendarMonth({ days, month, selected, today, eventsByDay, selectedEvents, dateLabel, eventTime, onSelect, openEvent, onOpenDay }) {
  const focusDay = useRef(null);
  const headingId = useId();
  const keyboard = (event, day, index) => {
    const offset = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 7, ArrowUp: -7, Home: -(index % 7), End: 6 - (index % 7) }[event.key];
    if (offset === undefined) return;
    event.preventDefault();
    const next = shiftDayKey(day, offset);
    focusDay.current = next;
    onSelect(next);
  };

  return <div className="calendar-month-layout">
    <div className="calendar-month-grid" role="group" aria-label="Studio month calendar">
      {weekdays.map(name => <div key={name} className="calendar-weekday"><abbr title={name}>{name.slice(0, 3)}</abbr></div>)}
      {days.map((day, index) => {
        const events = eventsByDay.get(day) || [];
        return <div className="calendar-month-cell" key={day} data-outside={day.slice(0, 7) !== month || undefined} data-selected={day === selected || undefined}>
          <button type="button" className="calendar-date-control"
            ref={node => {
              if (node && focusDay.current === day && day === selected) {
                focusDay.current = null;
                node.focus({ preventScroll: true });
              }
            }}
            aria-label={'Select ' + dateLabel(day, fullDate) + (events.length ? ', ' + events.length + (events.length === 1 ? ' event' : ' events') : '')}
            aria-current={day === today ? 'date' : undefined} aria-pressed={day === selected}
            tabIndex={day === selected ? 0 : -1} onClick={() => onSelect(day)} onKeyDown={event => keyboard(event, day, index)}>
            <span>{Number(day.slice(-2))}</span>
            {events.length > 0 && <small className="calendar-date-count" aria-hidden="true">{events.length}</small>}
          </button>
          {events.length > 0 && <div className="calendar-cell-events">
            {events.slice(0, 2).map(event => <button type="button" key={event._id} className="calendar-cell-event" data-event-type={event.type} onClick={() => openEvent(event)}>{event.title}</button>)}
            {events.length > 2 && <button type="button" className="calendar-cell-more" onClick={() => onOpenDay(day)}>+{events.length - 2} more<span className="sr-only"> on {dateLabel(day, fullDate)}</span></button>}
          </div>}
        </div>;
      })}
    </div>
    <section className="calendar-selected-day" aria-labelledby={headingId}>
      <header>
        <h3 id={headingId}>{dateLabel(selected, fullDate)}</h3>
        <span role="status">{selectedEvents.length} {selectedEvents.length === 1 ? 'event' : 'events'}</span>
      </header>
      {selectedEvents.length > 0 ? <CalendarEventRows events={selectedEvents} eventTime={eventTime} openEvent={openEvent} />
        : <p className="studio-muted">No events scheduled for this day.</p>}
    </section>
  </div>;
}

export function CalendarAgenda({ groups, dayHeading, scope, selected, timezone, dateLabel, eventTime, openEvent, showMonth, canSchedule, onSchedule, filtered, onClearFilters }) {
  return <div className="calendar-agenda-list">
    <header>
      <div>
        <h3 ref={dayHeading} tabIndex={-1}>{scope === 'day' ? dateLabel(selected, fullDate) : 'Month agenda'}</h3>
        <p className="studio-muted">{timezone}</p>
      </div>
      {scope === 'day' && <StudioButton type="button" onClick={showMonth}>Show whole month</StudioButton>}
    </header>
    {groups.length ? groups.map(({ day, events }) => <section key={day} className="calendar-agenda-day">
      {scope !== 'day' && <h4>{dateLabel(day, fullDate)}</h4>}
      <CalendarEventRows events={events} eventTime={eventTime} openEvent={openEvent} />
    </section>) : <div className="calendar-agenda-empty">
      <p>{filtered ? 'No matching events' : scope === 'day' ? 'No events scheduled for this day' : 'No events scheduled this month'}</p>
      {filtered ? <StudioButton type="button" onClick={onClearFilters}>Clear filters</StudioButton>
        : canSchedule && <StudioButton type="button" onClick={onSchedule}>Schedule event</StudioButton>}
    </div>}
  </div>;
}
