import { PlanLock } from "../../../saas/PlanLock";
import { CalendarDays, MapPin, Pencil, Trash2, UsersRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import { eventScheduleRange } from '../../../utils/eventSchedule';
import StudioButton from '../common/StudioButton';
import { OperationsModal } from '../operations/OperationsUI';
import { WorkspaceError } from '../operations/WorkspaceUI';
import './calendarEventDialogs.css';

export function CalendarEventDetails({ event, timezone, dateLabel, eventTime, showCrew, shootDayLocked, onEdit, onRemove, onClose }) {
  const { startDay, multiDay } = eventScheduleRange(event, timezone);
  const when = multiDay ? eventTime(event) : [dateLabel(startDay), eventTime(event)].filter(Boolean).join(' · ');
  return <OperationsModal title={event.title} className="calendar-event-dialog" onClose={onClose} footer={<>
    {onRemove && <StudioButton type="button" variant="destructive" icon={Trash2} onClick={onRemove}>Remove</StudioButton>}
    {startDay && (shootDayLocked ? <PlanLock feature="shootDay">View shoot day</PlanLock> : <Link to={'/admin/shoot-day?' + new URLSearchParams({ date: startDay })} className="studio-button">
      <CalendarDays size={16} aria-hidden="true" /> View shoot day
    </Link>)}
    {onEdit && <StudioButton type="button" variant="primary" icon={Pencil} onClick={onEdit}>Edit event</StudioButton>}
  </>}>
    <dl className="calendar-event-facts">
      <EventFact icon={CalendarDays} label="Schedule" value={when} />
      <EventFact icon={MapPin} label="Venue" value={event.location || 'Location not set'} />
      {showCrew && <EventFact icon={UsersRound} label="Assigned crew" value={event.teamMembers?.join(', ') || 'Crew not assigned'} />}
    </dl>
    {event.description && <section className="calendar-event-description">
      <h3>Shoot notes</h3>
      <p>{event.description}</p>
    </section>}
    {event.isReadOnly && <p className="calendar-event-read-only studio-muted">Managed by Google · Read only</p>}
  </OperationsModal>;
}

function EventFact({ icon, label, value }) {
  const Icon = icon;
  return <div><Icon size={16} aria-hidden="true" /><dt>{label}</dt><dd>{value}</dd></div>;
}

export function CalendarEventRemoval({ event, busy, error, onClose, onRemove }) {
  return <OperationsModal title="Remove this studio event?" className="calendar-event-dialog" busy={busy} onClose={onClose} footer={<>
    <StudioButton type="button" onClick={onClose} disabled={busy}>Keep event</StudioButton>
    <StudioButton type="button" variant="destructive" onClick={onRemove} loading={busy} loadingLabel="Removing event">Remove event</StudioButton>
  </>}>
    <WorkspaceError error={error} />
    <p><strong>{event.title}</strong> will be removed from the studio calendar and its linked Google calendar when synchronization is available.</p>
  </OperationsModal>;
}
