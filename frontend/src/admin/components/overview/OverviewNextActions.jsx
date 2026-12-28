import { useRef, useState } from 'react';
import { ArrowRight, CalendarDays, CheckCheck, ChevronDown, ChevronLeft, ChevronRight, Clock3, MapPin, MessageSquare, ListChecks, ReceiptText } from 'lucide-react';
import { Link } from 'react-router-dom';
import { overviewNextActions } from '../../../utils/overviewNextActions';
import StudioAppIcon from '../common/StudioAppIcon';
import './overviewNextActions.css';

const icons = {
  task: { icon: ListChecks, tone: 'violet' },
  enquiry: { icon: MessageSquare, tone: 'cyan' },
  event: { icon: CalendarDays, tone: 'rose' },
  invoice: { icon: ReceiptText, tone: 'green' },
};

function actionTiming(action, date, time) {
  if (action.timing === 'new') return 'New enquiry';
  if (action.timing === 'review') return 'Ready for studio review';
  if (action.kind === 'event') {
    if (action.timing === 'ongoing') return 'In progress now';
    if (action.timing === 'soon') return 'Starts soon · ' + time(action.at);
    const day = action.timing === 'today' ? 'Today' : date(action.day, { day: 'numeric', month: 'short' });
    return action.allDay ? day + ' · All day' : day + ' · ' + time(action.at);
  }
  if (action.timing === 'undated') return 'No due date';
  if (action.timing === 'today') return 'Due today';
  const due = date(action.day, { day: 'numeric', month: 'short' });
  return action.timing === 'overdue' ? 'Overdue · ' + due : 'Due ' + due;
}

// Native scroll snapping keeps vertical page gestures and keyboard focus intact.
function PhoneActions({ actions, date, time }) {
  const rail = useRef(null);
  const [index, setIndex] = useState(0);
  const move = step => {
    const target = (index + step + actions.length) % actions.length;
    rail.current.scrollTo({ left: target * rail.current.clientWidth });
  };
  return <section className="sx-next-reel" aria-labelledby="sx-up-next-title">
    <svg className="sx-next-light" viewBox="0 0 370 186" preserveAspectRatio="none" fill="none" aria-hidden="true">
      {Array.from({ length: 28 }, (_, n) => <path key={n}
        d={`M ${46 + n * 5} 198 C 308 ${170 + n * 4}, 254 ${16 + n * 4}, 393 ${-12 + n * 1.5}`}/>)}
    </svg>
    <header>
      <h2 id="sx-up-next-title" tabIndex={-1}>Up next</h2>
      {actions.length > 1 && <div>
        <button type="button" aria-label="Previous action" onClick={() => move(-1)}><ChevronLeft size={18}/></button>
        <span aria-live="polite" aria-atomic="true">{index + 1} / {actions.length}</span>
        <button type="button" aria-label="Next action" onClick={() => move(1)}><ChevronRight size={18}/></button>
      </div>}
    </header>
    <div ref={rail} className="sx-next-rail" onScroll={({ currentTarget }) => {
      const position = Math.round(currentTarget.scrollLeft / currentTarget.clientWidth);
      setIndex(Math.min(actions.length - 1, Math.max(0, position)));
    }}>
      {actions.map(action => {
        const Icon = action.kind === 'event' ? MapPin : icons[action.kind].icon;
        return <Link key={action.to} to={action.to}>
          <span className="sr-only">{action.label} </span>
          <h3>{action.title}</h3>
          <span><Clock3 size={15} aria-hidden="true"/>{actionTiming(action, date, time)}</span>
          {action.context && <span><Icon size={15} aria-hidden="true"/>{action.context}</span>}
          <i aria-hidden="true"><ArrowRight size={20}/></i>
        </Link>;
      })}
    </div>
  </section>;
}

export default function OverviewNextActions({ overview, now, timezone, date, time, canCreateEnquiry, compact = false }) {
  const actions = overviewNextActions(overview, now, timezone).slice(0, 3);
  if (compact && actions.length) return <PhoneActions key={actions.map(item => item.to).join('|')} actions={actions} date={date} time={time} />;
  const [first, ...others] = actions;
  const description = action => [actionTiming(action, date, time), action.context].filter(Boolean).join(' · ');

  return <section className={'studio-card sx-up-next' + (compact ? ' sx-up-next-compact' : '')} aria-labelledby="sx-up-next-title" aria-busy={!overview}>
    <h2 id="sx-up-next-title" tabIndex={-1}>Up next</h2>
    {!overview ? <p className="sx-up-next-meta">Loading your next action…</p> : first ? <>
      <div className="sx-up-next-lead">
        <StudioAppIcon {...icons[first.kind]} size={40} />
        <div><h3>{first.title}</h3><p className="sx-up-next-meta">{description(first)}</p></div>
        <Link to={first.to} className="studio-button primary" aria-label={first.label + ': ' + first.title}>{first.label}<ArrowRight size={16} aria-hidden="true" /></Link>
      </div>
      {others.length > 0 && <details className="sx-up-next-more">
        <summary><span>See {others.length} more {others.length === 1 ? 'action' : 'actions'}</span><ChevronDown size={16} aria-hidden="true" /></summary>
        <ul>{others.map(action => <li key={action.to}><Link to={action.to}>
          <div><strong>{action.title}</strong><span className="sx-up-next-meta">{description(action)}</span></div>
          <ArrowRight size={16} aria-hidden="true" />
        </Link></li>)}</ul>
      </details>}
    </> : <div className="sx-up-next-lead">
      <StudioAppIcon icon={CheckCheck} tone="green" size={40} />
      <div><h3>No suggested action right now</h3><p className="sx-up-next-meta">Check back for follow-ups, pending tasks and upcoming events.</p></div>
      {canCreateEnquiry && <Link className="studio-button" to="/admin/crm?new=1">Add enquiry<ArrowRight size={16} aria-hidden="true" /></Link>}
    </div>}
  </section>;
}
