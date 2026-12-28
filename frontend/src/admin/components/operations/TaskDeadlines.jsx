import { useId, useMemo, useState } from 'react';
import { ChevronRight, Gauge } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { taskProjectLabel } from '../../utils/taskClientGroups';
import { formatWorkspaceDate } from '../../../utils/workspaceLocale';
import { taskCapacity, taskWorkload } from './taskWorkload';
import './taskDeadlines.css';

export function TaskWorkload({ tasks, today, timezone, preferences, storageKey, filtered }) {
  const id = useId();
  const [capacity, setCapacity] = useState(() => {
    try { return storageKey ? localStorage.getItem(storageKey) || '' : ''; }
    catch { return ''; }
  });
  const estimate = useMemo(() => taskWorkload(tasks, today, timezone, capacity), [tasks, today, timezone, capacity]);
  const { days, open, overdue, undated, later, upcoming, firstGap, daily, daysNeeded } = estimate;
  if (!open) return null;
  const change = event => {
    const value = event.target.value;
    setCapacity(value);
    if (storageKey) {
      try {
        if (taskCapacity(value)) localStorage.setItem(storageKey, value);
        else localStorage.removeItem(storageKey);
      } catch { /* The current view still works without device storage. */ }
    }
  };
  const dayName = (date, options) => formatWorkspaceDate(date, preferences, timezone, options);
  const gapDate = firstGap && (firstGap.date === today ? 'today' : 'by ' + dayName(firstGap.date, { day: 'numeric', month: 'short' }));
  const maxDue = Math.max(1, ...days.map(day => day.due));
  return <details className="task-workload">
    <summary>
      <Gauge size={17} aria-hidden="true" />
      <strong>Delivery workload</strong>
      <span>{open} open{filtered && ' in view'}{daily && ' · ' + daysNeeded + (daysNeeded === 1 ? ' day' : ' days')}</span>
      <ChevronRight size={16} aria-hidden="true" />
    </summary>
    <div className="task-workload-content">
      <div>
        <p>{upcoming} due in 7 days · {overdue} overdue · {later} later · {undated} undated</p>
        <ol aria-label="Tasks due by day, starting today">
          {days.map(day => <li key={day.date} aria-label={dayName(day.date) + ' · ' + day.due + ' due'}>
            <span>{dayName(day.date, { weekday: 'short' })}</span>
            <i aria-hidden="true" style={{ '--load': (day.due / maxDue * 100) + '%' }} />
            <strong>{day.due}</strong>
          </li>)}
        </ol>
      </div>
      <div>
        <label>Tasks per day
          <input className="studio-input" type="number" inputMode="numeric" min="1" max="999" step="1"
            value={capacity} onChange={change} aria-describedby={id} aria-invalid={Boolean(capacity && !daily)} />
        </label>
        <p id={id} role="status">
          {!daily ? (capacity ? 'Enter a whole number from 1 to 999.' : 'Enter your daily capacity to check deadlines.')
            : firstGap ? <strong>{firstGap.due} tasks need attention {gapDate}. You have room for {firstGap.room}.</strong>
              : overdue ? 'You can clear overdue work today and cover the next seven days.'
                : upcoming ? 'The next seven days fit your capacity.' : 'No deadlines in the next seven days.'}
        </p>
      </div>
    </div>
    <p className="task-workload-assumptions">Each open task in this view counts equally. Days include today and weekends.
      {' '}Overdue work goes first. Undated work only affects the total days.</p>
  </details>;
}

export default function TaskDeadlines({ datedTasks, nextTask, completedCount, totalCount, canWrite, busy, getProject, dueFor, onOpen, children }) {
  const [search] = useSearchParams();
  const rows = datedTasks.length ? datedTasks : nextTask ? [nextTask] : [];
  const progress = Math.round(completedCount * 100 / totalCount);
  const heading = datedTasks.length ? 'Upcoming deadlines' : rows.length ? 'Next task' : 'Studio progress';

  return (
    <aside className="studio-card task-deadlines" aria-label={heading}>
      <header className="task-deadlines-heading">
        <h2>{heading}</h2>
        <div className="task-deadlines-progress">
          <progress value={completedCount} max={totalCount} aria-hidden="true"/>
          <span>{completedCount} of {totalCount} studio {totalCount === 1 ? 'task' : 'tasks'} complete ({progress}%)</span>
        </div>
      </header>
      {children}
      {rows.length > 0 && (
        <ol className="task-deadlines-list">
          {rows.map(task => {
            const due = dueFor(task);
            const isNext = task._id === nextTask?._id;
            const dateLabel = due.day ? (due.overdue ? 'Overdue · ' : 'Due ') + due.label : 'No due date';
            const action = !due.day && canWrite ? 'Set due date' : 'Review task';
            const params = new URLSearchParams(search);
            params.delete('new');
            params.set('task', task._id);
            return (
              <li key={task._id}>
                <Link
                  className="task-deadline-link"
                  to={{ search: '?' + params.toString() }}
                  aria-disabled={busy || undefined}
                  tabIndex={busy ? -1 : undefined}
                  onClick={event => {
                    if (busy) { event.preventDefault(); return; }
                    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.button !== 0) return;
                    event.preventDefault();
                    onOpen(task);
                  }}
                >
                  <span className="task-deadline-record">
                    <strong>{task.title}</strong>
                    <small>{taskProjectLabel(task, getProject(task))}</small>
                  </span>
                  <span className="task-deadline-when">
                    <span className={due.overdue ? 'task-deadline-overdue' : undefined}>{dateLabel}</span>
                    {isNext && <small>{action}</small>}
                  </span>
                  <ChevronRight size={16} aria-hidden="true"/>
                </Link>
              </li>
            );
          })}
        </ol>
      )}
    </aside>
  );
}
