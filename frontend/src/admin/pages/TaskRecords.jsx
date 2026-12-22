import { useId, useRef, useState } from 'react';
import { CalendarDays, Check, ChevronDown, Eye, Pencil, RotateCcw, Trash2, UserRound } from 'lucide-react';
import { WorkspaceActionMenu } from '../components/operations/WorkspaceActionMenu';
import { taskProjectLabel } from '../utils/taskClientGroups';
import './taskDirectoryRecords.css';

const boardLanes = [
  { id: 'planned', title: 'To do', stages: ['Not started'] },
  { id: 'working', title: 'In progress', stages: ['In progress', 'Editing'] },
  { id: 'review', title: 'Review', stages: ['In review', 'Awaiting your selection'] },
  { id: 'delivery', title: 'Delivery', stages: ['Ready', 'Uploaded to Drive', 'Delivered'] },
  { id: 'complete', title: 'Completed', stages: [] },
];
const taskLane = task => task.status === 'completed' ? 'complete' : boardLanes.find(lane => lane.stages.includes(task.productionStage))?.id || 'planned';
const stageName = task => task.status === 'completed' ? 'Completed' : task.productionStage || 'Not started';

function TaskTitle({ task, busyId, openEditor }) {
  return <button type="button" className="task-record-title" data-task-action="open" disabled={Boolean(busyId)} aria-haspopup="dialog"
    onClick={() => openEditor(task)}>{task.title || 'Untitled task'}</button>;
}

function TaskContext({ task, getProject, groupName }) {
  const project = getProject(task);
  const label = taskProjectLabel(task, project);
  const context = [label !== groupName && label, project?.eventType !== label && project?.eventType, task.deliveryType || 'Other'].filter(Boolean);
  return <div className="task-record-descriptors"><span>{context.join(' · ')}</span>
    {task.clientVisible && <span className="task-visibility"><Eye size={14} aria-hidden="true" />Client-visible</span>}
  </div>;
}

function Assignee({ task, crew }) {
  const name = task.chatAssignment
    ? '@' + task.chatAssignment.name
    : task.assignee?.name || crew.find(person => person._id === task.assignee)?.name;
  return <span className="task-assignee"><UserRound size={14} aria-hidden="true" /><span>{name || (task.assignee ? 'Assigned crew' : 'Unassigned')}</span></span>;
}

function Due({ task, dueFor }) {
  const { label, overdue } = dueFor(task);
  return <span className="task-record-due" data-overdue={overdue || undefined}><CalendarDays size={14} aria-hidden="true" /><span>{overdue && 'Overdue · '}{label}</span></span>;
}

function Stage({ task }) {
  return <span className="task-stage-label" data-stage={taskLane(task)}>{stageName(task)}</span>;
}

function TaskActions({ task, busyId, canWrite, canDelete, toggleTask, openEditor, requestDelete }) {
  const area = useRef(null);
  if (!canWrite) return null;
  const done = task.status === 'completed';
  const toggle = () => {
    // Stage changes can move a card to a different lane; leave a stable focus target.
    const title = area.current?.closest('[data-record-key]')?.querySelector('[data-task-action="open"]');
    title?.focus({ preventScroll: true });
    toggleTask(task);
  };
  return <div className="task-record-actions" ref={area}>
    <WorkspaceActionMenu label="Actions" ariaLabel={'Actions for ' + task.title} className="task-record-menu" disabled={Boolean(busyId)}>
      <button type="button" onClick={toggle}>{done ? <RotateCcw size={15} /> : <Check size={15} />}{done ? 'Reopen task' : 'Complete task'}</button>
      <button type="button" aria-haspopup="dialog" onClick={() => openEditor(task)}><Pencil size={15} />Edit task</button>
      {canDelete && <button type="button" aria-haspopup="dialog" className="danger" onClick={() => requestDelete(task)}><Trash2 size={15} />Delete task</button>}
    </WorkspaceActionMenu>
  </div>;
}

export function TaskClientHeading({ group, id, children }) {
  const count = group.tasks.length;
  return <div className="sx-task-client-heading">
    <h2 id={id}>{group.name}</h2><span>{count} {count === 1 ? 'task' : 'tasks'}</span>{children}
  </div>;
}

function TaskCard({ task, clientName, lane, dragged, setDragged, finishDrag, ...options }) {
  const { busyId, canWrite, canCrew, getProject, crew, dueFor } = options;
  const stage = stageName(task);
  return <article className="task-record-card" data-record-key={task._id} aria-busy={busyId === task._id}
    draggable={canWrite && !busyId} data-dragging={dragged?._id === task._id || undefined}
    onDragStart={event => {
      if (!canWrite || busyId) return;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', task._id);
      setDragged(task);
    }} onDragEnd={finishDrag}>
    <header><TaskTitle task={task} {...options} /><TaskContext task={task} groupName={clientName} getProject={getProject} /></header>
    <div className="task-record-descriptors">
      {stage !== lane.title && <Stage task={task} />}
      {(canCrew || task.chatAssignment) && <Assignee task={task} crew={crew} />}
    </div>
    <footer><Due task={task} dueFor={dueFor} /><TaskActions task={task} {...options} /></footer>
  </article>;
}

function StageBoard({ group, groupHeadingId, showEmptyStages, ...options }) {
  const boardId = useId();
  const [dragged, setDragged] = useState(null);
  const [target, setTarget] = useState(null);
  const lanes = boardLanes.map(lane => ({ ...lane, items: group.tasks.filter(task => taskLane(task) === lane.id) }));
  const visible = showEmptyStages || dragged ? lanes : lanes.filter(lane => lane.items.length);
  const finishDrag = () => { setDragged(null); setTarget(null); };
  const mayDrop = lane => options.canWrite && !options.busyId && dragged && taskLane(dragged) !== lane.id;
  return <div className="sx-task-board" role="region" tabIndex={0} aria-label={'Production stages for ' + group.name}
    style={{ '--sx-task-lane-count': visible.length }} data-show-empty={showEmptyStages || undefined} data-dragging={Boolean(dragged) || undefined}>
    {visible.map(lane => <section className="task-record-lane" key={lane.id} data-lane={lane.id} aria-labelledby={groupHeadingId + ' ' + boardId + lane.id}
      data-drop-target={target === lane.id || undefined}
      onDragOver={event => {
        if (!mayDrop(lane)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        setTarget(lane.id);
      }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setTarget(null); }}
      onDrop={event => { if (mayDrop(lane)) { event.preventDefault(); options.moveTask(dragged, lane); } finishDrag(); }}>
      <header><h3 id={boardId + lane.id}>{lane.title}</h3><span>{lane.items.length}</span></header>
      {lane.items.map(task => <TaskCard key={task._id} task={task} clientName={group.name} lane={lane} dragged={dragged} setDragged={setDragged} finishDrag={finishDrag} {...options} />)}
      {!lane.items.length && <p className="task-record-lane-empty">No tasks in this stage.</p>}
    </section>)}
  </div>;
}

export function ClientTaskBoards({ groups, ...options }) {
  const groupId = useId();
  const [showEmpty, setShowEmpty] = useState(false);
  const hasEmpty = groups.some(group => new Set(group.tasks.map(taskLane)).size < boardLanes.length);
  return <div className="task-directory-records sx-task-client-boards" id={groupId}>{groups.map((group, index) =>
    <section className="task-board-group" key={group.key} aria-labelledby={groupId + group.key}>
      <TaskClientHeading group={group} id={groupId + group.key}>
        {index === 0 && hasEmpty && <button type="button" className="task-empty-stage-toggle" aria-controls={groupId} aria-expanded={showEmpty}
          onClick={() => setShowEmpty(value => !value)}>{showEmpty ? 'Hide empty stages' : 'Show empty stages'}<ChevronDown size={14} aria-hidden="true" /></button>}
      </TaskClientHeading>
      <StageBoard group={group} groupHeadingId={groupId + group.key} showEmptyStages={showEmpty} {...options} />
    </section>)}</div>;
}

export function TaskList({ groups, ...options }) {
  const groupId = useId();
  const { busyId, canWrite, canCrew, getProject, crew, dueFor } = options;
  return <div className="task-directory-records task-directory-list ops-table-scroll"><table role="table" aria-label="Production tasks" className="task-record-table">
    <colgroup><col className="col-task" />{canCrew && <col className="col-assignee" />}<col className="col-due" /><col className="col-stage" />{canWrite && <col className="col-actions" />}</colgroup>
    <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Task & project</th>{canCrew && <th scope="col" role="columnheader">Assigned to</th>}
      <th scope="col" role="columnheader">Due date</th><th scope="col" role="columnheader">Stage</th>{canWrite && <th scope="col" role="columnheader"><span className="ops-sr-only">Actions</span></th>}</tr></thead>
    {groups.map(group => <tbody key={group.key} role="rowgroup" aria-labelledby={groupId + group.key}>
      <tr className="task-record-group-label" role="row"><th scope="rowgroup" colSpan={3 + Number(canCrew) + Number(canWrite)}>
        <TaskClientHeading group={group} id={groupId + group.key} />
      </th></tr>
      {group.tasks.map(task => <tr role="row" key={task._id} data-record-key={task._id} aria-busy={busyId === task._id}>
        <td className="task-table-identity" role="cell"><TaskTitle task={task} {...options} /><TaskContext task={task} groupName={group.name} getProject={getProject} />
          {!canCrew && task.chatAssignment && <Assignee task={task} />}
        </td>
        {canCrew && <td className="task-table-assignee" role="cell"><Assignee task={task} crew={crew} /></td>}
        <td className="task-table-due" role="cell"><Due task={task} dueFor={dueFor} /></td>
        <td className="task-table-stage" role="cell"><Stage task={task} /></td>
        {canWrite && <td className="task-table-actions" role="cell"><TaskActions task={task} {...options} /></td>}
      </tr>)}
    </tbody>)}
  </table></div>;
}

export default function TaskRecords({ view, ...options }) {
  return view === 'board' ? <ClientTaskBoards {...options} /> : <TaskList {...options} />;
}
