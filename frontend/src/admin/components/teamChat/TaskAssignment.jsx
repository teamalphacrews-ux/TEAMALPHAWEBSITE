import { useId, useRef, useState } from 'react';
import axios from 'axios';
import { CalendarDays, Check, ChevronDown, CircleCheck, ListTodo, RotateCcw } from 'lucide-react';
import { OperationsModal } from '../operations/OperationsUI';
import { operationAPI, operationAuth } from '../operations/operationsUtils';
import StudioButton from '../common/StudioButton';
import { conversationPeers } from './conversationPeers';
import { failureText } from './chatData';
import { useMemberColor } from './chatColors';
import { ProfileButton } from './ShareCards';
import './taskAssignment.css';

export function TaskAssignmentDialog({ view, onClose, onAssign }) {
  const formId = useId();
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  const [selected, setSelected] = useState('');
  const [dueDate, setDueDate] = useState('');
  const peers = conversationPeers(view);
  const direct = view.room.kind === 'dm';
  const person = direct ? peers[0] : peers.find(p => p.id === selected);

  async function submit(event) {
    event.preventDefault();
    if (pending.current || !person || !title.trim()) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await onAssign({ text: title.trim(), task: { assigneeId: person.id, ...(dueDate && { dueDate }) } });
      onClose();
    } catch (err) {
      setError(failureText(err));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <OperationsModal title="Assign task" className="sx-meeting-dialog" busy={busy} onClose={onClose}
    description="The task appears in this chat. Anyone with studio Tasks access can also see its title, due date and assignee."
    footer={<>
      <StudioButton type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</StudioButton>
      <StudioButton type="submit" form={formId} variant="primary" disabled={!person || !title.trim()} loading={busy} loadingLabel="Assigning task">
        Assign task
      </StudioButton>
    </>}>
    <form id={formId} className="sx-meeting-form" onSubmit={submit}>
      {!peers.length ? <p role="alert">Add another teammate to this chat to assign a task.</p> :
        direct ? <p className="tc-task-peer">Assign to <strong>@{person.name}</strong></p> :
          <label className="studio-field sx-meeting-person"><span>Assign to</span>
            <select className="studio-input" value={person?.id || ''} required disabled={busy}
              onChange={event => { setSelected(event.target.value); setError(''); }}>
              <option value="" disabled>Choose a teammate</option>
              {peers.map(p => <option key={p.id} value={p.id}>@{p.name}</option>)}
            </select>
            <ChevronDown size={17} aria-hidden="true" />
          </label>}
      <label className="studio-field"><span>Task title</span>
        <input className="studio-input" required maxLength={200} value={title} disabled={busy}
          placeholder="What needs doing?" onChange={event => setTitle(event.target.value)} />
      </label>
      <label className="studio-field"><span>Due date <small>(optional)</small></span>
        <input className="studio-input" type="date" value={dueDate} disabled={busy} onChange={event => setDueDate(event.target.value)} />
      </label>
      {error && <p role="alert">{error}</p>}
    </form>
  </OperationsModal>;
}

export function TaskCard({ item, action, writable, refresh }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { editId, status, name, assigneeId, dueDate } = item.task;
  const color = useMemberColor(assigneeId);
  const done = status === 'completed';
  const badge = done ? 'Completed' : status === 'unavailable' ? 'Task unavailable' : 'Assigned task';
  async function toggle() {
    if (busy || !editId || !writable) return;
    setBusy(true);
    setError('');
    try {
      await axios.patch(operationAPI + '/api/tasks/' + editId, { status: done ? 'pending' : 'completed' }, operationAuth());
      refresh();
    } catch (err) {
      setError(failureText(err));
    } finally {
      setBusy(false);
    }
  }
  return <div className="tc-task-card">
    <span>{done ? <CircleCheck size={16} /> : <ListTodo size={16} />}{badge}</span>
    <strong>{item.text}</strong>
    <ProfileButton member={assigneeId && { id: assigneeId, name }} action={action}>
      <b className="tc-task-tag" style={color}>@{name}</b>
    </ProfileButton>
    {dueDate && <span><CalendarDays size={15} /><time dateTime={dueDate}>
      Due {new Date(dueDate + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
    </time></span>}
    {writable && editId && <button type="button" className="tc-task-toggle" disabled={busy} onClick={toggle}>
      {done ? <RotateCcw size={16} /> : <Check size={16} />}{busy ? 'Updating…' : done ? 'Reopen task' : 'Mark complete'}
    </button>}
    {error && <span role="alert">{error}</span>}
  </div>;
}
