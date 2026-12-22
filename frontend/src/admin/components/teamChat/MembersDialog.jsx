import { useState } from 'react';
import { ChevronRight, LockKeyhole, Plus, Search, UsersRound, X } from 'lucide-react';
import { roleLabel } from '../../../saas/workspaceValues';
import StudioButton from '../common/StudioButton';
import { OperationsModal } from '../operations/OperationsUI';
import { Avatar } from './ChatDialogs';
import { MemberProfile } from './MemberProfile';
import { channelSelection, selectionChanges, toggleMember } from './channelMembers';
import { failureText } from './chatData';
import './members.css';

function AccessPicker({ draft, setDraft, creating }) {
  return <>
    <div className="tc-audience" role="group" aria-label="Channel access">
      <button type="button" aria-pressed={!draft.restricted} onClick={() => setDraft({ ...draft, restricted: false })}>
        <UsersRound size={16} />Everyone
      </button>
      <button type="button" aria-pressed={draft.restricted} onClick={() => setDraft({ ...draft, restricted: true })}>
        <LockKeyhole size={15} />Selected
      </button>
    </div>
    <p className="tc-access-note">{draft.restricted ? creating ? 'Only you and the people you add can open this channel.' :
      'Only selected teammates can see this channel. New members can read its history.' :
      'Everyone with Team chat access can read this channel, including future teammates.'}</p>
  </>;
}

function Roster({ rows, selected, protectedIds, toggle, showProfile }) {
  const [query, setQuery] = useState('');
  const term = query.toLowerCase().trim();
  const filtered = rows.filter(m => m.name.toLowerCase().includes(term));
  return <>
    {rows.length > 5 && <label className="tc-search">
      <Search size={17} aria-hidden="true" />
      <input type="search" aria-label="Find a teammate" placeholder="Find a teammate"
        value={query} onChange={e => setQuery(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }} />
    </label>}
    <div className="tc-roster">
      {filtered.map(person => {
        const included = selected.includes(person.id);
        return <div className="tc-person" key={person.id}>
          <button className="tc-person-info" type="button" aria-label={'View profile for ' + person.name}
            onClick={() => showProfile(person.id)}>
            <Avatar id={person.id} name={person.name} />
            <span><strong dir="auto">{person.name}{person.self && ' (you)'}</strong>
              <small>{roleLabel(person.role)}</small></span>
            <ChevronRight size={15} aria-hidden="true" />
          </button>
          {toggle && !protectedIds.includes(person.id) && <button type="button" className="tc-person-change"
            data-included={included} aria-label={(included ? 'Remove ' : 'Add ') + person.name}
            onClick={() => toggle(person.id)}>
            {included ? <X size={15} /> : <Plus size={15} />}{included ? 'Remove' : 'Add'}
          </button>}
        </div>;
      })}
      {!filtered.length && <p className="tc-access-note">No teammates found.</p>}
    </div>
  </>;
}

export function MembersDialog({ view, type, writable, close, choose, onSave }) {
  const { members, me, room } = view;
  const creating = type === 'channel';
  const directory = type === 'directory';
  const project = !directory && !creating && room.kind === 'project';
  const manage = writable && (creating || (!directory && room.canManageMembers));
  const [name, setName] = useState('');
  const [profile, setProfile] = useState(null);
  const [draft, setDraft] = useState(() => manage ? channelSelection(view, creating) : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const changes = manage && !creating ? selectionChanges(view, draft) : null;
  const stale = changes?.stale;
  const ids = members.map(m => m.id);
  const current = directory || creating ? ids : project ? members.filter(m => m.canProject).map(m => m.id) : room.memberIds;
  const selected = manage && draft.restricted ? draft.ids.filter(id => ids.includes(id)) : manage ? ids : current;
  const rows = members.filter(m => manage || current.includes(m.id))
    .map(m => ({ ...m, self: m.id === me }))
    .sort((a, b) => b.self - a.self || current.includes(b.id) - current.includes(a.id) || a.name.localeCompare(b.name));
  const protectedIds = members.filter(m => m.id === me ||
    (!creating && m.role === 'owner' && current.includes(m.id))).map(m => m.id);

  async function submit(event) {
    event.preventDefault();
    if (!manage || busy || stale || (creating ? !name.trim() : !changes.changed)) return;
    setBusy(true);
    setError('');
    try {
      const memberIds = draft.restricted ? selected : null;
      await onSave(creating ? { name: name.trim(), memberIds } : { version: draft.version, memberIds });
      close();
    } catch (err) { setError(failureText(err)); }
    finally { setBusy(false); }
  }

  if (profile) return <MemberProfile view={view} memberId={profile} close={() => setProfile(null)} choose={choose} />;
  const title = creating ? 'New channel' : directory ? 'Team directory' : 'Members';
  const showList = !creating || draft?.restricted;
  const description = creating ? undefined : directory ? 'Teammates with Team chat access' : room.title;
  return <OperationsModal title={title} description={description} busy={busy} className="tc-sheet tc-member-sheet" onClose={close}
    footer={manage && <><StudioButton variant="ghost" disabled={busy} onClick={close}>Cancel</StudioButton>
      {stale ? <StudioButton variant="primary" onClick={() => { setDraft(channelSelection(view, false)); setError(''); }}>
        Reload members</StudioButton> :
        <StudioButton variant="primary" type="submit" form="tc-members-form" loading={busy}
          disabled={creating ? !name.trim() : !changes.changed}>{creating ? 'Create channel' : 'Save changes'}</StudioButton>}</>}>
    <form id="tc-members-form" onSubmit={submit}>
      <fieldset disabled={busy}>
        {creating && <label className="studio-field">Channel name
          <input className="studio-input" value={name} onChange={e => setName(e.target.value)}
            required maxLength={45} placeholder="Editing" />
        </label>}
        {manage && <AccessPicker draft={draft} setDraft={setDraft} creating={creating} />}
        {project && <p className="tc-access-note">Project chats include everyone with both Projects and Team chat access.</p>}
        {showList && <>
          <p className="tc-count" aria-live="polite">{selected.length} {selected.length === 1 ? 'member' : 'members'}
            {manage && draft.restricted && ' selected'}</p>
          <Roster rows={rows} selected={selected} protectedIds={protectedIds} showProfile={setProfile}
            toggle={manage && !stale ? id => setDraft(toggleMember(draft, id, ids)) : undefined} />
        </>}
        {stale ? <p className="tc-access-note" role="alert">Membership changed while you were editing. Reload to review the latest list.</p> :
          changes?.changed && <div className="tc-access-note tc-access-diff" role="status">
            {!!changes.added.length && <p>Adding {changes.added.map(m => m.name).join(', ')} gives access to earlier messages and files.</p>}
            {!!changes.removed.length && <p>Removing {changes.removed.map(m => m.name).join(', ')} ends access to this channel and its calls. Studio access stays the same.</p>}
          </div>}
        {error && <p role="alert">{error}</p>}
      </fieldset>
    </form>
  </OperationsModal>;
}
