import { createElement, useState } from 'react';
import { Link } from 'react-router-dom';
import { Archive, ArchiveRestore, ArrowUpRight, Bell, BellOff, CalendarDays, CalendarPlus, ListTodo, Volume2, VolumeX,
  Check, ChevronDown, ChevronLeft, Ellipsis, Folder, Hash, Heart, Images, LockKeyhole, Phone, Pin, Plus, Search, Star, Trash2, UsersRound, Video, X } from 'lucide-react';
import { OperationsModal } from '../operations/OperationsUI';
import StudioButton from '../common/StudioButton';
import { Avatar } from './ChatDialogs';
import { CallControls } from './Calls';
import { chatRequest, failureText } from './chatData';

const categories = [
  ['channel', 'Channels', 'New channel'],
  ['project', 'Projects', 'Project chat'],
  ['dm', 'Direct messages', 'Direct message'],
];
const filters = [
  ['pinned', 'Pinned', Pin], ['meetings', 'Meetings', CalendarDays], ['starred', 'Starred', Star],
  ['media', 'Media & files', Images], ['tasks', 'Tasks', ListTodo],
];
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const date = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
function timestamp(value) {
  const d = new Date(value);
  return (d.toDateString() === new Date().toDateString() ? clock : date).format(d);
}
export function IconButton({ icon, label, ...props }) {
  return <button type="button" className="tc-icon" aria-label={label} title={label} {...props}>
    {createElement(icon, { 'aria-hidden': true, size: 19 })}</button>;
}
function RoomIcon({ room }) {
  if (room.kind === 'dm') return <Avatar id={room.key.slice(3)} name={room.title} />;
  return <span className={'tc-symbol tc-' + room.kind} aria-hidden="true">
    {room.kind === 'project' ? <Folder size={18} /> : room.restricted ? <LockKeyhole size={17} /> : <Hash size={18} />}</span>;
}

export function Directory({ view, choose, create, writable, drafts, phone, sounds }) {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState('All');
  const term = query.toLowerCase().trim();
  const rooms = view.rooms.filter(r => {
    if (!r.title.toLowerCase().includes(term)) return false;
    // A shared channel can still be found by name to start fresh.
    if (r.cleared && !term && !r.groupCall) return false;
    if (r.cleared && tab === 'All') return true;
    if (tab === 'Archived') return r.archived;
    if (tab === 'Unread') return !r.archived && r.unread;
    if (tab === 'Favorites') return !r.archived && r.favorite;
    return !r.archived;
  });
  const finding = tab !== 'All' || query.trim();
  const unread = view.rooms.filter(r => r.unread && !r.archived && !r.muted && !r.cleared).length;
  return <aside className="tc-directory" aria-label="Conversations">
    <div className="tc-brand"><h1>{phone ? 'Conversations' : 'Team chat'}</h1>
      <div className="tc-brand-actions">
        <IconButton icon={UsersRound} label="Team directory" aria-haspopup="dialog" onClick={() => create('directory')} />
        {writable && <IconButton icon={sounds ? Volume2 : VolumeX} label="Alert sounds" aria-haspopup="dialog" onClick={() => create('sounds')} />}
        <IconButton icon={Archive} label="Archived conversations" aria-pressed={tab === 'Archived'}
          onClick={() => setTab(tab === 'Archived' ? 'All' : 'Archived')} />
      </div>
    </div>
    <label className="tc-search"><Search size={17} aria-hidden="true" />
      <input type="search" aria-label="Find a conversation" placeholder="Find a conversation" value={query}
        onChange={e => setQuery(e.target.value)} />
    </label>
    <div className="tc-tabs" role="group" aria-label="Filter conversations">{['All', 'Unread', 'Favorites'].map(title =>
      <button key={title} type="button" aria-pressed={tab === title} onClick={() => setTab(title)}>
        {title}{title === 'Unread' && unread > 0 && <span className="tc-count" aria-hidden="true">{unread}</span>}</button>)}</div>
    <div className="tc-list" key={tab + ':' + term}>
      {tab === 'Archived' && <strong>Archived conversations</strong>}
      {!rooms.length && finding && <p>{query.trim() ? 'No matching conversations.' : tab === 'Favorites' ?
        'Open a conversation and add it to favorites from the options menu.' : tab === 'Unread' ? 'You’re all caught up.' : 'No archived conversations.'}</p>}
      {categories.map(([kind, title, label]) => {
        if (kind === 'project' && !view.canProject) return null;
        const add = kind !== 'channel' || writable;
        const options = rooms.filter(r => r.kind === kind);
        if (finding && !options.length) return null;
        return <section key={kind}>
          <div className="tc-category"><h2>{title}</h2>
            {add && <IconButton icon={Plus} label={label} onClick={() => create(kind)} />}
          </div>
          {options.map(r => {
            const selected = !phone && view.room?.key === r.key;
            const draft = !selected && drafts.get(r.key)?.trim();
            const assigned = r.assignees?.some(m => m.id === view.me);
            return <button key={r.key} className="tc-room" aria-label={r.title}
              aria-current={selected ? 'true' : undefined} onClick={() => choose(r.key)}>
              <RoomIcon room={r} />
              <span className="tc-detail">
                <span className="tc-line"><strong className="tc-crop">{r.title}</strong>
                  {r.groupCall ? <span className="tc-live-count" aria-label={r.groupCall.count + ' in call'}>
                    {r.groupCall.kind === 'video' ? <Video size={14} /> : <Phone size={14} />}{r.groupCall.count}
                  </span> : r.updatedAt && <time dateTime={r.updatedAt}>{timestamp(r.updatedAt)}</time>}</span>
                <span className="tc-line">
                  <span className="tc-crop">{r.groupCall ?
                    (r.groupCall.kind === 'video' ? 'Video call in progress' : 'Voice call in progress') : draft ? 'Draft · ' + draft : assigned ? 'Assigned to you' :
                    r.preview || (r.kind === 'dm' ? 'Private conversation' : 'Start a conversation')}</span>
                  {r.favorite && <Heart size={13} fill="currentColor" aria-label="Favorite" />}
                  {r.muted && <BellOff size={13} aria-label="Muted" />}
                  {r.unread && !r.muted && <span className="tc-unread" aria-label="Unread messages" role="img" />}
                </span>
              </span>
            </button>;
          })}
          {!options.length && kind === 'channel' && <p>Search by channel name to start a new conversation.</p>}
          {!options.length && add && kind !== 'channel' && <button className="tc-start" onClick={() => create(kind)}>
            {kind === 'project' ? 'Find a project' : 'Choose a teammate'}<ArrowUpRight size={14} /></button>}
        </section>;
      })}
    </div>
  </aside>;
}

function openPeople(room, create) {
  if (room.kind === 'dm') create('profile', room.key.slice(3));
  else create('members');
}

function RoomActions({ room, writable, canAssign, create, inMenu }) {
  return <>
    {room.kind === 'project' && <>
      <Link to={'/admin/studio-projects/' + room.key.slice(8)}>Project <ArrowUpRight size={14} /></Link>
      {writable && canAssign && <button onClick={() => create('assign')}><UsersRound size={15} />Assign team</button>}
    </>}
    {writable && <button className="tc-schedule" type="button" title="Schedule meeting" aria-label="Schedule meeting"
      aria-haspopup="dialog" onClick={() => create('meeting')}>
      <CalendarPlus size={18} /><span>{inMenu ? 'Schedule meeting' : 'Schedule'}</span>
    </button>}
  </>;
}

function Options({ room, description, filter, select, close, refresh, writable, create, phone, search, showSearch, canAssign }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function preference(field) {
    setBusy(true);
    try {
      await chatRequest('patch', '/preferences', { data: { room: room.key, [field]: !room[field] } });
      refresh();
      close();
    } catch (err) { setError(failureText(err)); }
    finally { setBusy(false); }
  }
  return <OperationsModal title={phone ? room.title : 'Conversation options'} description={phone ? description : undefined}
    onClose={close} busy={busy} className="tc-sheet">
    {phone && <div className="tc-choices tc-room-actions" inert={busy}>
      <button disabled={busy} onClick={() => { close(); search(); }}>
        <Search size={18} />{showSearch ? 'Close search' : 'Search messages'}
      </button>
      <RoomActions inMenu room={room} writable={writable} canAssign={canAssign} create={type => { close(); create(type); }} />
    </div>}
    <div className="tc-choices tc-browse">
      <button disabled={busy} aria-haspopup="dialog" onClick={() => { close(); openPeople(room, create); }}>
        <UsersRound size={18} />{room.kind === 'dm' ? 'View profile' : 'Members'}
      </button>
      {filters.map(([id, label, icon]) => <button key={id} disabled={busy} aria-pressed={id === filter}
        onClick={() => { select(id); close(); }}>{createElement(icon, { size: 18 })}{label}
        {filter === id && <Check size={16} />}</button>)}
    </div>
    {writable && <div className="tc-choices tc-personal">
      <button disabled={busy} onClick={() => preference('favorite')}><Heart size={18} />
        {room.favorite ? 'Remove from favorites' : 'Add to favorites'}</button>
      <button disabled={busy} onClick={() => preference('muted')}>{room.muted ? <Bell size={18} /> : <BellOff size={18} />}
        {room.muted ? 'Unmute conversation' : 'Mute conversation'}</button>
      <button disabled={busy} aria-haspopup="dialog" onClick={() => { close(); create('sounds'); }}><Volume2 size={18} />Alert sounds</button>
      <button disabled={busy} onClick={() => preference('archived')}>{room.archived ? <ArchiveRestore size={18} /> : <Archive size={18} />}
        {room.archived ? 'Unarchive conversation' : 'Archive conversation'}</button>
      {room.latest && <button className="tc-danger" disabled={busy} aria-haspopup="dialog"
        onClick={() => { close(); create('deleteChat'); }}><Trash2 size={18} />Delete chat for me</button>}
      {error && <p role="alert">{error}</p>}
    </div>}
  </OperationsModal>;
}

export function RoomHeader({ view, back, create, writable, filter, setFilter, showSearch, search, refresh, phone }) {
  const [options, setOptions] = useState(false);
  const { room, canAssign, typing } = view;
  const isProject = room.kind === 'project';
  const isDM = room.kind === 'dm';
  const select = id => setFilter(id === filter ? '' : id);
  const description = isDM ? 'Private' : isProject ?
    (room.assignees.length ? 'Assigned to ' + room.assignees.map(m => m.name).join(', ') : 'Visible to teammates with Projects access') :
    room.memberIds.length + (room.memberIds.length === 1 ? ' member' : ' members') +
      (room.restricted ? ' · Private channel' : ' · Everyone');
  return <>
    <header className="tc-heading">
      <button className="tc-back tc-icon" aria-label="All conversations" onClick={back}><ChevronLeft size={28} strokeWidth={3.6} />
        {view.rooms.some(r => r.unread && !r.muted && !r.archived && r.key !== room.key) &&
          <span className="tc-unread" aria-label="Unread messages" role="img" />}
      </button>
      {phone ? <button type="button" className="tc-identity" aria-label="Conversation options" aria-describedby="tc-room-title"
        aria-expanded={options} aria-haspopup="dialog" title={room.title} onClick={() => setOptions(true)}>
        <RoomIcon room={room} />
        <span className="tc-crop" id="tc-room-title">
          <strong className="tc-crop" dir="auto">{room.title}</strong>
          {typing?.length ? <span className="tc-typing tc-crop" role="status">
            <i /><i /><i />{isDM || typing.length > 1 ? 'Typing…' : typing[0] + ' is typing…'}
          </span> : <span className="tc-sr-only">{description}</span>}
        </span>
      </button> : <>
      <RoomIcon room={room} />
      <div className="tc-title">
        <h2 title={room.title}><span className="tc-crop">{room.title}</span><ChevronDown size={15} aria-hidden="true" /></h2>
        {typing?.length ? <p className="tc-typing tc-crop" role="status">
          <i /><i /><i />{isDM ? 'Typing…' : typing.length > 1 ? 'Several people are typing…' : typing[0] + ' is typing…'}
        </p> : <p className="tc-crop" title={description}>
          {isDM ? <LockKeyhole size={12} /> : !isProject && <UsersRound size={13} />} {description}
        </p>}
        <button className="tc-open-members" type="button" aria-label={isDM ? 'View profile' : 'Members'}
          title={isDM ? 'View profile' : 'Members'} aria-haspopup="dialog" onClick={() => openPeople(room, create)} />
      </div>
      </>}
      <div className="tc-call-shortcuts" role="group" aria-label="Calls">
        <CallControls view={view} writable={writable} refresh={refresh} phone={phone} />
      </div>
      {!phone && <IconButton icon={Search} label="Search messages" aria-expanded={showSearch} onClick={search} />}
      {!phone && <IconButton icon={Ellipsis} label="Conversation options" aria-haspopup="dialog" onClick={() => setOptions(true)} />}
    </header>
    {(!phone || filter) && <div className="tc-tools" role="group" aria-label="Conversation tools">
      {filter ? <button className="tc-active-filter" aria-label={filters.find(([id]) => id === filter)[1]}
        aria-pressed="true" onClick={() => setFilter('')}>
        {filters.find(([id]) => id === filter)[1]}<X size={15} /></button> :
        filters.slice(0, isProject ? 2 : 3).map(([id, label, icon]) =>
          <button key={id} type="button" aria-pressed="false" onClick={() => select(id)}>
            {createElement(icon, { size: 15 })}{label}</button>)}
      {!phone && <RoomActions room={room} canAssign={canAssign} writable={writable} create={create} />}
    </div>}
    {options && <Options create={create} room={room} filter={filter} select={select} close={() => setOptions(false)}
      description={description} phone={phone} canAssign={canAssign} search={search} showSearch={showSearch} refresh={refresh} writable={writable} />}
  </>;
}

export function ForwardDialog({ view, item, onClose, send }) {
  const [search, setSearch] = useState('');
  const [target, setTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const rooms = new Map(view.rooms.map(room => [room.key, room]));
  for (const m of view.members) {
    if (m.id !== view.me) rooms.set('dm_' + m.id, { key: 'dm_' + m.id, title: m.name, kind: 'dm' });
  }
  rooms.delete(view.room.key);
  const matches = [...rooms.values()].filter(room => room.title.toLowerCase().includes(search.trim().toLowerCase()));
  async function confirm() {
    if (!target || busy) return;
    setBusy(true);
    try {
      await send({ forward: { room: view.room.key, id: item.id } }, target.key);
      onClose();
    } catch (err) { setError(failureText(err)); }
    finally { setBusy(false); }
  }
  return <OperationsModal title="Forward message" className="tc-sheet" onClose={onClose} busy={busy}
    footer={target && <><StudioButton variant="ghost" disabled={busy} onClick={() => setTarget(null)}>Back</StudioButton>
      <StudioButton variant="primary" loading={busy} onClick={confirm}>Forward</StudioButton></>}>
    <p className="tc-excerpt">{item.text.slice(0, 240)}{item.text.length > 240 && '…'}</p>
    {target ? <div className="tc-forward-to">
      <strong>Send to {target.title}?</strong>
      <p>{target.kind === 'dm' ? 'Only you and this teammate will see the copy.' :
        target.kind === 'project' ? 'All teammates with Projects and Team chat access can see this copy.' :
          target.restricted ? 'Only members of this channel can see this copy.' :
          'Everyone with Team chat access can see this copy.'}</p>
      {error && <p role="alert">{error}</p>}
    </div> : <>
      <label className="tc-search"><Search size={17} /><input aria-label="Find recipient" placeholder="Find recipient"
        type="search" value={search} onChange={e => setSearch(e.target.value)} /></label>
      <div className="tc-choices">{matches.map(r => <button key={r.key} aria-label={r.title} onClick={() => { setTarget(r); setError(''); }}>
        <RoomIcon room={r} /><span>{r.title}</span></button>)}
        {!matches.length && <p>No other matching conversations.</p>}
      </div>
    </>}
  </OperationsModal>;
}
