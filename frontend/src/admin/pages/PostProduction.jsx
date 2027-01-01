import { hasFeature } from "../../saas/planAccess.js";
import WorkspaceMotionTitle from '../components/common/WorkspaceMotionTitle';
import { useWorkspaceModuleSearch } from '../components/common/WorkspaceModuleSearch';
import StudioButton from '../components/common/StudioButton';
import { useAuth } from '../../context/AuthContext';
import { hasModuleAccess } from '../../utils/moduleAccess';
import { canDeleteWorkspaceModule, canWriteWorkspaceModule } from '../../utils/workspaceActions';
import { newRecordCreationKey } from "../../utils/recordCreationKey.js";
import { TabReads } from '../utils/useTabReads';
import { memo, useContext, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useState, useRef } from "react";
import axios from "axios";
import { useSearchParams } from "react-router-dom";
import {
  CalendarDays,
  Check,
  CheckCheck,
  CheckCircle2,
  Circle,
  Clock3,
  Film,
  FolderOpen,
  ListChecks,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import toast from "react-hot-toast";
import {
  OperationsError,
  OperationsLoading,
} from "../components/operations/OperationsUI";
import {
  operationAPI,
  operationAuth,
  operationError,
} from "../components/operations/operationsUtils";
import "./studioOperations.css";
import { TaskEditorDialog, TaskDetailsDialog, TaskDeleteDialog } from './TaskDialogs';
import { deliveryHref } from '../../utils/projectWorkspace';
import ApplyProductionTemplate from '../components/settings/ApplyProductionTemplate';
import './financeProductionRefinement.css';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../saas/release';
import './studioCommercialTasks.css';
import './studioRecordDesk.css';
import './taskClientGroups.css';
import TaskRecordList, { TaskClientHeading } from './TaskRecords';
import TaskRegisterToolbar from './TaskRegisterToolbar';
import { recordPositions, settleRecordPositions } from './recordTransitions';
import TaskDeadlines, { TaskWorkload } from '../components/operations/TaskDeadlines';
import { useStudioPreferences } from '../components/common/StudioPreferences';
import { useStudioIdentity } from '../../utils/studioIdentity';
import { formatWorkspaceDate, resolveWorkspaceTimezone } from '../../utils/workspaceLocale';
import { studioDayKey } from '../../utils/studioTime';
import { buildTaskRegister } from '../utils/taskRegister';
import { isIOSWorkspace } from '../components/common/workspaceMotion';
import { watchTaskPress } from '../utils/taskPress';
import useTaskCollection from '../utils/useTaskCollection';
import { applyProductionTaskUpdate } from '../utils/productionTaskUpdate';
import { getLeadId, taskProjectLabel } from '../utils/taskClientGroups';
export default function PostProduction() {
  const { user } = useAuth();
  if (!hasModuleAccess(user, 'production')) return null;
  const canWrite = canWriteWorkspaceModule(user, 'production');
  const canDelete = canDeleteWorkspaceModule(user, 'production');
  const canCrew = hasModuleAccess(user, 'crew') && hasFeature(user?.workspace, 'crew');
  const canEnquiries = hasModuleAccess(user, 'enquiries');
  const scope = JSON.stringify([
    user._id || user.id, typeof user.workspace === 'string' ? user.workspace : user.workspace?.id || user.workspace?._id,
    user.workspaceRole || user.workspace?.role, user.isPreview, canWrite, canDelete, canCrew, canEnquiries,
    user.owner || user.studioOwner || !user.moduleAccess ? 'all' : [...user.moduleAccess].sort(),
  ]);
  return <TaskWorkspace key={scope} user={user} canWrite={canWrite} canDelete={canDelete} canCrew={canCrew} canEnquiries={canEnquiries}/>;
}

// Preserve the board while unrelated workspace state changes.
const TaskRecords = memo(TaskRecordList);

function TaskWorkspace({ user, canWrite, canDelete, canCrew, canEnquiries }) {
  const [search, setSearch] = useSearchParams();
  const canContacts = hasModuleAccess(user, 'contacts');
  const tabReads = useContext(TabReads);
  // A linked task or new-task form should always resolve against current records.
  // Keep the read policy stable when the editor consumes its URL parameters.
  const [directEntry] = useState(() => search.has('task') || search.has('new'));
  const pendingPress = useRef(null);
  useLayoutEffect(() => {
    if (isIOSWorkspace()) return watchTaskPress(document, pendingPress);
  }, []);
  const taskPath = IS_COMMERCIAL_DEPLOYMENT && canContacts ? '/api/tasks?clientNames=1' : '/api/tasks';
  const { records: tasks, loading, error: loadError, refresh: retryTasks, applyChange: setTasks } =
    useTaskCollection(taskPath, "We couldn't load your production tasks.", tabReads, directEntry, canWrite || canDelete, pendingPress);
  const verifyingTasks = Boolean(tabReads && loading && tasks.length);
  const { records: leads, loading: projectsLoading, error: projectError, refresh: retryProjects } =
    useTaskCollection(canEnquiries ? '/api/leads' : null, 'Project choices could not be loaded.', tabReads, directEntry, false, pendingPress);
  const { records: crew, loading: crewLoading, error: crewError, refresh: retryCrew } =
    useTaskCollection(canCrew ? '/api/photographers' : null, 'Crew choices could not be loaded.', tabReads, directEntry, false, pendingPress);
  const query = search.get('search') || '';
  const statusParam = search.get('status');
  const filter = ['pending', 'completed', 'overdue'].includes(statusParam) ? statusParam : 'all';
  const projectFilter = search.get('project') || 'all';
  const sort = search.get('sort') === 'newest' ? 'newest' : 'due';
  const viewKey = 'studioxos-task-view:' + (user?._id || user?.id || 'current');
  const [preferredView, setPreferredView] = useState(() => {
    try { return localStorage.getItem(viewKey) === 'list' ? 'list' : 'board'; } catch { return 'board'; }
  });
  const requestedView = search.get('view');
  const taskView = IS_COMMERCIAL_DEPLOYMENT ? (['board', 'list'].includes(requestedView) ? requestedView : preferredView) : 'list';
  const changeFilters = changes => setSearch(current => {
    const next = new URLSearchParams(current);
    const defaults = { status: 'all', project: 'all', sort: 'due', search: '' };
    for (const [key, value] of Object.entries(changes)) {
      if (value === defaults[key]) next.delete(key);
      else next.set(key, value);
    }
    return next;
  }, { replace: true });
  const clearFilters = () => changeFilters({ status: 'all', project: 'all', search: '' });
  const useTopbarSearch = useWorkspaceModuleSearch({ label: 'Search tasks, clients or projects', query, onChange: value => changeFilters({ search: value }) });
  const chooseTaskView = value => {
    setPreferredView(value);
    changeFilters({ view: value });
    try { localStorage.setItem(viewKey, value); } catch { /* The URL keeps the selected view. */ }
  };
  const editor = useRef(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [busyId, setBusyId] = useState("");
  const workspace = useRef(null);
  const submittingTask = useRef(false);
  const changingTask = useRef(false);
  const previousTaskLayout = useRef(null);
  const listId = useId();
  useLayoutEffect(() => {
    const previous = previousTaskLayout.current;
    if (busyId || !previous || !workspace.current) return;
    previousTaskLayout.current = null;
    if (previous.container?.isConnected) settleRecordPositions(previous.container, previous.positions);
    if (!previous.focus || !document.hasFocus() || document.activeElement !== document.body) return;
    const entry = workspace.current.querySelector('[data-record-key="' + CSS.escape(previous.id) + '"]');
    const control = entry?.querySelector('[data-task-action="' + previous.focus + '"]')
      || workspace.current.querySelector('.sx-task-view-switch [aria-pressed=true]');
    control?.focus({ preventScroll: true });
  }, [tasks, busyId]);
  const [deleting, setDeleting] = useState(null);
  const { preferences } = useStudioPreferences();
  const { identity } = useStudioIdentity();
  const timezone = resolveWorkspaceTimezone(preferences, identity?.timezone);
  const [now, setNow] = useState(() => new Date());
  const today = studioDayKey(now, timezone);

  const fetchWorkspace = useCallback(() => Promise.all([retryTasks(), retryProjects(), retryCrew()]), [retryTasks, retryProjects, retryCrew]);
  useEffect(() => {
    const timer = setInterval(
      () => setNow(new Date()),
      60000,
    );
    return () => clearInterval(timer);
  }, []);
  const retryWorkspace = fetchWorkspace;

  const { leadMap, getProject, filterProjects, dueFor, pending, completed, overdue, dueSoon,
    nextTasks, completionRate, filteredTasks, taskGroups, nextTask } = useMemo(() => buildTaskRegister(tasks, {
    leads, canContacts, canEnquiries, filter, projectFilter, query, sort, today, timezone, preferences,
    scopeDeadlines: IS_COMMERCIAL_DEPLOYMENT,
  }), [tasks, leads, canContacts, canEnquiries, filter, projectFilter, query, sort, today, timezone, preferences]);
  const openEditor = useCallback((task, lead, notice) => editor.current?.open(task, lead, notice), []);
  const openedTask=useRef('');
  useEffect(()=>{
    const id=search.get('task');
    if(!id){openedTask.current='';return;}
    if(loading||openedTask.current===id)return;
    const task=tasks.find(row=>row._id===id);if(!task)return;let active=true;
    Promise.resolve().then(()=>{
      if(!active)return;
      openedTask.current=id;
      openEditor(task);
      if (IS_COMMERCIAL_DEPLOYMENT) setSearch(current => {
        const next = new URLSearchParams(current);
        next.delete('task');
        next.delete('new');
        return next;
      }, { replace: true });
    });
    return()=>{active=false;};
    // Open only the explicitly requested loaded task.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[search,tasks,loading]);
  useEffect(() => {
    // A blank draft needs no task rows. Project and crew fields already handle
    // pending reads. An existing task still goes through the fresh read above.
    if (!IS_COMMERCIAL_DEPLOYMENT || !canWrite || search.get('new') !== '1' || search.get('task')) return;
    const studioProject = search.get('studioProject');
    const lead = studioProject ? leads.find(item => (item.studioProjectId?._id || item.studioProjectId) === studioProject) : null;
    if (studioProject && !lead && (projectsLoading || projectError)) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const notice = studioProject && !lead
        ? 'This project has no accessible linked enquiry. The new task will use the project selected below.' : '';
      openEditor(null, studioProject ? lead?._id || '' : undefined, notice);
      setSearch(current => {
        const next = new URLSearchParams(current);
        next.delete('new');
        next.delete('studioProject');
        return next;
      }, { replace: true });
    });
    return () => { active = false; };
  }, [canWrite, projectsLoading, projectError, search, leads, setSearch, openEditor]);
  const updateTaskStage = useCallback(async (task, changes, feedback) => {
    if (!canWrite || changingTask.current || submittingTask.current) return;
    changingTask.current = true;
    if (IS_COMMERCIAL_DEPLOYMENT) {
      const card = workspace.current?.querySelector('[data-record-key="' + CSS.escape(task._id) + '"]');
      const container = card?.closest('.sx-task-board,.ops-table-scroll');
      const active = document.activeElement;
      const focus = active?.closest('[data-record-key]')?.dataset.recordKey === task._id ? active.dataset.taskAction : null;
      previousTaskLayout.current = { container, positions: recordPositions(container), focus, id: task._id };
    }
    setBusyId(task._id);
    try {
      const response = await axios.patch(
        `${operationAPI}/api/tasks/${task._id}`,
        changes,
        operationAuth(),
      );
      if (response.data?._id !== task._id) throw new Error("The updated task was not returned.");
      setTasks(current => applyProductionTaskUpdate(current, response.data));
      toast.success(feedback);
    } catch (error) {
      toast.error(operationError(error, "We couldn't update the task."));
    } finally {
      changingTask.current = false;
      setBusyId("");
    }
  }, [canWrite, setTasks]);
  const toggleTask = useCallback(task => updateTaskStage(task,
    { status: task.status === 'completed' ? 'pending' : 'completed' },
    task.status === 'completed' ? 'Task reopened.' : 'Task completed.'), [updateTaskStage]);
  const moveTask = useCallback((task, lane) => updateTaskStage(task,
    lane.id === 'complete' ? { status: 'completed' } : { productionStage: lane.stages[0] },
    'Task moved to ' + lane.title.toLowerCase() + '.'), [updateTaskStage]);
  const requestDelete = useCallback(task => {
    if (!canDelete || changingTask.current || submittingTask.current) return;
    setDeleting(task);
    setFormError('');
  }, [canDelete]);
  const deleteTask = async () => {
    if (!deleting || !canDelete || changingTask.current || submittingTask.current) return;
    changingTask.current = true;
    setSaving(true);
    setFormError("");
    try {
      await axios.delete(
        `${operationAPI}/api/tasks/${deleting._id}`,
        operationAuth(),
      );
      setTasks((current) =>
        current.filter((task) => task._id !== deleting._id),
      );
      setDeleting(null);
      toast.success("Task deleted.");
    } catch (error) {
      setFormError(operationError(error, "We couldn't delete this task."));
    } finally {
      changingTask.current = false;
      setSaving(false);
    }
  };

  const memberId = user._id || user.id;
  const studioId = typeof user.workspace === 'string' ? user.workspace : user.workspace?.id || user.workspace?._id || 'personal';
  const workload = !loading && !loadError && filteredTasks.length > 0 && (
    <TaskWorkload tasks={filteredTasks} today={today} timezone={timezone} preferences={preferences}
      filtered={filter !== 'all' || projectFilter !== 'all' || Boolean(query.trim())}
      storageKey={memberId && 'teamalpha-studio-preferences:' + memberId + ':capacity:' + studioId} />
  );
  const taskStages = [
    { id: "all", label: "All tasks", count: tasks.length },
    { id: "pending", label: "Pending", count: pending.length },
    { id: "completed", label: "Completed", count: completed.length },
    { id: "overdue", label: "Overdue", count: overdue.length },
  ];
  return (
    <div ref={workspace} className={"studio-ops production-workspace-refined" + (IS_COMMERCIAL_DEPLOYMENT ? " sx-task-page" : "")} data-task-view={IS_COMMERCIAL_DEPLOYMENT ? taskView : undefined}>
      <header className="studio-page-heading task-register-heading workspace-register-heading">
        <div>
          <WorkspaceMotionTitle>{IS_COMMERCIAL_DEPLOYMENT ? 'Tasks' : 'Post-production'}</WorkspaceMotionTitle>
          <p className="task-register-count">
            {(!loading || verifyingTasks) && !loadError && `${pending.length} open ${pending.length === 1 ? 'task' : 'tasks'} · ${overdue.length ? overdue.length + ' overdue' : dueSoon.length + ' due in the next 7 days'}`}
            {verifyingTasks && <span role="status"> · Updating…</span>}
          </p>
        </div>
        {canWrite && <div className="task-register-header-actions workspace-register-actions">
          {(canEnquiries || !IS_COMMERCIAL_DEPLOYMENT) && <ApplyProductionTemplate onApplied={fetchWorkspace} initialProject={['all', 'unassigned'].includes(projectFilter) ? '' : projectFilter} />}
          <StudioButton type="button" variant="primary" icon={Plus} onClick={() => openEditor()}>Add task</StudioButton>
        </div>}
      </header>
      {!canWrite && search.get('new') === '1' && <p className="workspace-info" role="status">Your workspace access allows you to view tasks. Ask a studio administrator to create this task.</p>}
      {canWrite && projectError && search.get('new') === '1' && search.has('studioProject') && !search.has('task') && (
        <OperationsError onRetry={retryProjects}>The project for this task could not be loaded.</OperationsError>
      )}
      {IS_COMMERCIAL_DEPLOYMENT ? null : <div className="studio-metric-grid ops-metrics">
        {[
          {
            label: "Pending tasks",
            value: pending.length,
            icon: Film,
            detail: "In your production queue",
            tone: "plum",
          },
          {
            label: "Due in 7 days",
            value: dueSoon.length,
            icon: CalendarDays,
            detail: "Your upcoming priorities",
            tone: "gold",
          },
          {
            label: "Overdue",
            value: overdue.length,
            icon: Clock3,
            detail: "Need a little attention",
            tone: "rose",
          },
          {
            label: "Completed",
            value: completed.length,
            icon: CheckCheck,
            detail: "Tasks brought to the finish",
            tone: "sage",
          },
        ].map((metric) => (
          <div className="studio-metric" key={metric.label}>
            <div className="ops-metric-top">
              <span>{metric.label}</span>
              <span className={`ops-metric-icon ${metric.tone}`}>
                <metric.icon size={18} />
              </span>
            </div>
            <strong>{loading || loadError ? "—" : metric.value}</strong>
            <small>{metric.detail}</small>
          </div>
        ))}
      </div>}
      {loadError && (
        <OperationsError onRetry={retryWorkspace}>{loadError}</OperationsError>
      )}
      {IS_COMMERCIAL_DEPLOYMENT && !loading && !loadError && search.has('task') && !tasks.some(task => task._id === search.get('task')) && (
        <OperationsError onRetry={retryWorkspace}>This task is no longer available in this workspace.</OperationsError>
      )}
      <div className="ops-workspace-grid">
        <section className="studio-card ops-task-workspace">
          <TaskRegisterToolbar view={taskView} onView={chooseTaskView} query={query} topbarSearch={useTopbarSearch}
            stages={taskStages} projects={filterProjects} status={filter} project={projectFilter} sort={sort}
            onChange={changeFilters} onClear={clearFilters} count={filteredTasks.length} total={tasks.length} ready={!loading && !loadError} />
          {loading && !tasks.length ? (
            <OperationsLoading label="Loading production tasks…" />
          ) : loadError && !tasks.length ? null : filteredTasks.length ? (
            IS_COMMERCIAL_DEPLOYMENT ? <TaskRecords view={taskView} groups={taskGroups} getProject={getProject} crew={crew} canCrew={canCrew} dueFor={dueFor}
              busyId={verifyingTasks ? 'refreshing' : busyId} openEditor={openEditor} toggleTask={toggleTask} canWrite={canWrite} canDelete={canDelete}
              moveTask={moveTask} requestDelete={requestDelete} /> : <div className="ops-table-scroll">
              <table role="table" aria-label="Production tasks" className="studio-table ops-task-table studio-phone-record-table">
                <thead role="rowgroup">
                  <tr role="row">
                    <th role="columnheader" scope="col">Task & project</th>
                    <th role="columnheader" scope="col">Due date</th>
                    <th role="columnheader" scope="col">Status</th>
                    <th role="columnheader" scope="col"><span className="ops-sr-only">Actions</span></th>
                  </tr>
                </thead>
                {taskGroups.map(group => {
                  const headingId = listId + '-' + group.key;
                  return <tbody key={group.key} role="rowgroup" aria-labelledby={headingId}>
                    <tr className="sx-task-client-row" role="row">
                      <th scope="rowgroup" colSpan={4}>
                        <TaskClientHeading group={group} id={headingId} />
                      </th>
                    </tr>
                    {group.tasks.map((task) => {
                      const project = getProject(task);
                      const { label: dueLabel, overdue: late } = dueFor(task);
                      const done = task.status === "completed";
                      return (
                        <tr role="row"
                          key={task._id} data-record-key={task._id}
                          aria-busy={busyId === task._id}
                          className={done ? "ops-task-done" : ""}
                        >
                          <td role="cell" data-label="Task & project">
                              <div className="ops-task-title">
                                <button
                                  data-task-action="complete" className={`ops-complete-button ${done ? "is-complete" : ""}`}
                                  disabled={!!busyId || !canWrite}
                                  onClick={() => toggleTask(task)}
                                  aria-label={`${done ? "Reopen" : "Complete"} task: ${task.title}`}
                                >
                                  {done ? (
                                    <CheckCircle2 size={20} />
                                  ) : (
                                    <Circle size={20} />
                                  )}
                                </button>
                                <div>
                                  <button
                                    data-task-action="open" className="ops-title-button"
                                    disabled={!!busyId}
                                    onClick={() => openEditor(task)}
                                  >
                                    {task.title}
                                  </button>
                                  <span className="ops-task-project">
                                    <FolderOpen size={12} />
                                    {taskProjectLabel(task, project)}
                                    {project?.eventType && (
                                      <i> / {project.eventType}</i>
                                    )}
                                  </span>
                                  {task.clientVisible && (
                                    <span className="ops-published-update">
                                      {task.deliveryType} · {task.productionStage} ·
                                      Client-visible
                                    </span>
                                  )}
                                  {canCrew && task.assignee && (
                                    <span className="ops-published-update">
                                      {task.assignee.name ||
                                        crew.find(
                                          (person) => person._id === task.assignee,
                                        )?.name ||
                                        "Assigned crew"}
                                    </span>
                                  )}
                                </div>
                              </div>
                          </td>
                          <td role="cell" data-label="Due date">
                            <span
                              className={`ops-due ${late ? "is-overdue" : ""}`}
                            >
                              {task.dueDate ? (
                                <>
                                  <CalendarDays size={13} aria-hidden="true" />
                                  <span>{dueLabel}</span>
                                </>
                              ) : (
                                "No due date"
                              )}
                            </span>
                            {late && (
                              <small className="ops-overdue-caption">
                                Overdue
                              </small>
                            )}
                          </td>
                          <td role="cell" data-label="Status">
                              <span className={`studio-badge ops-status ${done ? "completed" : "pending"}`}>
                                <span />
                                {done ? "Completed" : "Pending"}
                              </span>
                          </td>
                          <td role="cell" data-label="Actions">
                              <div className="ops-row-actions">
                                {canWrite && <button
                                  className="ops-icon-button"
                                  disabled={!!busyId}
                                  aria-label={`Edit task: ${task.title}`}
                                  onClick={() => openEditor(task)}
                                >
                                  <Pencil size={15} />
                                </button>}
                                {canDelete && <button
                                  className="ops-icon-button"
                                  disabled={!!busyId}
                                  aria-label={`Delete task: ${task.title}`}
                                  onClick={() => requestDelete(task)}
                                >
                                  <Trash2 size={15} />
                                </button>}
                              </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>;
                })}
              </table>
            </div>
          ) : (
            <div className="studio-empty ops-empty">
              <ListChecks size={32} />
              <h3>{tasks.length ? 'No matching tasks' : 'No production tasks yet'}</h3>
              <p>{tasks.length ? 'Try another search, project, or status.' : canWrite ? 'Add a task to plan the next shoot, edit, or delivery.' : 'Tasks shared with you will appear here.'}</p>
              {!tasks.length && canWrite && <StudioButton type="button" onClick={() => openEditor()} icon={Plus}>Add your first task</StudioButton>}
            </div>
          )}
        </section>
        {IS_COMMERCIAL_DEPLOYMENT ? (
          !loading && !loadError && filteredTasks.length > 0 && (
            <TaskDeadlines
              datedTasks={nextTasks}
              nextTask={nextTask}
              completedCount={completed.length}
              totalCount={tasks.length}
              canWrite={canWrite}
              busy={Boolean(busyId)}
              getProject={getProject}
              dueFor={dueFor}
              onOpen={openEditor}
            >{workload}</TaskDeadlines>
          )
        ) : (
        <aside className="ops-rail">
          <section className="studio-card ops-focus-card">

            <h2>Delivery focus</h2>
            <p className="studio-muted">The closest deadlines in your queue.</p>
            {workload}
            <div className="ops-next-tasks">
              {loading ? (
                <OperationsLoading label="Loading deadlines…" />
              ) : loadError && !tasks.length ? (
                <div className="ops-rail-empty">
                  <CalendarDays size={25} />
                  <p>Deadlines unavailable.</p>
                  <small>Reconnect your tasks to see their due dates.</small>
                </div>
              ) : nextTasks.length ? (
                nextTasks.map((task) => (
                  <button
                    className="ops-next-task"
                    key={task._id}
                    onClick={() => openEditor(task)}
                  >
                    <span
                      className={`ops-date-block ${dueFor(task).overdue ? "is-overdue" : ""}`}
                    >
                      <small>
                        {formatWorkspaceDate(dueFor(task).day, preferences, timezone, { month: "short" })}
                      </small>
                      <strong>
                        {formatWorkspaceDate(dueFor(task).day, preferences, timezone, { day: "2-digit" })}
                      </strong>
                    </span>
                    <span>
                      <strong>{task.title}</strong>
                      <small>{taskProjectLabel(task, getProject(task))}</small>
                      {dueFor(task).overdue && <em>Overdue</em>}
                    </span>
                  </button>
                ))
              ) : (
                <div className="ops-rail-empty">
                  <CalendarDays size={25} />
                  <p>{IS_COMMERCIAL_DEPLOYMENT && tasks.length > 0 && !pending.length ? 'All production tasks are complete.' : 'No upcoming deadlines.'}</p>
                  {(pending.length > 0 || !IS_COMMERCIAL_DEPLOYMENT) && <small>Add a due date to bring a task into focus.</small>}
                </div>
              )}
            </div>
          </section>
          <section className="ops-progress-card">
            <span className="ops-progress-icon">
              <Check size={19} />
            </span>

            <h3>
              {loading || loadError
                ? "Progress unavailable"
                : `${completionRate}% complete`}
            </h3>
            <p>
              {loadError
                ? "Reconnect your task workspace to see progress."
                : `${completed.length} of ${tasks.length} tasks delivered.`}
            </p>
            <div
              className="ops-progress-track"
              role="progressbar"
              aria-label="Task completion"
              aria-valuenow={completionRate}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <span style={{ width: `${completionRate}%` }} />
            </div>
            <small>Good stories deserve a thoughtful finish.</small>
          </section>
        </aside>
        )}
      </div>
      <TaskEditorHost ref={editor} canWrite={canWrite} canCrew={canCrew} crewLocked={!canCrew && hasModuleAccess(user, 'crew')}
        dueFor={dueFor} projectFilter={projectFilter} getProject={getProject} leadMap={leadMap} leads={leads} crew={crew}
        setTasks={setTasks} submittingTaskRef={submittingTask} changingTaskRef={changingTask}
        projectError={projectError} crewError={crewError} projectsLoading={projectsLoading} crewLoading={crewLoading}
        retryProjects={retryProjects} retryCrew={retryCrew} />
      {canDelete && deleting && <TaskDeleteDialog task={deleting} onClose={() => setDeleting(null)} onDelete={deleteTask} saving={saving} error={formError} />}
    </div>
  );
}

// Scope editor updates to the portal. Opening, closing or typing no longer
// rebuilds the register filters, deadline links and workload calendar.
function TaskEditorHost({ ref, canWrite, canCrew, crewLocked, dueFor, projectFilter, getProject, leadMap,
  leads, crew, setTasks, submittingTaskRef, changingTaskRef, ...choices }) {
  const [editing, setEditing] = useState(undefined);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [linkNotice, setLinkNotice] = useState("");
  const open = useCallback((task = null, newLeadId, notice = '') => {
    setEditing(task);
    if (!canWrite) return;
    setLinkNotice(notice);
    setForm({
      ...(task ? {} : { creationKey: newRecordCreationKey() }),
      title: task?.title || "",
      dueDate: dueFor(task).day,
      lead: task ? getLeadId(task) || '' : (newLeadId ?? (!["all", "unassigned"].includes(projectFilter) ? projectFilter : "")),
      clientVisible: task?.clientVisible || false,
      clientTitle: task?.clientTitle || "",
      deliveryType: task?.deliveryType || "Photos",
      productionStage: task?.productionStage || "Not started",
      clientUpdate: task?.clientUpdate || "",
      deliveryUrl: task?.deliveryUrl || "",
      previewLinks: task?.photoProofs?.join('\n') || '',
      assignee: task?.assignee?._id || task?.assignee || "",
    });
    setFormError("");
  }, [canWrite, dueFor, projectFilter]);
  useImperativeHandle(ref, () => ({ open }), [open]);

  if (editing === undefined) return null;
  const close = () => setEditing(undefined);
  const projectLabel = editing ? taskProjectLabel(editing, getProject(editing)) : '';
  if (!canWrite) return editing && <TaskDetailsDialog task={editing} projectLabel={projectLabel}
    dueLabel={dueFor(editing).label}
    crewName={canCrew ? editing.assignee?.name || crew.find(person => person._id === editing.assignee)?.name || 'Unassigned' : ''}
    onClose={close} />;

  const saveTask = async (event) => {
    event.preventDefault();
    if (submittingTaskRef.current || changingTaskRef.current || saving || !canWrite) return;
    if (!form.title.trim()) {
      setFormError("Give this task a title.");
      return;
    }
    submittingTaskRef.current = true;
    setSaving(true);
    setFormError("");
    try {
      const body = {
        ...form,
        title: form.title.trim(),
        dueDate: form.dueDate || null,
      };
      delete body.previewLinks;
      if (form.deliveryType === 'Photos' && (form.previewLinks || editing?.photoProofs?.length)) {
        body.photoProofs = form.previewLinks.split(/\r?\n/).map(url => url.trim()).filter(Boolean);
      }
      if (editing && form.productionStage === (editing.productionStage || 'Not started')) delete body.productionStage;
      if (!canCrew || editing?.chatAssignment || (editing && (editing.assignee?._id || editing.assignee || '') === form.assignee)) delete body.assignee;
      if (!form.clientVisible && form.deliveryUrl && !deliveryHref(form.deliveryUrl)) delete body.deliveryUrl;
      let response;
      if (editing) {
        response = await axios.patch(
          `${operationAPI}/api/tasks/${editing._id}`,
          body,
          operationAuth(),
        );
        if (!response.data?._id) throw new Error("The saved task was not returned.");
        setTasks(current => applyProductionTaskUpdate(current, response.data));
      } else {
        response = await axios.post(
          form.lead && !IS_COMMERCIAL_DEPLOYMENT
            ? `${operationAPI}/api/leads/${form.lead}/tasks`
            : `${operationAPI}/api/tasks`,
          { ...body, status: "pending" },
          operationAuth(),
        );
        if (!response.data?._id) throw new Error("The saved task was not returned.");
        setTasks((current) => [
          {
            ...response.data,
            lead: form.lead ? leadMap.get(form.lead) || form.lead : null,
          },
          ...current.filter(item => item._id !== response.data._id),
        ]);
      }
      close();
      toast.success(editing ? "Task updated." : "Task added.");
    } catch (error) {
      setFormError(
        operationError(error, "We couldn't save this task. Please try again."),
      );
    } finally {
      submittingTaskRef.current = false;
      setSaving(false);
    }
  };

  return <TaskEditorDialog key={editing?._id || 'new-task'} task={editing} form={form} setForm={setForm}
    onClose={close} onSave={saveTask} saving={saving} error={formError} linkNotice={linkNotice}
    leads={leads} projectLabel={projectLabel} crew={crew} canCrew={canCrew} crewLocked={crewLocked} {...choices} />;
}
