import { useEffect, useState } from 'react';
import { ArrowRight, Folder, Search } from 'lucide-react';
import { OperationsModal } from '../operations/OperationsUI';
import { useMemberColor } from './chatColors';
import StudioButton from '../common/StudioButton';
import { chatRequest, failureText } from './chatData';

export function Avatar({ name, id }) {
  const color = useMemberColor(id);
  const initials = name.trim().split(/\s+/u).slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase();
  return <span className="tc-face" style={color} aria-hidden="true">{initials}</span>;
}

export function Picker({ type, view, choose, close }) {
  const [search, setSearch] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const projects = type === 'project';
  const label = projects ? 'Search projects' : 'Search teammates';
  useEffect(() => {
    if (!projects) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const data = await chatRequest('get', '/projects', { params: { q: search.trim() }, signal: controller.signal });
        if (!controller.signal.aborted) setResult(data.projects);
      } catch (e) {
        if (!controller.signal.aborted) setError(failureText(e));
      }
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [projects, search, attempt]);
  const rows = projects ? result : view.members.filter(m => m.id !== view.me &&
    m.name.toLowerCase().includes(search.trim().toLowerCase()));
  return <OperationsModal title={projects ? 'Project chat' : 'Direct message'} onClose={close}
    description={projects ? 'Everyone with Team chat and Projects access can join the discussion.' : 'Only you and the teammate you choose can read this conversation.'}>
    <label className="tc-search"><Search size={17} aria-hidden="true" />
      <input type="search" maxLength={100} aria-label={label} placeholder={label} value={search}
        onChange={e => { setResult(null); setError(''); setSearch(e.target.value); }} />
    </label>
    <div className="tc-choices">{error ? <div role="alert">{error} <button className="studio-button" onClick={() => {
      setError(''); setAttempt(n => n + 1);
    }}>Retry</button></div> : !rows ? <p role="status">Loading projects…</p> : rows.length
      ? rows.map(row => <button type="button" key={row.id} onClick={() => choose((projects ? 'project_' : 'dm_') + row.id)}>
          {projects ? <Folder size={18} /> : <Avatar id={row.id} name={row.name} />}<span>{row.name}</span><ArrowRight size={16} />
        </button>)
      : <p>{search ? 'No matches. Try another name.' : projects ? 'Create a project in Projects to start a discussion.' :
        'No other teammates have Team chat access yet. The workspace owner can invite them from Team & access.'}</p>}
    </div>
  </OperationsModal>;
}

export function ChangeDialog({ type, view, message, onSave, close }) {
  const [input, setInput] = useState(message?.text || '');
  const [selected, setSelected] = useState(() => view.room.assignees?.map(m => m.id) || []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [title, label, description] = {
    assign: ['Assign team', 'Save assignments', 'Select who is responsible for this project. This list also appears on the project overview.'],
    edit: ['Edit message', 'Save changes'],
    deleteChat: ['Delete chat for me?', 'Delete chat for me',
      <>This clears your history in <strong>{view.room.title}</strong> on all your devices. You can’t undo this.</>],
    hide: ['Delete for me?', 'Delete for me', 'This message will disappear from your chat. Other teammates will keep their copies.'],
    remove: ['Delete for everyone?', 'Delete for everyone', 'This removes your message from the conversation for everyone.'],
  }[type];
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await onSave(type === 'assign' ? selected : input.trim());
      close();
    } catch (err) {
      setError(failureText(err));
    } finally { setBusy(false); }
  }
  return <OperationsModal title={title} onClose={close} description={description} busy={busy}
    className={type === 'deleteChat' ? 'tc-sheet' : ''}
    footer={<><StudioButton variant="ghost" disabled={busy} onClick={close}>Cancel</StudioButton>
      <StudioButton variant={['remove', 'hide', 'deleteChat'].includes(type) ? 'destructive' : 'primary'} form="tc-change-form" type="submit"
        loading={busy} disabled={type === 'edit' && !input.trim()}>{label}</StudioButton></>}>
    <form id="tc-change-form" onSubmit={submit}>
      {type === 'deleteChat' && <div className="tc-delete-chat">
        <p>Your teammates keep their messages and shared files. You’ll still receive new messages.</p>
      </div>}
      {type === 'assign' && <div className="tc-choices">
        <strong>{view.room.title}</strong>
        {view.members.filter(m => m.canProject).map(m => <label key={m.id}>
          <Avatar id={m.id} name={m.name} /><span>{m.name}{m.id === view.me ? ' (you)' : ''}</span>
          <input type="checkbox" checked={selected.includes(m.id)} disabled={busy} onChange={e =>
            setSelected(e.target.checked ? [...selected, m.id] : selected.filter(id => id !== m.id))} />
        </label>)}
        <p>Only teammates with Team chat and Projects access appear here. Assigning someone doesn’t change access or crew bookings.</p>
      </div>}
      {type === 'edit' && <label className="studio-field">Message<textarea rows={4} className="studio-input" required maxLength={4000}
        value={input} onChange={e => setInput(e.target.value)} /></label>}
      {['remove', 'hide'].includes(type) && <p className="tc-excerpt">{message.text?.slice(0, 200) || message.attachment?.name}</p>}
      {error && <p role="alert">{error}</p>}
    </form>
  </OperationsModal>;
}
