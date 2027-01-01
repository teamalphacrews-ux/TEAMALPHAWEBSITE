import { hasFeature, requestUpgrade } from "../../../saas/planAccess.js";
import { TabReads } from '../../utils/useTabReads';
import { useContext, useEffect, useEffectEvent, useMemo, useState } from 'react';
import axios from 'axios';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowUpRight, CalendarDays, Check, Folder, LockKeyhole, MessageSquare, Plus, SlidersHorizontal } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { formatWorkspaceNumber } from '../../../utils/workspaceLocale';
import { studioDayKey } from '../../../utils/studioTime';
import { operationAPI } from '../operations/operationsUtils';
import { WorkspaceActionMenu } from '../operations/WorkspaceActionMenu';
import OverviewDaySchedule from './OverviewDaySchedule';
import WorkloadPlot from './WorkloadPlot';
import VisionSummary, { VisionMetrics } from './VisionSummary';
import { FocusTiles } from '../../focus/FocusTiles';
import WorkdeskNumber from './WorkdeskNumber';
import WorkspaceMotionTitle from '../common/WorkspaceMotionTitle';
import RestartPreviewLink from '../../../saas/RestartPreviewLink';
import { taskGroups, taskBreakdown, projectBreakdown, enquiryBreakdown, sessionBreakdown, workBuckets } from './workdeskStats';
import './commercialWorkdesk.css';

export function WorkdeskIntro({ title, subtitle, children }) {
  return <div className="sx-desk-heading">
    <div className="sx-desk-intro">
      {children}
      <WorkspaceMotionTitle>{title}</WorkspaceMotionTitle>
      {subtitle && <p>{subtitle}</p>}
    </div>
    <FocusTiles />
  </div>;
}

export function WorkdeskHeader({ loginWelcome, greeting, name, today, date, context, todayMode, chooseView, onCustomize, canCreateTask }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const shootDay = hasFeature(user?.workspace, 'shootDay');
  const title = todayMode ? (loginWelcome || greeting + ', ' + name) : 'Studio insights';
  const subtitle = todayMode ? context : loginWelcome;
  return <header className="sx-desk-header">
    <WorkdeskIntro title={title} subtitle={subtitle}>
      <time dateTime={today}>
        <CalendarDays size={14} aria-hidden="true" />
        {date(today, { weekday: 'long', day: 'numeric', month: 'short' })}
      </time>
    </WorkdeskIntro>
    <div className="sx-desk-tools">
      <div className="sx-desk-views" role="group" aria-label="Overview view">
        <button type="button" aria-pressed={todayMode} onClick={() => chooseView('today')}>Today</button>
        <button type="button" aria-pressed={!todayMode} onClick={() => chooseView('insights')}>Insights</button>
      </div>
      <div className="sx-desk-actions">
        <RestartPreviewLink className="studio-control-button" />
        <WorkspaceActionMenu label={<><SlidersHorizontal size={16} aria-hidden="true" /><span className="sx-desk-options-text">View options</span></>} ariaLabel="Overview options" hideChevron className="sx-desk-options">
          <button aria-haspopup="dialog" onClick={onCustomize}>Customize overview</button>
          <button aria-haspopup={shootDay ? undefined : 'dialog'} onClick={() => shootDay ? navigate('/admin/shoot-day') : requestUpgrade('shootDay')}>
            {!shootDay && <LockKeyhole size={15} aria-hidden="true" />} {shootDay ? 'Open Shoot day' : 'Shoot day · Plus'}
          </button>
        </WorkspaceActionMenu>
        {canCreateTask && <Link className="sx-desk-new" to="/admin/post-production?new=1"><Plus size={16} aria-hidden="true" />New task</Link>}
      </div>
    </div>
  </header>;
}

function useWorkdeskList(endpoint, enabled, token, refreshKey, retry) {
  const tabReads = useContext(TabReads);
  const key = endpoint + '?view=overview';
  const [records, setRecords] = useState(() => enabled && token ? tabReads?.get(key) : undefined);
  const showingRecent = useEffectEvent(() => records && records === tabReads?.get(key));
  useEffect(() => {
    if (!enabled || !token) return;
    const controller = new AbortController();
    let fetching = false;
    async function load() {
      if (fetching) return;
      fetching = true;
      const remember = tabReads?.begin(key);
      try {
        const response = await axios.get(operationAPI + endpoint, {
          params: { view: 'overview' },
          signal: controller.signal,
          headers: { Authorization: 'Bearer ' + token },
        });
        if (controller.signal.aborted) return;
        if (Array.isArray(response.data)) remember?.(response.data);
        setRecords(Array.isArray(response.data) ? response.data : null);
      } catch {
        if (!controller.signal.aborted) setRecords(null);
      } finally {
        fetching = false;
      }
    }
    const reuse = tabReads && !refreshKey && !retry && showingRecent();
    const cancel = reuse ? tabReads.revalidate(key, load) : undefined;
    if (!reuse) load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, 60000);
    return () => { cancel?.(); controller.abort(); clearInterval(timer); };
  }, [endpoint, enabled, token, refreshKey, retry, tabReads, key]);
  return records;
}

const sum = values => values.reduce((total, value) => total + value, 0);
const stageLabels = ['Done', 'Moving', 'Waiting'];

function WorkBreakdown({ rows, format, numberFormat }) {
  return <>
    <ul className="sx-desk-key" aria-label="Status legend">{stageLabels.map((label, i) => <li key={label}><i data-stage={i}/>{label}</li>)}</ul>
    <div>{rows.map((row, rowIndex) => {
      const { id, label, counts, to, failed } = row;
      const total = counts && sum(counts);
      const status = counts ? format(total) + ' total, ' + counts.map((n, i) => format(n) + ' ' + stageLabels[i].toLowerCase()).join(', ')
        : failed ? 'Unavailable' : 'Loading';
      return <Link key={id} to={to} className="sx-desk-work-row" data-empty={total === 0 || undefined} style={{ '--desk-row': rowIndex }} aria-label={label + ': ' + status}>
        <span className="sx-desk-work-name"><i><row.icon size={15}/></i>{label}</span>
        <span className="sx-desk-count"><strong><WorkdeskNumber value={total} numberFormat={numberFormat}/></strong><small>{counts ? total ? format(counts[0]) + ' done' : 'No records' : failed ? 'Unavailable' : 'Loading'}</small></span>
        {total !== 0 && <span className="sx-desk-bars" aria-hidden="true">{counts ? counts.map((n, i) => <span key={i} data-stage={i} data-empty={!n} style={{ flexGrow: n, '--desk-step': rowIndex * 3 + i, marginInlineStart: n && counts.slice(0, i).some(Boolean) ? 3 : 0 }}>{format(n)}</span>) : <span className="sx-desk-bar-empty">—</span>}</span>}
        <i className="sx-desk-row-arrow"><ArrowUpRight size={14}/></i>
      </Link>;
    })}</div>
  </>;
}

function StudioPulse({ tasks, events, timezone, today, date, numberFormat, retry }) {
  const format = value => formatWorkspaceNumber(value, { numberFormat });
  const [scope, setScope] = useState('all');
  const [period, setPeriod] = useState('days');
  const buckets = useMemo(() => workBuckets(tasks, events, period, today, timezone), [tasks, events, period, today, timezone]);
  const needed = scope === 'all' ? [tasks, events] : [scope === 'tasks' ? tasks : events];
  const failed = needed.includes(null), ready = needed.every(Array.isArray);
  const values = buckets.map(row => scope === 'all' ? row.tasks + row.sessions : row[scope]);
  const total = ready ? sum(values) : null;
  const series = scope === 'tasks' ? 'task deadlines' : scope === 'sessions' ? 'sessions' : 'scheduled items';
  const label = day => date(day, period === 'days' ? { weekday: 'short', day: 'numeric' } : period === 'weeks' ? { day: 'numeric', month: 'short' } : { month: 'short' });
  return <section className="sx-desk-card sx-desk-pulse" data-empty={total === 0 || undefined} aria-labelledby="desk-pulse-heading">
    <header className="sx-desk-card-head"><div><h2 id="desk-pulse-heading">Studio pulse</h2><p>Upcoming sessions and task deadlines</p></div>
      <div className="sx-desk-filters"><select value={scope} aria-label="Workload series" onChange={e => setScope(e.target.value)}>
        <option value="all">All work</option><option value="tasks">Tasks</option><option value="sessions">Sessions</option></select>
        <div role="group" aria-label="Workload period">{[['days', '7 days'], ['weeks', '8 weeks'], ['months', '6 months']].map(([value, text]) =>
          <button key={value} type="button" aria-pressed={period === value} onClick={() => setPeriod(value)}>{text}</button>)}</div>
      </div>
    </header>
    {total > 0 && <>
      <p className="sx-desk-volume" aria-live="polite"><strong><WorkdeskNumber value={total} numberFormat={numberFormat}/></strong> {series}</p>
      <WorkloadPlot buckets={buckets} values={values} label={label} format={format} series={series}/>
    </>}
    {total === 0 && <p className="sx-desk-empty-period" role="status">No {series} in this period.</p>}
    {!ready && <div className="sx-desk-no-chart" role="status">{failed ? <><p>Workload couldn’t load.</p><button type="button" onClick={retry}>Try again</button></> : 'Loading workload…'}</div>}
  </section>;
}

function TaskStatus({ counts, format, numberFormat, failed, retry }) {
  const total = counts && sum(counts);
  let drawn = 0;
  return <section className="sx-desk-card sx-desk-status" aria-labelledby="desk-status-heading">
    <header className="sx-desk-card-head"><div><h2 id="desk-status-heading">Task status</h2><p>{counts ? format(total) + (total === 1 ? ' production task' : ' production tasks') : failed ? 'Task totals unavailable' : 'Loading task totals…'}</p></div>
      <Link to="/admin/post-production">Board</Link></header>
    <div className="sx-desk-status-body"><div className="sx-desk-ring">
      <svg viewBox="0 0 112 112" aria-hidden="true"><circle className="sx-ring-track" cx="56" cy="56" r="46"/>
        {counts?.map((value, i) => {
          const length = total ? value * 100 / total : 0, start = drawn;
          drawn += length;
          return <circle key={i} cx="56" cy="56" r="46" pathLength="100" data-status={i} style={{ '--desk-step': i }}
            strokeDasharray={length + ' ' + (100 - length)} strokeDashoffset={-start}/>;
        })}
      </svg>
      <div><strong><WorkdeskNumber value={total ? Math.round(counts[3] * 100 / total) : null} numberFormat={numberFormat} suffix="%"/></strong><small>done</small></div>
    </div><dl>{taskGroups.map((stage, i) => <div key={stage}><dt><i data-status={i}/>{stage}</dt><dd>{format(counts?.[i])}</dd></div>)}</dl></div>
    {failed && <button type="button" className="sx-desk-text-button" onClick={retry}>Retry task status</button>}
  </section>;
}

export default function CommercialWorkdesk({ phone, metrics, overview, overviewError, refreshOverview, preferences, timezone, now, date, refreshKey, cardContent, remove, nextActions, welcome }) {
  const visible = id => preferences.visibleCards.includes(id);
  const pulse = visible('productionPulse');
  const hasTasks = visible('pendingTasks') || pulse;
  const hasEvents = visible('upcomingEvents') || visible('upcomingSchedule') || pulse;
  const { token } = useAuth();
  const [retryKey, setRetryKey] = useState(0);
  const retry = () => setRetryKey(value => value + 1);
  const tasks = useWorkdeskList('/api/tasks', hasTasks, token, refreshKey, retryKey);
  const projects = useWorkdeskList('/api/studio-projects', visible('bookedProjects'), token, refreshKey, retryKey);
  const events = useWorkdeskList('/api/calendar', hasEvents, token, refreshKey, retryKey);
  const today = studioDayKey(now, timezone);
  const counts = useMemo(() => taskBreakdown(tasks), [tasks]);
  const projectCounts = useMemo(() => projectBreakdown(projects), [projects]);
  const format = value => formatWorkspaceNumber(value, preferences);
  const rows = [
    { id: 'pendingTasks', label: 'Tasks', icon: Check, to: '/admin/post-production', counts: counts && [counts[3], counts[1] + counts[2], counts[0]], failed: tasks === null },
    { id: 'bookedProjects', label: 'Projects', icon: Folder, to: '/admin/studio-projects', counts: projectCounts, failed: projects === null },
    { id: 'openEnquiries', label: 'Enquiries', icon: MessageSquare, to: '/admin/crm', counts: enquiryBreakdown(overview?.pipeline), failed: Boolean(overviewError) },
    { id: 'upcomingEvents', label: 'Sessions', icon: CalendarDays, to: '/admin/calendar', counts: sessionBreakdown(events, now.getTime(), today), failed: events === null },
  ].filter(row => visible(row.id));
  const schedule = visible('upcomingSchedule') && <OverviewDaySchedule key="schedule" compact phone={phone} timezone={timezone} preferences={preferences} refreshKey={refreshKey}
    calendarResult={{ events: events || null, error: events === null }} retryCalendar={retry} remove={remove('upcomingSchedule', 'Upcoming schedule')}/>;
  const actionQueue = visible('actionQueue') && cardContent.actionQueue;
  const totals = <VisionMetrics phone={phone} metrics={metrics} numberFormat={preferences.numberFormat} />;
  const progress = <VisionSummary key="progress" rows={rows} format={format} retry={overviewError ? refreshOverview : retry}>
    <WorkBreakdown rows={rows} format={format} numberFormat={preferences.numberFormat}/>
  </VisionSummary>;
  return <div className="sx-desk-flow">
    {phone ? <>{nextActions}{totals}</> : <>{totals}{nextActions}</>}
    {(schedule || rows.length > 0) && <div className="sx-desk-dashboard sx-desk-day">
      {phone ? <>{schedule}{progress}</> : <>{progress}{schedule}</>}
    </div>}
    <div className="sx-desk-dashboard">
      {actionQueue}
      {visible('financePulse') && cardContent.financePulse}
      {pulse && <StudioPulse tasks={tasks} events={events} timezone={timezone} today={today} date={date} numberFormat={preferences.numberFormat} retry={retry}/>}
      {visible('pendingTasks') && <TaskStatus counts={counts} format={format} numberFormat={preferences.numberFormat} failed={tasks === null} retry={retry}/>}
    </div>
    {visible('recentEnquiries') && cardContent.recentEnquiries}
    {preferences.showInspiration && welcome}
    {visible('quickActions') && cardContent.quickActions}
  </div>;
}
