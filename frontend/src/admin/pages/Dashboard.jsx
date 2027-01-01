import HelpWithError from '../components/common/HelpWithError';
import { useLoginWelcome } from '../../saas/useLoginWelcome';
import WorkspaceMotionTitle from '../components/common/WorkspaceMotionTitle';
import { hasFullModuleAccess, canAccessStudioPath } from '../../utils/moduleAccess';
import { workspacePrimaryItems, workspaceNavigationGroups } from '../components/common/workspaceNavigation';
import StudioButton from '../components/common/StudioButton';
import { TabReads } from '../utils/useTabReads';
import { useContext, useEffectEvent, lazy, Suspense, useState, useEffect, useRef } from 'react';
import { Link, useOutletContext, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import toast from 'react-hot-toast';
import { Plus, ArrowUpRight, CalendarDays, MessageSquare, Folder, Clapperboard, Check, RefreshCw, ArrowRight, CircleCheck, FileText, Wallet, ChevronRight, GripVertical, X, Sparkles, ArrowDown, Undo2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import StudioAppIcon from '../components/common/StudioAppIcon';
import { useStudioPreferences } from '../components/common/StudioPreferences';
import OverviewCustomizerDialog from '../components/common/OverviewCustomizerDialog';
import OverviewFinanceCard from '../components/finance/OverviewFinanceCard';
import { useStudioIdentity } from '../../utils/studioIdentity';
import { formatWorkspaceDate, formatWorkspaceTime, formatWorkspaceNumber, resolveWorkspaceTimezone } from '../../utils/workspaceLocale';
import { studioText } from '../../utils/studioTranslations';
import { dashboardWork, taskIsOverdue } from '../../utils/dashboardData';
import { buildOverviewGridLayout } from '../../utils/overviewGridLayout';
import { recordDestination } from '../../utils/studioNavigation';
import { leadStatusLabel } from '../components/studio/leadUtils';
import OverviewWelcome from '../components/overview/OverviewWelcome';
import OverviewDaySchedule from '../components/overview/OverviewDaySchedule';
import FirstBookingGuide from '../components/overview/FirstBookingGuide';
import { firstBookingGuideKey, guideDismissed } from '../../utils/firstBookingGuide';
import OverviewNextActions from '../components/overview/OverviewNextActions';
import CommercialWorkdesk, { WorkdeskHeader, WorkdeskIntro } from '../components/overview/CommercialWorkdesk';
import { studioDayKey } from '../../utils/studioTime';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../saas/release';
import { workspaceId } from '../../saas/workspaceValues';
import { assignedOverviewAction } from '../../utils/overviewNextActions';
import { canWriteWorkspaceModule } from '../../utils/workspaceActions';
import StudioResetNotice from '../components/settings/StudioResetNotice';
import './overviewDashboard.css';
import './overviewReference.css';
import './overviewPhone.css';
import './overviewRecovery.css';
import './overviewReflow.css';
import './visionOverview.css';
import './phoneOverview.css';

const OverviewCardGrid = lazy(() => import('../components/overview/OverviewCardGrid'));
const API = import.meta.env.VITE_API_URL || '';
const statusClass = status => status === 'Converted' ? 'green' : ['Meeting', 'Negotiation'].includes(status) ? 'gold' : '';
const initials = name => name?.split(/\s+/).filter(part => /[a-zA-Z0-9]/.test(part)).slice(0, 2).map(part => part[0]).join('') || 'TA';

export default function Dashboard() {
  const { user, token } = useAuth();
  const loginWelcome = useLoginWelcome();
  if (hasFullModuleAccess(user)) return <FullDashboard loginWelcome={loginWelcome} key={IS_COMMERCIAL_DEPLOYMENT ? workspaceId(user?.workspace) + ':' + token : 'personal'} />;
  const links = [...workspacePrimaryItems, ...workspaceNavigationGroups.flatMap(group => group.items), { name: 'Invoices', path: '/admin/invoices', icon: FileText }, { name: 'Settings', path: '/admin/settings', icon: Folder }].filter((item, index, items) => item.path !== '/admin' && canAccessStudioPath(user, item.path) && items.findIndex(other => other.path === item.path) === index);
  const action = IS_COMMERCIAL_DEPLOYMENT ? assignedOverviewAction(links) : null;
  const otherLinks = links.filter(item => item.path !== action?.path);
  const welcome = loginWelcome || (user?.firstName ? 'Welcome, ' + user.firstName : 'Welcome');
  const hint = 'Open an area assigned to your account.';
  const label = <span className="studio-eyebrow">YOUR WORKSPACE</span>;
  return <div className={IS_COMMERCIAL_DEPLOYMENT ? 'sx-studio-desk' : undefined}>
    {IS_COMMERCIAL_DEPLOYMENT ? <header className="sx-desk-header">
      <WorkdeskIntro title={welcome} subtitle={hint}>{label}</WorkdeskIntro>
    </header> : <div className="studio-page-heading"><div>{label}<WorkspaceMotionTitle>{welcome}</WorkspaceMotionTitle><p className="studio-muted">{hint}</p></div></div>}
    {action && <section className="studio-card sx-up-next" aria-labelledby="assigned-start-title">
      <h2 id="assigned-start-title">Where to start</h2>
      <p className="sx-up-next-meta">{action.detail}</p>
      <Link className="studio-button primary sx-assigned-action" to={action.path}>{action.label}<ArrowRight size={16} aria-hidden="true" /></Link>
    </section>}
    {(otherLinks.length > 0 || !links.length) && <section className="studio-card"><div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 12 }}>{otherLinks.map(item => <Link key={item.path} className="studio-button" to={item.path}><item.icon size={18} />{item.name}<ArrowUpRight size={15} /></Link>)}</div>{!links.length && <p className="studio-muted">No modules have been assigned yet. Ask a team administrator to update your access.</p>}</section>}
  </div>;
}
function FullDashboard({ loginWelcome }) {
  const outlet = useOutletContext();
  const phoneLayout = IS_COMMERCIAL_DEPLOYMENT && Boolean(outlet?.phoneLayout);
  const { user, logout } = useAuth();
  const { preferences, toggleCard, resetCards, update } = useStudioPreferences();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedView = IS_COMMERCIAL_DEPLOYMENT ? searchParams.get('view') : null;
  const explicitView = requestedView === 'today' || requestedView === 'insights';
  const todayMode = (explicitView ? requestedView : preferences.overviewMode) === 'today';
  const chooseView = overviewMode => {
    update({ overviewMode });
    if (explicitView) setSearchParams(previous => {
      const next = new URLSearchParams(previous);
      next.set('view', overviewMode);
      return next;
    }, { replace: true });
  };
  const requestOwnerActions = IS_COMMERCIAL_DEPLOYMENT && todayMode;
  const guideKey = requestOwnerActions ? firstBookingGuideKey(user) : '';
  const [dismissedGuide, setDismissedGuide] = useState('');
  const dismissGuide = () => {
    setDismissedGuide(guideKey);
    try { localStorage.setItem(guideKey, 'hidden'); } catch { /* Hide for this visit if storage is unavailable. */ }
    requestAnimationFrame(() => document.getElementById('sx-up-next-title')?.focus({ preventScroll: true }));
  };
  const canCreateEnquiry = !IS_COMMERCIAL_DEPLOYMENT || canWriteWorkspaceModule(user, 'enquiries');
  const { identity } = useStudioIdentity();
  const timezone = resolveWorkspaceTimezone(preferences, identity?.timezone);
  const t = text => studioText(preferences.language, text);
  const dateFormat = (value, options) => formatWorkspaceDate(value, preferences, identity?.timezone, options);
  const timeFormat = value => formatWorkspaceTime(value, preferences, identity?.timezone);
  const [customizing, setCustomizing] = useState(false);
  const remove = (id, label) => <button type="button" className="overview-hide-card" aria-label={'Hide ' + label + ' card'} title="Hide card" onClick={() => toggleCard(id)}><X size={13} /></button>;
  const tabReads = useContext(TabReads);
  const firstBooking = Boolean(guideKey && !guideDismissed(guideKey));
  const overviewKey = JSON.stringify(['studio-overview', timezone, requestOwnerActions, firstBooking]);
  const [overview, setOverview] = useState(() => tabReads?.get(overviewKey) ?? null);
  const showingRecent = useEffectEvent(() => overview && overview === tabReads?.get(overviewKey));
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [ideaRevision, setIdeaRevision] = useState(0);
  const refreshOverview = () => { setRefreshKey(value => value + 1); setIdeaRevision(value => value + 1); };
  const [completing, setCompleting] = useState(null);
  const [completedTasks, setCompletedTasks] = useState([]);
  const [recoveryError, setRecoveryError] = useState('');
  const taskRequest = useRef(false);
  const taskRevision = useRef(0);
  const mounted = useRef(true);
  const taskControls = useRef(new Map());
  const taskFocus = useRef(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (completing || !taskFocus.current) return;
    const control = taskControls.current.get(taskFocus.current);
    if (control) { control.focus({ preventScroll: true }); taskFocus.current = null; }
  }, [completing, completedTasks, overview]);
  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      if (taskRequest.current) return;
      const revision = taskRevision.current;
      const remember = tabReads?.begin(overviewKey);
      try {
        const result = await axios.get(API + '/api/dashboard/studio-overview', {
          headers: { Authorization: 'Bearer ' + localStorage.getItem('token') }, signal: controller.signal,
          params: { timezone, ...(requestOwnerActions ? { nextActions: '1' } : {}),
            ...(firstBooking ? { firstBooking: '1' } : {}) },
        });
        // Keep an already-running sample server usable without resetting its temporary records.
        // Production insights always come from the workspace-scoped backend aggregates.
        if (import.meta.env.DEV && user?.isPreview && !requestOwnerActions && !result.data.insights) {
          try {
            const headers = { Authorization: 'Bearer ' + localStorage.getItem('token') };
            const [leads, tasks, events, { buildPreviewOverviewInsights }] = await Promise.all([
              axios.get(API + '/api/leads', { headers, signal: controller.signal }),
              axios.get(API + '/api/tasks', { headers, signal: controller.signal }),
              axios.get(API + '/api/calendar', { headers, signal: controller.signal }),
              import('../../utils/previewOverviewInsights.js'),
            ]);
            const now = new Date();
            result.data.insights = buildPreviewOverviewInsights({ leads: leads.data, tasks: tasks.data, events: events.data, now, timezone });
            if (Array.isArray(tasks.data)) result.data.summary.overdueTasks = tasks.data.filter(task => task.status === 'pending' && taskIsOverdue(task, now, timezone)).length;
          } catch (previewError) {
            if (axios.isCancel(previewError)) return;
            // An unavailable sample list must not turn a working overview into an error.
          }
        }
        if (controller.signal.aborted || taskRequest.current || revision !== taskRevision.current) return;
        setCompletedTasks(items => items.filter(item => !result.data.actionQueue?.some(task => task._id === item._id && task.status === 'pending')));
        remember?.(result.data);
        setOverview(result.data); setError('');
      } catch (err) {
        if (axios.isCancel(err)) return;
        if (err.response?.status === 401) { logout(); return; }
        if (err.response?.status === 403) setOverview(null);
        setError('Your studio data could not be loaded. Check the connection and try again.');
      }
    };
    const reuse = tabReads && !refreshKey && showingRecent();
    const cancel = reuse ? tabReads.revalidate(overviewKey, load) : undefined;
    if (!reuse) load();
    const timer = setInterval(() => { if (!IS_COMMERCIAL_DEPLOYMENT || !document.hidden) load(); }, 60000);
    return () => { cancel?.(); controller.abort(); clearInterval(timer); };
  }, [refreshKey, logout, timezone, user?.isPreview, requestOwnerActions, firstBooking, overviewKey, tabReads]);

  const changeTaskStatus = async (task, status) => {
    // Catch repeat taps before React renders the loading state.
    if (taskRequest.current) return;
    taskRequest.current = true;
    taskRevision.current += 1;
    taskFocus.current = task._id + (status === 'completed' ? ':complete' : ':undo');
    setCompleting(task._id);
    setRecoveryError('');
    try {
      const headers = { Authorization: 'Bearer ' + localStorage.getItem('token') };
      let previousTask = task;
      if (status === 'completed') {
        // The aggregate omits production stage. Capture it before completing so
        // Undo restores a client-visible Editing/In review stage exactly.
        const response = await axios.get(API + '/api/tasks', { headers });
        if (!mounted.current) return;
        const current = Array.isArray(response.data) && response.data.find(item => item._id === task._id);
        if (!current || current.status !== 'pending') {
          setRefreshKey(value => value + 1);
          toast.error('This task has changed. Refresh the queue before completing it.');
          return;
        }
        previousTask = { ...current, lead: task.lead };
      }
      const values = status === 'pending' && previousTask.productionStage ? { status, productionStage: previousTask.productionStage } : { status };
      await axios.patch(API + '/api/tasks/' + task._id, values, { headers });
      if (!mounted.current) return;
      if (status === 'completed') {
        setCompletedTasks(items => [...items.filter(item => item._id !== task._id), previousTask]);
        taskFocus.current = task._id + ':undo';
        toast.success('Task completed. Undo is available in the action queue.');
      } else {
        setCompletedTasks(items => items.filter(item => item._id !== task._id));
        taskFocus.current = task._id + ':complete';
        toast.success('Task restored to your action queue.');
      }
      const countChange = status === 'completed' ? -1 : 1;
      const overdueChange = taskIsOverdue(previousTask, new Date(), timezone) ? countChange : 0;
      setOverview(current => current ? { ...current, actionQueue: [...(current.actionQueue || []).filter(item => item._id !== task._id), ...(status === 'pending' ? [{ ...previousTask, status: 'pending' }] : [])], summary: { ...current.summary, pendingTasks: Math.max(0, (Number(current.summary?.pendingTasks) || 0) + countChange), overdueTasks: Math.max(0, (Number(current.summary?.overdueTasks) || 0) + overdueChange) } } : current);
      setRefreshKey(value => value + 1);
    } catch {
      if (!mounted.current) return;
      if (status === 'pending') setRecoveryError('The task could not be restored. Check your connection, then try Undo again.');
      else toast.error('Could not complete the task. Please try again.');
    } finally {
      taskRequest.current = false;
      taskRevision.current += 1;
      if (mounted.current) setCompleting(null);
    }
  };
  const summary = overview?.summary || {};
  const today = new Date();
  const hour = Number(new Intl.DateTimeFormat('en-IN', { timeZone: timezone, hour: 'numeric', hourCycle: 'h23' }).format(today));
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const metrics = [
    { id: 'openEnquiries', title: 'Open enquiries', value: summary.openEnquiries, icon: MessageSquare, tone: 'blue', note: 'In your active pipeline', path: '/admin/crm' },
    { id: 'bookedProjects', title: 'Booked projects', value: summary.bookedProjects, icon: Folder, tone: 'indigo', note: 'Confirmed client projects', path: '/admin/studio-projects' },
    { id: 'upcomingEvents', title: 'Upcoming events', value: summary.upcomingEvents, icon: CalendarDays, tone: 'rose', note: 'Shoots, meetings and more', path: '/admin/calendar' },
    { id: 'pendingTasks', title: 'Pending tasks', value: summary.pendingTasks, icon: Clapperboard, tone: 'amber', note: summary.overdueTasks ? summary.overdueTasks + ' overdue' : 'No overdue tasks', alert: summary.overdueTasks > 0, path: '/admin/post-production' },
  ];
  const work = dashboardWork(overview?.upcomingEvents, overview?.actionQueue, today, timezone);
  const tasks = work.tasks;
  const recoverableTasks = completedTasks;
  const enquiries = overview?.recentEnquiries || [];
  const emptyLabel = error ? 'Studio data is temporarily unavailable.' : 'Loading your studio…';
  const quickActions = [
    { title: 'Quotations', note: 'Prepare and manage proposals', icon: FileText, tone: 'amber', path: '/admin/quotations' },
    { title: 'Finance', note: 'Invoices, payments and expenses', icon: Wallet, tone: 'green', path: '/admin/finance' },
    { title: 'Production', note: 'Plan your next delivery', icon: Clapperboard, tone: 'violet', path: '/admin/projects' },
  ];

  const cardContent = {
    ...Object.fromEntries(metrics.map(metric => [metric.id, <div className="studio-metric overview-stat" data-overview-card={metric.id}><Link to={metric.path} className="overview-stat-content">
            <div className="studio-metric-top"><span lang={preferences.language} dir="auto">{t(metric.title)}</span><StudioAppIcon icon={metric.icon} tone={metric.tone} size={40} /></div>
            <strong className="studio-metric-value">{formatWorkspaceNumber(metric.value, preferences)}</strong>
            <div className={'studio-metric-foot' + (metric.alert ? ' studio-metric-alert' : '')}><span>{overview ? metric.note : 'Awaiting studio data'}</span><ArrowUpRight size={14} /></div>
          </Link>{remove(metric.id, metric.title)}</div>])),
    upcomingSchedule: <OverviewDaySchedule phone={phoneLayout} timezone={timezone} preferences={preferences} refreshKey={refreshKey} remove={remove('upcomingSchedule', 'Upcoming schedule')} />,
    actionQueue: (<section ref={element => taskControls.current.set('queue', element)} id="overview-work" tabIndex={-1} className="studio-card studio-action-card overview-workspace-card" aria-labelledby="overview-tasks-title" data-overview-card="actionQueue">
          <div className="studio-card-heading"><div><h3 id="overview-tasks-title" lang={preferences.language} dir="auto">{t('Action queue')}<span className="studio-inline-count">{summary.pendingTasks ?? '—'}</span></h3><p className="studio-card-subtitle">{work.overdueTasks ? work.overdueTasks + ' overdue. Start with the earliest deadline.' : 'Your next tasks, ordered by deadline.'}</p></div><div className="overview-card-actions"><Link to="/admin/post-production">View all<ArrowUpRight size={14} /></Link>{remove('actionQueue', 'Action queue')}</div></div>

          <div className="studio-task-list">
            {recoverableTasks.length > 0 && <div className="ov-task-recovery" aria-label="Recently completed tasks">
              <p className="ov-recovery-heading" role="status">{recoverableTasks.length === 1 ? 'Task completed' : recoverableTasks.length + ' tasks completed'}. You can undo this here.</p>
              {recoverableTasks.map(task => <div className="ov-recovery-row" key={task._id}>
                <CircleCheck size={18} aria-hidden="true" /><span>{task.title}</span>
                <StudioButton ref={element => taskControls.current.set(task._id + ':undo', element)} type="button" variant="secondary" icon={Undo2} aria-label={'Undo completion: ' + task.title} loading={completing === task._id} loadingLabel="Restoring task" disabled={Boolean(completing)} onClick={() => changeTaskStatus(task, 'pending')}>Undo</StudioButton>
                <StudioButton type="button" variant="icon" icon={X} label={'Dismiss completed task: ' + task.title} disabled={Boolean(completing)} onClick={() => { const next = recoverableTasks.find(item => item._id !== task._id); taskFocus.current = next ? next._id + ':undo' : tasks[0] ? tasks[0]._id + ':complete' : 'queue'; setCompletedTasks(items => items.filter(item => item._id !== task._id)); }} />
              </div>)}
              {recoveryError && <p className="ov-recovery-error" role="alert">{recoveryError}</p>}
            </div>}
            {tasks.length ? tasks.slice(0, 4).map(task => {
              const overdue = taskIsOverdue(task, today, timezone);
              const due = <span className={'studio-task-due' + (overdue ? ' overdue' : '')}>{overdue ? 'Overdue' : task.dueDate ? dateFormat(task.dueDate, { day: 'numeric', month: 'short' }) : 'No due date'}</span>;
              const client = task.lead?.name || 'Studio task';
              return (
                <div className="studio-task-row" key={task._id}>
                  <StudioButton ref={element => taskControls.current.set(task._id + ':complete', element)} type="button" variant="icon" className="studio-task-check" icon={Check} label={'Complete task: ' + task.title} loading={completing === task._id} loadingLabel={'Completing task: ' + task.title} disabled={Boolean(completing)} onClick={() => changeTaskStatus(task, 'completed')} />
                  <div>
                    <h3><Link to={task.lead?._id ? recordDestination('enquiry', task.lead._id) : '/admin/post-production'}>{task.title}</Link></h3>
                    {phoneLayout ? <div className="sx-overview-task-meta"><span>{client}</span>{due}</div> : <p>{client}</p>}
                  </div>
                  {!phoneLayout && due}
                </div>
              );
            }) : !recoverableTasks.length && <div className="studio-empty"><CircleCheck size={26} /><span>{overview && !error ? 'You’re all caught up. No pending tasks.' : emptyLabel}</span></div>}
          </div>
        </section>),
    recentEnquiries: (<section className="studio-card studio-recent-card overview-workspace-card" aria-labelledby="overview-enquiries-title" data-overview-card="recentEnquiries">
          <div className="studio-card-heading"><div><h3 id="overview-enquiries-title" lang={preferences.language} dir="auto">{t('Recent enquiries')}</h3><p className="studio-card-subtitle">The latest conversations with your studio.</p></div><div className="overview-card-actions"><Link to="/admin/crm">View all<ArrowUpRight size={14} /></Link>{remove('recentEnquiries', 'Recent enquiries')}</div></div>
          {enquiries.length ? (
            <ul className="overview-enquiry-list">
              {enquiries.slice(0, 4).map(lead => (
                <li key={lead._id}><Link to={recordDestination('enquiry', lead._id)} className="overview-enquiry-row">
                  <span className="studio-client-initials" aria-hidden="true">{initials(lead.name)}</span>
                  <span className="overview-enquiry-person"><strong>{lead.name}</strong><small>{lead.eventType || 'To be discussed'} · {dateFormat(lead.eventDate)}</small><small className="overview-enquiry-added">Added {dateFormat(lead.createdAt, { day: 'numeric', month: 'short' })}</small></span>
                  <span className={'studio-badge ' + statusClass(lead.status)}>{leadStatusLabel(lead.status)}</span>
                  <ChevronRight size={15} aria-hidden="true" />
                </Link></li>
              ))}
            </ul>
          ) : <div className="studio-empty"><MessageSquare size={26} /><span>{overview && !error ? 'Your next enquiry will appear here.' : emptyLabel}</span>{overview && !error && canCreateEnquiry && <Link to="/admin/crm?new=1" className="studio-button small"><Plus size={14} />{t('New enquiry')}</Link>}</div>}
        </section>),
    quickActions: (<div className="overview-quick-wrapper" data-overview-card="quickActions">{remove('quickActions', 'Quick access')}<nav className="studio-quick-actions" aria-label="Quick access">
        {quickActions.map(action => <Link to={action.path} className="studio-quick-action" key={action.path}><StudioAppIcon icon={action.icon} tone={action.tone} size={40} /><span><strong>{t(action.title)}</strong><small>{action.note}</small></span><ArrowUpRight size={16} aria-hidden="true" /></Link>)}
      </nav></div>),
    financePulse: (<OverviewFinanceCard workdesk={IS_COMMERCIAL_DEPLOYMENT && todayMode} refreshKey={refreshKey} motionActive={true} remove={remove('financePulse', 'Finance pulse')} />),
  };

  const overviewContext = todayMode && overview
    ? `${work.todayEvents} ${work.todayEvents === 1 ? 'event' : 'events'} remaining today · ${work.overdueTasks} overdue ${work.overdueTasks === 1 ? 'task' : 'tasks'}`
    : dateFormat(today, { weekday: 'long', day: 'numeric', month: 'short' });
  const { visibleOrder, items: layoutItems } = buildOverviewGridLayout(preferences.cardOrder, preferences.visibleCards, {
    todayMode, showInspiration: preferences.showInspiration, showActivityStreak: preferences.showActivityStreak,
  });
  const welcome = <OverviewWelcome key={ideaRevision} name={user?.firstName || identity?.name || 'your studio'} greeting={greeting} date={dateFormat(today, { day: 'numeric', month: 'short', year: 'numeric' })} todayCount={overview ? work.todayEvents : null} pending={summary.pendingTasks} />;
  const workdesk = IS_COMMERCIAL_DEPLOYMENT && todayMode;
  const showGuide = guideKey && guideKey !== dismissedGuide && overview?.emptyBookingWorkspace === true;
  const nextActions = workdesk && !error && (showGuide ? <FirstBookingGuide dismiss={dismissGuide}/> :
    <OverviewNextActions overview={overview} now={today} timezone={timezone} date={dateFormat} time={timeFormat} canCreateEnquiry={canCreateEnquiry} compact={phoneLayout} />);
  const deskHasCards = preferences.visibleCards.some(id => !['activityMap', 'enquiryPipeline', 'bookingMomentum'].includes(id));
  return (
    <div className={'studio-overview studio-overview-modern overview-organized studio-overview-reference overview-phone-refined' + (IS_COMMERCIAL_DEPLOYMENT ? ' sx-studio-desk' : '')}>
      {IS_COMMERCIAL_DEPLOYMENT ? <WorkdeskHeader loginWelcome={loginWelcome} greeting={greeting} name={user?.firstName || identity?.name || 'your studio'} today={studioDayKey(today, timezone)} date={dateFormat} todayMode={todayMode}
        context={overview && todayMode ? `${formatWorkspaceNumber(summary.pendingTasks, preferences)} ${summary.pendingTasks === 1 ? 'task' : 'tasks'} · ${work.todayEvents} ${work.todayEvents === 1 ? 'session' : 'sessions'} left today` : null}
        chooseView={chooseView} onCustomize={() => setCustomizing(true)} canCreateTask={canWriteWorkspaceModule(user, 'production')} />
        : <div className="ov-page-toolbar"><div><span className="ov-page-eyebrow">YOUR CREATIVE WORKSPACE</span><WorkspaceMotionTitle>{loginWelcome || 'Studio overview'}</WorkspaceMotionTitle><p className="ov-page-context">{overviewContext}</p></div></div>}
      {IS_COMMERCIAL_DEPLOYMENT && <StudioResetNotice />}
      {error && <div className="studio-error" role="alert"><span>{error}</span><HelpWithError /><button className="studio-button small" onClick={() => setRefreshKey(value => value + 1)}><RefreshCw size={14} />Retry</button></div>}
      {!IS_COMMERCIAL_DEPLOYMENT && <div className="ov-view-controls"><div role="group" aria-label="Overview view"><button type="button" aria-pressed={todayMode} onClick={()=>chooseView('today')}>Today</button><button type="button" aria-pressed={!todayMode} onClick={()=>chooseView('insights')}>Insights</button></div><div className="ov-view-tools">{!todayMode && visibleOrder.includes('actionQueue') && <a className="ov-phone-work-link" href="#overview-work">Jump to work<ArrowDown size={14} aria-hidden="true" /></a>}<Link className="studio-button ov-shoot-day-link" to="/admin/shoot-day" aria-label="Open Shoot day" title="Shoot day"><CalendarDays size={15}/><span>Shoot day</span></Link><button type="button" className="studio-button ov-customize-button" aria-label="Customize overview" title="Customize overview" onClick={() => setCustomizing(true)}><GripVertical size={17}/><span>Customize</span></button></div></div>}
      {workdesk ? <CommercialWorkdesk phone={phoneLayout}
        metrics={metrics.filter(metric => preferences.visibleCards.includes(metric.id)).map(metric => ({ ...metric, title: t(metric.title) }))}
        overview={overview} overviewError={error} refreshOverview={refreshOverview} preferences={preferences} timezone={timezone} now={today} date={dateFormat} refreshKey={refreshKey} cardContent={cardContent} remove={remove} nextActions={nextActions} welcome={welcome}/> : <Suspense fallback={<div className="studio-loading" role="status">Loading overview cards…</div>}>
        <OverviewCardGrid items={layoutItems} todayMode={todayMode} reduceMotion={preferences.reduceMotion}
          cardContent={cardContent} welcome={welcome} overview={overview} error={error} remove={remove} />
      </Suspense>}

      {(workdesk ? !deskHasCards : !visibleOrder.length) && <div className="studio-card overview-empty"><Sparkles size={24} /><h2>{preferences.visibleCards.length ? 'Choose your daily workspace.' : 'Make room for what matters.'}</h2><p>{preferences.visibleCards.length ? 'Your saved cards are in Insights. Add a schedule or action queue for Today.' : 'Add the cards you need, or restore the default layout.'}</p><div><button type="button" className="studio-button" onClick={() => setCustomizing(true)}>Choose cards</button>{preferences.visibleCards.length ? <button type="button" className="studio-button primary" onClick={() => chooseView('insights')}>View Insights</button> : <button type="button" className="studio-button primary" onClick={resetCards}>Reset to default</button>}</div></div>}
      {customizing && <OverviewCustomizerDialog onClose={() => setCustomizing(false)} />}

      <div className="studio-data-note">
        <div className="studio-data-status">
          <span><i className={'studio-status-dot' + (error ? ' offline' : '')} aria-hidden="true" />{error ? 'Connection interrupted' : overview ? 'Connected to your studio' : 'Connecting to your studio'}</span>
          {overview && <time dateTime={overview.generatedAt}>Last updated {timeFormat(overview.generatedAt)} · {timezone}</time>}
        </div>
        <StudioButton type="button" variant="icon" icon={RefreshCw} label="Refresh studio overview" onClick={refreshOverview} />
      </div>
    </div>
  );
}
