import { ArrowUpRight, ChevronDown, ChevronRight, UsersRound } from 'lucide-react';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';
import { useId } from 'react';
import { Link } from 'react-router-dom';
import './calendarInsights.css';

export default function CalendarInsights({
  monthLoad,
  dayLabels,
  onSelect,
  upcomingCount,
  conflictCount,
  canReviewCrew,
  loading,
  error,
}) {
  const headingId = useId();
  if (loading || error) return null;

  const scheduledDays = monthLoad.days.filter(day => day.count > 0);
  return <section className="calendar-overview" aria-labelledby={headingId}>
    <div className="calendar-overview-summary">
      <h2 id={headingId}>Schedule overview</h2>
      <dl className="calendar-overview-totals">
        <div><dt>Events this month</dt><dd>{monthLoad.events.length}</dd></div>
        <div><dt>Upcoming in studio</dt><dd>{upcomingCount}</dd></div>
      </dl>
    </div>
    {IS_COMMERCIAL_DEPLOYMENT && monthLoad.peak > 0 && <div className="vision-event-chart" aria-hidden="true">
      {monthLoad.days.map(day => <span key={day.key} style={{ height: (day.count / monthLoad.peak * 100) + '%' }} />)}
    </div>}
    {scheduledDays.length > 0 && <details className="calendar-overview-details">
      <summary><span>{scheduledDays.length} scheduled {scheduledDays.length === 1 ? 'day' : 'days'} this month</span><ChevronDown size={16} aria-hidden="true" /></summary>
      <ul className="calendar-overview-days">
        {scheduledDays.map(day => {
          const date = dayLabels.get(day.key) || day.label;
          return <li key={day.key}>
            <button type="button" onClick={() => onSelect(day.key)}>
              <time dateTime={day.key}>{date}</time>
              <span>{day.count} {day.count === 1 ? 'event' : 'events'} <ChevronRight size={14} aria-hidden="true" /></span>
            </button>
          </li>;
        })}
      </ul>
    </details>}
    {canReviewCrew && conflictCount > 0 && <Link className="calendar-overview-conflicts" to="/admin/crew">
      <UsersRound size={16} aria-hidden="true" />
      <span>{conflictCount} overlapping crew {conflictCount === 1 ? 'assignment' : 'assignments'} to review</span>
      <ArrowUpRight size={16} aria-hidden="true" />
    </Link>}
  </section>;
}
