import { isIOSWorkspace } from '../components/common/workspaceMotion';
import { useLayoutEffect, useRef } from 'react';
import { recordPositions, settleRecordPositions } from './recordTransitions';
import useReducedStudioMotion from '../components/operations/useReducedStudioMotion';
import { WorkspaceActionMenu } from '../components/operations/WorkspaceActionMenu';
import { projectClientName, projectDay, projectDirectoryStatus } from '../components/projects/projectDirectoryData.js';
import './projectDirectoryRecords.css';
import { ArrowUpRight, CalendarDays, Ellipsis, MapPin, Pin, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useStudioPreferences } from '../components/common/StudioPreferences';
import { useStudioIdentity } from '../../utils/studioIdentity';
import { studioDayKey } from '../../utils/studioTime';
import { resolveWorkspaceTimezone } from '../../utils/workspaceLocale';

const month = new Intl.DateTimeFormat('en-IN', { month: 'short', timeZone: 'UTC' });
const monthAndYear = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const fullDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function recordDate(value) {
  const day = projectDay(value);
  return day ? fullDate.format(day) : 'Not scheduled';
}

function DateMark({ project }) {
  const date = projectDay(project.startDate);
  return <span className="record-date-mark" aria-hidden="true">
    {date ? <><strong>{date.getUTCDate()}</strong><small>{month.format(date)}</small></> : <CalendarDays size={22} />}
  </span>;
}

function ProjectPercent({ value }) {
  const label = useRef(null);
  const previous = useRef(0);
  const reduced = useReducedStudioMotion();
  useLayoutEffect(() => {
    const node = label.current;
    const from = previous.current;
    if (reduced || from === value) {
      node.textContent = value + '%';
      previous.current = value;
      return;
    }
    node.textContent = from + '%';
    let frame;
    const start = performance.now() + 200;
    const next = time => {
      const progress = Math.min(1, Math.max(0, (time - start) / 1100));
      const amount = progress === 1 ? value : Math.round(from + (value - from) * (1 - Math.pow(2, -10 * progress)));
      if (previous.current !== amount) node.textContent = amount + '%';
      previous.current = amount;
      if (progress < 1) frame = requestAnimationFrame(next);
    };
    frame = requestAnimationFrame(next);
    return () => cancelAnimationFrame(frame);
  }, [value, reduced]);
  return <strong ref={label} aria-hidden="true">{value}%</strong>;
}

function dateRange(project) {
  const start = projectDay(project.startDate);
  const end = projectDay(project.endDate);
  if (!start) return 'Not scheduled';
  return fullDate.format(start) + (end && end > start ? ' – ' + fullDate.format(end) : '');
}

function ProjectTitle({ project, directoryState, isPinned }) {
  return <Link className="project-record-title" to={'/admin/studio-projects/' + encodeURIComponent(project._id)} state={directoryState}>
    <span>{isPinned && <Pin className="project-pinned-mark" size={13} aria-label="Pinned" />}{project.name || 'Untitled project'}</span>
    <ArrowUpRight size={14} aria-hidden="true" />
  </Link>;
}

function ProjectClient({ project, canReadClients }) {
  if (!canReadClients) return null;
  const name = projectClientName(project);
  if (!name) return <span className="project-client-missing">—<span className="sr-only"> No client details</span></span>;
  const id = project.contactId._id;
  return id
    ? <Link className="project-record-client" to={'/admin/contacts/' + encodeURIComponent(id)}>{name}</Link>
    : <span className="project-record-client">{name}</span>;
}

function Status({ project }) {
  const status = projectDirectoryStatus(project);
  return <span className="project-record-status" data-status={status}>{status}</span>;
}

function TaskProgress({ tasks, project }) {
  if (!tasks?.total) return null;
  const percent = Math.round(100 * tasks.done / tasks.total);
  return <div className="project-record-progress">
    <div><span>{tasks.done} / {tasks.total} tasks</span>
      {isIOSWorkspace() ? <strong aria-hidden="true">{percent}%</strong> : <ProjectPercent value={percent} />}
    </div>
    <progress max={tasks.total} value={tasks.done} aria-label={'Completed tasks for ' + (project.name || 'Untitled project')} />
  </div>;
}

function ProjectActions({ project, onDelete, onPin, isPinned }) {
  const area = useRef(null);
  const title = project.name || 'Untitled project';
  const pinLabel = isPinned ? 'Unpin project' : 'Pin project';
  const changePin = () => {
    onPin(project._id);
    // A pinned card may move. Keep the keyboard on that same project's control.
    requestAnimationFrame(() => area.current?.querySelector('button')?.focus({ preventScroll: true }));
  };
  if (!onDelete && !onPin) return null;
  if (!onDelete) return <div className="project-record-actions" ref={area}>
    <button className="project-pin-only" type="button" aria-label={pinLabel + ': ' + title} aria-pressed={isPinned} onClick={changePin}><Pin size={16} aria-hidden="true" /></button>
  </div>;
  return <div className="project-record-actions" ref={area}>
    <WorkspaceActionMenu className="project-record-menu" label={<Ellipsis size={18} aria-hidden="true" />} hideChevron ariaLabel={'Actions for ' + title}>
      {onPin && <button type="button" onClick={changePin}><Pin size={16} aria-hidden="true" />{pinLabel}</button>}
      <button type="button" className="danger" aria-haspopup="dialog" onClick={() => onDelete(project)}><Trash2 size={16} aria-hidden="true" />Delete project</button>
    </WorkspaceActionMenu>
  </div>;
}

function ProjectLocation({ project }) {
  return <span className="project-record-location"><MapPin size={14} aria-hidden="true" /><span>{project.location || 'Location to be confirmed'}</span></span>;
}

export function ProjectSlate({ projects, progress, pinned = [], togglePin, canReadClients, onDelete, directoryState }) {
  const slate = useRef(null);
  const previous = useRef(null);
  useLayoutEffect(() => {
    if (previous.current) settleRecordPositions(slate.current, previous.current);
    previous.current = null;
  }, [pinned]);
  const pin = id => {
    previous.current = recordPositions(slate.current);
    togglePin(id);
  };
  return <div ref={slate} className="project-directory-records record-slate" role="group" aria-label="Project cards">{projects.map(project => {
    const isPinned = pinned.includes(project._id);
    return <article className="project-directory-card" key={project._id} data-record-key={project._id}>
      <header>
        <span className="project-record-type">{project.type || 'Project'}</span>
        <ProjectActions project={project} isPinned={isPinned} onPin={togglePin && pin} onDelete={onDelete} />
      </header>
      <div className="project-card-identity"><DateMark project={project} /><div>
        <h2><ProjectTitle project={project} directoryState={directoryState} isPinned={isPinned} /></h2>
        <ProjectClient project={project} canReadClients={canReadClients} />
      </div></div>
      <div className="project-card-facts"><span>{dateRange(project)}</span><ProjectLocation project={project} /></div>
      <footer><Status project={project} /><TaskProgress tasks={progress?.get(project._id)} project={project} /></footer>
    </article>;
  })}</div>;
}

export function ProjectList({ projects, progress, pinned = [], togglePin, canReadClients, onDelete, directoryState }) {
  const hasActions = Boolean(onDelete || togglePin);
  return <div className="project-directory-records project-list-surface"><table className="project-directory-table" role="table" aria-label="Projects">
    <colgroup><col className="col-project" />{canReadClients && <col className="col-client" />}<col className="col-schedule" /><col className="col-status" />{hasActions && <col className="col-actions" />}</colgroup>
    <thead role="rowgroup"><tr role="row">
      <th scope="col" role="columnheader">Project</th>{canReadClients && <th scope="col" role="columnheader">Client</th>}<th scope="col" role="columnheader">Schedule & location</th><th scope="col" role="columnheader">Status</th>
      {hasActions && <th scope="col" role="columnheader"><span className="sr-only">Actions</span></th>}
    </tr></thead>
    <tbody role="rowgroup">{projects.map(project => <tr key={project._id} role="row">
      <td role="cell" className="project-table-identity"><ProjectTitle project={project} directoryState={directoryState} isPinned={pinned.includes(project._id)} /><span className="project-record-type">{project.type || 'Project'}</span></td>
      {canReadClients && <td role="cell" className="project-table-client"><span className="project-mobile-label" aria-hidden="true">Client</span><ProjectClient project={project} canReadClients /></td>}
      <td role="cell" className="project-table-schedule"><span className="project-table-date"><CalendarDays size={14} aria-hidden="true" />{dateRange(project)}</span><ProjectLocation project={project} /></td>
      <td role="cell" className="project-table-status"><Status project={project} /><TaskProgress tasks={progress?.get(project._id)} project={project} /></td>
      {hasActions && <td role="cell" className="project-table-actions"><ProjectActions project={project} onDelete={onDelete} onPin={togglePin} isPinned={pinned.includes(project._id)} /></td>}
    </tr>)}</tbody>
  </table></div>;
}

const dayLength = 86400000;
const tickDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const dayIndex = date => date.getTime() / dayLength;

function ScheduleChart({ ordered, progress, pinned, togglePin, onDelete, directoryState }) {
  const { preferences } = useStudioPreferences();
  const { identity } = useStudioIdentity();
  const timezone = identity?.timezone || resolveWorkspaceTimezone(preferences);
  const scheduled = ordered.filter(item => item.date).map(({ project, date }) => {
    const start = dayIndex(date);
    const end = projectDay(project.endDate);
    return { project, start, end: end ? Math.max(start, dayIndex(end)) : start };
  });
  if (!scheduled.length) return null;
  const begin = scheduled[0].start;
  const finish = scheduled.reduce((latest, row) => Math.max(latest, row.end), begin);
  const tickSize = Math.max(1, Math.ceil((finish - begin + 1) / 77) * 7);
  const ticks = Math.max(2, Math.ceil((finish - begin + 1) / tickSize));
  const span = ticks * tickSize;
  const today = Date.parse(studioDayKey(new Date(), timezone) + 'T00:00:00Z') / dayLength;
  return <section className="record-gantt"><h2>Project schedule</h2><p>Shoot dates and production task progress</p>
    <div className="record-gantt-scroll" role="region" tabIndex={0} aria-label="Project schedule chart">
      <div className="record-gantt-grid" style={{ '--ticks': ticks }}>
        <div className="record-gantt-heading"><span>Project</span><div>{Array.from({length: ticks}, (_, i) => <small key={i}>{tickDate.format(new Date((begin + i * tickSize) * dayLength))}</small>)}</div></div>
        {scheduled.map(({project, start, end}, index) => {
          const tasks = progress?.get(project._id);
          const complete = tasks?.total ? Math.round(100 * tasks.done / tasks.total) : 0;
          const dates = recordDate(project.startDate) + (project.endDate && end !== start ? ' – ' + recordDate(project.endDate) : '');
          return <div className="record-gantt-row" key={project._id} style={{ '--record-order': Math.min(index, 10) }}>
            <div className="record-gantt-project"><div><ProjectTitle project={project} directoryState={directoryState} isPinned={pinned.includes(project._id)} /><small>{dates}</small></div>
              <ProjectActions project={project} onPin={togglePin} onDelete={onDelete} isPinned={pinned.includes(project._id)} /></div>
            <div className="record-gantt-track">
              {today >= begin && today < begin + span && <i className="record-gantt-today" style={{ left: (100 * (today - begin) / span) + '%' }} title="Today" />}
              <span className="record-gantt-bar" style={{ left: (100 * (start - begin) / span) + '%', width: (100 * (end - start + 1) / span) + '%', '--done': complete + '%' }}
                title={dates + (tasks ? ' · ' + complete + '% of tasks completed' : '')}>{tasks && <i aria-hidden="true" />}</span>
              {tasks && <span className="record-gantt-percent">{complete}%</span>}
            </div>
          </div>;
        })}
      </div>
    </div></section>;
}

export function ProjectTimeline({ projects, progress, pinned = [], togglePin, canReadClients, onDelete, directoryState }) {
  const ordered = projects.map(project => ({ project, date: projectDay(project.startDate) }))
    .sort((a, b) => (a.date?.getTime() ?? Infinity) - (b.date?.getTime() ?? Infinity));
  const groups = new Map();
  ordered.forEach(({ project, date }) => {
    const label = date ? monthAndYear.format(date) : 'Unscheduled';
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(project);
  });
  return <div className="project-directory-records record-project-timeline" role="group" aria-label="Project timeline">
    <ScheduleChart ordered={ordered} progress={progress} pinned={pinned} togglePin={togglePin} onDelete={onDelete} directoryState={directoryState} />
    {[...groups].map(([label, entries]) => <section key={label} className={label === 'Unscheduled' ? 'record-undated' : 'record-mobile-agenda'}>
      <h2>{label}</h2><ul role="list">{entries.map(project =>
        <li className="project-agenda-row" key={project._id}><DateMark project={project} />
          <div className="project-agenda-identity">
            <ProjectTitle project={project} directoryState={directoryState} isPinned={pinned.includes(project._id)} />
            <ProjectClient project={project} canReadClients={canReadClients} />
          </div>
          <ProjectActions project={project} onPin={togglePin} onDelete={onDelete} isPinned={pinned.includes(project._id)} />
          <div className="project-agenda-facts"><span>{dateRange(project)}</span><ProjectLocation project={project} /></div>
          <div className="project-agenda-status"><Status project={project} /><TaskProgress tasks={progress?.get(project._id)} project={project} /></div>
        </li>
      )}</ul>
    </section>)}
  </div>;
}
