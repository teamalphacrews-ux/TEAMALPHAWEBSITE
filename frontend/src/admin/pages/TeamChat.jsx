import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useOutletContext, useSearchParams } from 'react-router-dom';
import { Search, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuth } from '../../context/AuthContext';
import { canWriteWorkspaceModule } from '../../utils/workspaceActions';
import { workspaceId } from '../../saas/workspaceValues';
import { chatRequest, useConversation } from '../components/teamChat/chatData';
import { MemberHues, memberHues } from '../components/teamChat/chatColors';
import { MemberProfile } from '../components/teamChat/MemberProfile';
import { MembersDialog } from '../components/teamChat/MembersDialog';
import { CallControls } from '../components/teamChat/Calls';
import { ChangeDialog, Picker } from '../components/teamChat/ChatDialogs';
import { Directory, ForwardDialog, IconButton, RoomHeader } from '../components/teamChat/ChatControls';
import Composer, { LocationDialog, ShareDialog } from '../components/teamChat/Composer';
import { CardDialog } from '../components/teamChat/ShareCards';
import { MediaDialog } from '../components/teamChat/Media';
import { TaskAssignmentDialog } from '../components/teamChat/TaskAssignment';
import Timeline from '../components/teamChat/Timeline';
import { MeetingDialog } from '../components/teamChat/Meeting';
import AlertSoundsDialog from '../components/teamChat/AlertSoundsDialog';
import { chatSoundsEnabled } from '../components/teamChat/chatAlerts';
import { phoneQuery, isPhone } from '../components/teamChat/chatViewport';
import { useStudioPreferences } from '../components/common/StudioPreferences';
import './studioOperations.css';
import '../components/teamChat/teamChat.css';
import '../components/teamChat/phoneChat.css';

const directoryDialogs = new Set(['project', 'dm', 'channel', 'directory', 'sounds']);
function observePhone(change) {
  const media = window.matchMedia(phoneQuery);
  media.addEventListener('change', change);
  return () => media.removeEventListener('change', change);
}

function Conversation({ roomKey, choose, selected, writable, drafts }) {
  const { preferences } = useStudioPreferences();
  const phone = useSyncExternalStore(observePhone, isPhone);
  const { setIsFocusMode } = useOutletContext();
  const reading = phone && selected;
  useLayoutEffect(() => {
    if (!reading) return;
    setIsFocusMode(true);
    return () => setIsFocusMode(false);
  }, [reading, setIsFocusMode]);
  const [cursor, setCursor] = useState({});
  const [filter, changeFilter] = useState('');
  const setFilter = next => { changeFilter(next); setCursor({}); };
  const [showSearch, setSearch] = useState(false);
  const [query, setQuery] = useState('');
  const [q, setQ] = useState('');
  const [dialog, setDialog] = useState(null);
  const [reply, setReply] = useState(null);
  const [notice, setNotice] = useState('');
  const panel = useRef(null);
  const inputRef = useRef(null);
  const attempt = useRef(null);
  // General may disappear while a menu, attachment, or reply is open.
  const releaseRoom = useCallback(() => {
    setDialog(active => directoryDialogs.has(active?.type) ? active : null);
    setReply(null);
    setNotice('');
    attempt.current = null;
  }, []);
  const { view, current, error, refresh, forgetHistory } =
    useConversation(selected ? roomKey : undefined, q, filter, cursor, releaseRoom);
  // Freeze the boundary when the confirmation opens, even while polling.
  const open = (type, memberId) => setDialog({ type, memberId, through: type === 'deleteChat' ? view.room.latest : undefined });
  const close = () => setDialog(null);
  useEffect(() => {
    const delay = setTimeout(() => {
      if (query.trim() !== q) { setCursor({}); setQ(query.trim()); }
    }, 250);
    return () => clearTimeout(delay);
  }, [query, q]);

  useLayoutEffect(() => {
    const el = panel.current;
    // On phones the workspace already tracks the visual viewport. Measuring
    // from a scrolled page here used to grow the chat on every Safari scroll.
    if (!el || phone) return;
    const resize = () => {
      const viewport = window.visualViewport;
      const height = viewport ? viewport.height + viewport.offsetTop : window.innerHeight;
      const next = Math.round(height - el.getBoundingClientRect().top) + 'px';
      if (el.style.getPropertyValue('--tc-space') !== next) el.style.setProperty('--tc-space', next);
    };
    resize();
    // Page entry can translate the workspace after its first layout without
    // changing the header's size. Measure again once the transition settles.
    const settled = window.setTimeout(resize, 560);
    // Re-entering desktop mode mounts the toolbar while the message list
    // is being measured. Defer resizing the list to the next layout frame.
    let frame;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(resize);
    });
    const tip = document.querySelector('.sx-first-band');
    if (tip) observer.observe(tip);
    observer.observe(document.querySelector('.studio-topbar') || document.body);
    window.addEventListener('resize', resize);
    window.visualViewport?.addEventListener('resize', resize);
    window.visualViewport?.addEventListener('scroll', resize);
    return () => {
      window.clearTimeout(settled);
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', resize);
      window.visualViewport?.removeEventListener('resize', resize);
      window.visualViewport?.removeEventListener('scroll', resize);
    };
  }, [view?.me, phone]);

  function action(type, message) {
    if (type === 'reply') {
      setReply(message);
      inputRef.current?.focus();
    } else if (type === 'error') setNotice(message);
    else setDialog({ type, message });
  }
  function patch(message, values) {
    return chatRequest('patch', '/messages/' + message.id, { data: { room: roomKey, ...values } }).then(refresh);
  }
  async function save(value) {
    if (dialog.type === 'channel') {
      const channel = await chatRequest('post', '/channels', { data: value });
      choose(channel.key);
    } else if (dialog.type === 'members') {
      await chatRequest('patch', '/channels/' + roomKey + '/members', { data: value });
      toast.success('Channel access updated');
    } else if (dialog.type === 'assign') {
      await chatRequest('patch', '/projects/' + roomKey.slice(8), { data: { assignees: value } });
    } else if (dialog.type === 'edit') {
      return patch(dialog.message, { text: value });
    } else if (dialog.type === 'hide') {
      await patch(dialog.message, { hidden: true });
      if (reply?.id === dialog.message.id) setReply(null);
      return;
    } else if (dialog.type === 'remove') {
      await chatRequest('delete', '/messages/' + dialog.message.id, { params: { room: roomKey } });
      if (reply?.id === dialog.message.id) setReply(null);
    } else if (dialog.type === 'deleteChat') {
      await chatRequest('delete', '/conversation', { params: { room: roomKey, through: dialog.through } });
      setReply(null);
      setQuery(''); setQ(''); setSearch(false); setFilter(''); setNotice('');
      forgetHistory();
      toast.success('Chat deleted for you');
      if (reading) choose('');
      return;
    }
    refresh();
  }
  async function send(payload, destination = roomKey) {
    const { file, voice, ...content } = payload;
    const signature = JSON.stringify([destination, content, voice]);
    if (attempt.current?.signature !== signature || attempt.current?.file !== file) {
      const random = crypto.getRandomValues(new Uint32Array(4));
      attempt.current = { signature, file, nonce: Array.from(random).join('-') };
    }
    const body = { room: destination, nonce: attempt.current.nonce, ...content };
    if (file) {
      const data = new FormData();
      for (const [name, value] of Object.entries(body)) data.append(name, value);
      if (voice) data.append('voice', 'true');
      data.append('file', file);
      await chatRequest('post', '/attachments', { data });
    } else await chatRequest('post', '/messages', { data: body });
    attempt.current = null;
    if (payload.forward) toast.success('Message forwarded');
    else {
      setQuery(''); setQ(''); setSearch(false); setFilter('');
      if (payload.replyTo) setReply(null);
    }
    setNotice('');
    refresh();
  }
  function share(payload) {
    return send(reply ? { ...payload, replyTo: reply.id } : payload);
  }
  const backButton = <button className="studio-button" onClick={() => choose('')}>All conversations</button>;
  if (!view) return <div className="tc-fallback" role="status" data-reading={reading}>
    {error || 'Opening Team chat…'}
    {error && <button className="studio-button" onClick={refresh}>Retry</button>}
    {(error || reading) && backButton}
  </div>;
  return <MemberHues.Provider value={memberHues(view.members)}><div ref={panel} className="tc-shell" data-selected={selected} data-phone={phone}>
    <Directory view={view} drafts={drafts} choose={choose} create={open} writable={writable} phone={phone} sounds={chatSoundsEnabled(preferences)} />
    {!view.room ? <section className="tc-conversation tc-empty-room">
      {reading ? backButton : <p>Choose a conversation or start a new one.</p>}
      <CallControls view={view} writable={writable} refresh={refresh} />
    </section> : <section aria-label="Conversation" className="tc-conversation">
      <RoomHeader view={view} refresh={refresh} back={() => choose('')} create={open} writable={writable} phone={phone}
        filter={filter} setFilter={setFilter} showSearch={showSearch} search={() => { setSearch(!showSearch); setQuery(''); }} />
      {showSearch && <div className="tc-search-row">
        <label className="tc-search"><Search size={16} /><input aria-label="Search this conversation" type="search" autoFocus
          maxLength={100} placeholder="Search this conversation" value={query} onChange={e => setQuery(e.target.value)}
          onKeyDown={event => {
            if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              setSearch(false);
              setQuery('');
              panel.current?.querySelector(phone ? '[aria-label="Conversation options"]' : '[aria-label="Search messages"]')?.focus({ preventScroll: true });
            }
          }} /></label>
        <IconButton icon={X} label="Close search" onClick={() => { setSearch(false); setQuery(''); }} />
      </div>}
      {(error || notice) && <div className="tc-warn" role="alert">{error || notice}
        <button onClick={() => { setNotice(''); refresh(); }}>Retry</button></div>}
      {current ? <Timeline key={view.selection} cursor={cursor} navigate={setCursor} view={view} filter={filter} q={q} action={action}
        canRead={selected || !phone} phone={phone} patch={patch} writable={writable} refresh={refresh} /> :
        <div className="tc-log-wrap" role="status">{error ?
          <button className="tc-older" onClick={() => setCursor({})}>Latest messages</button> : 'Loading messages…'}</div>}
      {writable ? <Composer phone={phone} open={open} room={view.room} onSend={send} drafts={drafts} inputRef={inputRef} canAssignTask={view.canAssignTask}
        reply={reply} clearReply={() => setReply(null)} /> : <p className="tc-readonly">This workspace is read-only.</p>}
    </section>}
    {dialog && (['channel', 'members', 'directory'].includes(dialog.type) ?
      <MembersDialog key={dialog.type === 'members' ? String(writable && view.room.canManageMembers) : dialog.type}
        type={dialog.type} view={view} writable={writable} close={close} onSave={save}
        choose={key => { close(); choose(key); }} /> :
      dialog.type === 'sounds' ? <AlertSoundsDialog onClose={close} /> :
      dialog.type === 'profile' ?
      <MemberProfile memberId={dialog.memberId || dialog.message?.id} view={view} close={close}
        choose={key => { close(); choose(key); }} /> :
      ['project', 'dm'].includes(dialog.type) ?
      <Picker type={dialog.type} view={view} choose={key => { close(); choose(key); }} close={close} /> :
      dialog.type === 'share' ? <ShareDialog open={open} close={close} canAssignTask={writable && view.canAssignTask} /> :
      dialog.type === 'forward' ? <ForwardDialog view={view} item={dialog.message} send={send} onClose={close} /> :
      dialog.type === 'task' ? writable && view.canAssignTask && <TaskAssignmentDialog view={view} onAssign={send} onClose={close} /> :
      ['sticker', 'teammate'].includes(dialog.type) ? <CardDialog type={dialog.type} view={view} send={share} close={close} /> :
      dialog.type === 'location' ? <LocationDialog room={view.room} send={share} close={close} /> :
      ['voice', 'photo', 'file', 'camera'].includes(dialog.type) ?
        <MediaDialog mode={dialog.type} onClose={close} onSend={share} /> :
      dialog.type === 'meeting' ? writable && <MeetingDialog view={view} roomTitle={view.room.title} onClose={close}
        onSchedule={async (payload, destination) => {
          await send(payload, destination);
          if (destination !== roomKey) choose(destination);
        }} /> :
        <ChangeDialog {...dialog} view={view} close={close} onSave={save} />)}
  </div></MemberHues.Provider>;
}

function ChatWorkspace({ user }) {
  const [params, navigate] = useSearchParams();
  const [drafts] = useState(() => new Map());
  const project = params.get('project');
  const key = project ? 'project_' + project : params.get('room');
  const choose = useCallback(next => navigate(next ? { room: next } : {}), [navigate]);
  return <Conversation key={key || 'directory'} roomKey={key || 'general'} selected={Boolean(key)} choose={choose}
    drafts={drafts} writable={canWriteWorkspaceModule(user, 'teamChat')} />;
}

export default function TeamChat() {
  const { user } = useAuth();
  if (!user?.workspace || user.isPreview) return <p>Team chat requires a signed-in studio workspace.</p>;
  return <ChatWorkspace key={workspaceId(user.workspace) + '/' + workspaceId(user) + '/' + user.workspaceDataVersion} user={user} />;
}
