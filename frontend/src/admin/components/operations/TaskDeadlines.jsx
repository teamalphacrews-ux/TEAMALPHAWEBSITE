import { ChevronRight } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { taskProjectLabel } from '../../utils/taskClientGroups';
import './taskDeadlines.css';

export default function TaskDeadlines({ datedTasks, nextTask, completedCount, totalCount, canWrite, busy, getProject, dueFor, onOpen }) {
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
