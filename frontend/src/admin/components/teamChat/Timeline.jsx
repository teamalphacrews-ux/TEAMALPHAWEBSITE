import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Check, CheckCheck, Copy, Forward, Star, EyeOff, Plus, ArrowDown, Hash, Folder, LockKeyhole, Ellipsis, Pin, Reply, Pencil, Trash2, PinOff, UserCheck, Search, CalendarDays } from 'lucide-react';
import { OperationsModal } from '../operations/OperationsUI';
import { useMemberColor } from './chatColors';
import { Avatar } from './ChatDialogs';
import { chatRequest, failureText } from './chatData';
import { PollCard, EmojiDialog } from './MessageTools';
import { Attachment } from './Media';
import { Sticker, ContactCard, MessageContent, ProfileButton } from './ShareCards';
import { chatLink } from './chatLink';
import { MeetingCard } from './Meeting';
import { TaskCard } from './TaskAssignment';

const emoji = ['👍', '❤️', '🎉', '👀', '✅', '😂'];
const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
function dayLabel(value) {
  const d = new Date(value);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return 'Today';
  today.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

function Actions({ item, own, close, action, update }) {
  const [more, setMore] = useState(false);
  const [copyError, setCopyError] = useState(false);
  function react(reaction) {
    close();
    update({ reaction });
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(item.text);
      toast.success('Message copied');
      close();
    } catch { setCopyError(true); }
  }
  const run = type => { close(); action(type, item); };
  if (more) return <EmojiDialog onPick={react} onClose={() => setMore(false)} />;
  return <OperationsModal title="Message actions" className="tc-sheet" onClose={close}>
    <div className="tc-reactions" aria-label="Reactions">
      {emoji.map(value => <button type="button" key={value} aria-label={'React ' + value}
        aria-pressed={item.reactions.some(r => r.mine && r.emoji === value)} onClick={() => react(value)}>{value}</button>)}
      <button type="button" aria-label="More reactions" onClick={() => setMore(true)}><Plus size={20} /></button>
    </div>
    <div className="tc-choices">
      <button onClick={() => run('reply')}><Reply size={18} />Reply</button>
      {item.text && !['contact', 'sticker'].includes(item.kind) && <button onClick={copy}><Copy size={18} />Copy message</button>}
      {copyError && <label>Copy the text below
        <textarea value={item.text} readOnly onFocus={e => e.target.select()} /></label>}
      {item.kind === 'message' && !item.attachment &&
        <button onClick={() => run('forward')}><Forward size={18} />Forward message</button>}
      <button onClick={() => { close(); update({ starred: !item.starred }); }}>
        <Star size={18} />{item.starred ? 'Unstar message' : 'Star message'}
      </button>
      <button onClick={() => { close(); update({ pinned: !item.pinned }); }}>
        {item.pinned ? <PinOff size={18} /> : <Pin size={18} />}{item.pinned ? 'Unpin' : 'Pin message'}
      </button>
      {own && item.kind === 'message' && !item.attachment && !item.forwarded &&
        <button onClick={() => run('edit')}><Pencil size={18} />Edit message</button>}
      <button onClick={() => run('hide')}><EyeOff size={18} />Delete for me</button>
      {own && ['message', 'sticker', 'contact'].includes(item.kind) &&
        <button className="tc-danger" onClick={() => run('remove')}><Trash2 size={18} />Delete for everyone</button>}
    </div>
  </OperationsModal>;
}

// Only group adjacent text posts. Preserve context for search hits, cards and day boundaries.
function follows(previous, item) {
  return previous?.kind === 'message' && item.kind === 'message' &&
    item.authorId === previous.authorId && !item.reply && !item.forwarded &&
    !item.attachment && !previous.attachment && dayLabel(item.createdAt) === dayLabel(previous.createdAt) &&
    Date.parse(item.createdAt) - Date.parse(previous.createdAt) < 180000;
}

function Entry({ item, continuation, roomKey, me, author, group, action, patch, writable, phone, refresh }) {
  const color = useMemberColor(item.authorId);
  const quoted = useMemberColor(item.reply?.authorId);
  const [open, setOpen] = useState(false);
  const own = item.authorId === me;
  const link = phone && item.kind === 'message' && !item.attachment && chatLink(item.text);
  const showAuthor = !own && !continuation && item.kind !== 'assignment' && (group || !phone);
  const touch = useRef(null);
  const body = useRef(null);
  const cancelPress = () => {
    if (touch.current) delete touch.current.el.dataset.holding;
    touch.current = null;
  };
  const reply = useEffectEvent(() => action('reply', item));
  useEffect(() => {
    if (!writable) return;
    const el = body.current;
    // React delegates touch events passively. Suppress the synthesized click
    // before opening the menu so a finger lift cannot send a reaction.
    const finish = e => {
      const start = touch.current;
      cancelPress();
      if (!start || !e.changedTouches.length) return;
      const { clientX, clientY } = e.changedTouches[0];
      if (Math.abs(clientY - start.y) >= 17) return;
      const swipe = clientX - start.x > 58;
      if (!swipe && (start.moved || performance.now() - start.at < 480)) return;
      if (e.cancelable) e.preventDefault();
      if (swipe) reply();
      else setOpen(true);
    };
    el.addEventListener('touchend', finish, { passive: false });
    return () => el.removeEventListener('touchend', finish);
  }, [writable]);
  const gesture = writable ? {
    onTouchStart(e) {
      cancelPress();
      if (e.touches.length !== 1 || e.target.closest('a,button,video,audio,input,textarea')) return;
      const { clientX: x, clientY: y } = e.touches[0];
      touch.current = { x, y, el: e.currentTarget, at: performance.now() };
      e.currentTarget.dataset.holding = 'true';
    },
    onTouchMove(e) {
      if (!touch.current) return;
      const { x, y } = touch.current;
      if (e.touches.length !== 1 || Math.abs(e.touches[0].clientY - y) > 17) return cancelPress();
      if (Math.abs(e.touches[0].clientX - x) > 9) {
        touch.current.moved = true;
        delete e.currentTarget.dataset.holding;
      }
    },
    onTouchCancel: cancelPress,
  } : {};
  async function update(values) {
    try { await patch(item, values); } catch (error) { action('error', failureText(error)); }
  }
  return <article className="tc-entry" style={!own ? color : undefined}
    data-continuation={continuation} data-group={group} data-own={own} data-kind={item.kind}>
    {showAuthor && <ProfileButton member={author} action={action} avatar>
      <Avatar id={item.authorId} name={item.author} />
    </ProfileButton>}
    <div ref={body} className="tc-body" data-gestures={writable} {...gesture}>
      {!own && !showAuthor && <span className="tc-sr-only">{item.author}</span>}
      {showAuthor && <ProfileButton member={author} action={action}>
        <strong className="tc-author">{item.author}</strong>
      </ProfileButton>}
      {item.forwarded && <span className="tc-forwarded"><Forward size={14} />Forwarded</span>}
      {item.reply && <blockquote style={group ? quoted : undefined}>{item.reply.author && <strong>{item.reply.author}</strong>}{item.reply.text}</blockquote>}
      {item.task ? <TaskCard item={item} action={action} writable={writable} refresh={refresh} /> :
        item.meeting ? <MeetingCard message={item} onCancel={writable && own ? () => patch(item, { cancelled: true }) : undefined} /> :
        item.poll ? <PollCard item={item} own={own} writable={writable} onUpdate={values => patch(item, values)} /> :
        item.kind === 'sticker' ? <Sticker label={item.text} /> :
        item.kind === 'contact' ? <ContactCard member={item.contact} me={me} action={action} /> :
        item.kind === 'assignment' ? <div className="tc-assignment"><UserCheck size={16} />{item.text}</div> : <>
          {item.attachment && <Attachment item={item} roomKey={roomKey} />}
          {item.text && <MessageContent text={item.text} link={link} />}
        </>}
      <div className="tc-by">
        {item.pinned && <span className="tc-pin"><Pin size={12} />Pinned</span>}
        {item.starred && <Star size={13} fill="currentColor" aria-label="Starred" />}
        {item.editedAt && <span>Edited</span>}
        <time dateTime={item.createdAt} title={new Date(item.createdAt).toLocaleString()}>{time.format(new Date(item.createdAt))}</time>
        {own && typeof item.seen === 'boolean' && <span className="tc-seen" role="img"
          aria-label={item.seen ? 'Read' : 'Sent'} title={item.seen ? 'Read' : 'Sent'}>
          {item.seen ? <CheckCheck size={17} /> : <Check size={15} />}</span>}
        {phone && writable && <button type="button" className="tc-message-menu" aria-label="Message actions"
          aria-haspopup="dialog" onClick={() => setOpen(true)} />}
      </div>
      {!!item.reactions.length && <div className="tc-emotes">{item.reactions.map(({ emoji, count, mine }) =>
        <button key={emoji} disabled={!writable} aria-pressed={mine} onClick={() => update({ reaction: emoji })}>
          {emoji} {count}
        </button>)}</div>}
    </div>
    {writable && link && <button type="button" aria-label="Forward message" aria-haspopup="dialog" className="tc-link-forward"
      onClick={() => action('forward', item)}><Forward size={18} fill="currentColor" /></button>}
    {writable && !phone && <div className="tc-entry-tools">
      <button className="tc-icon" type="button" aria-label="Message actions" aria-haspopup="dialog"
        title="Message actions" onClick={() => setOpen(true)}><Ellipsis size={18} /></button>
      <button className="tc-icon tc-quick-reply" type="button" aria-label="Reply" title="Reply"
        onClick={() => action('reply', item)}><Reply size={17} /></button>
    </div>}
    {open && <Actions item={item} own={own} close={() => setOpen(false)} action={action} update={update} />}
  </article>;
}

function Empty({ room, q, filter }) {
  const Icon = q ? Search : filter === 'meetings' ? CalendarDays : filter ? Pin :
    room.kind === 'dm' ? LockKeyhole : room.kind === 'project' ? Folder : Hash;
  const copy = {
    dm: ['Private conversation', 'Only you and ' + room.title + ' can read these messages.'],
    project: ['Discuss the project', 'Share a brief or schedule a review. Everyone with Projects and Team chat access can follow along.'],
    channel: ['Start the conversation', 'Post a studio update, ask a question or schedule your next team meeting.'],
  };
  if (room.cleared) copy[room.kind] = ['Chat deleted for you', 'Send a message to start fresh. Your previous history stays hidden.'];
  const [title, body] = q ? ['No matching messages', 'Try a shorter phrase.'] :
    filter === 'starred' ? ['No starred messages', 'Star a message to save it here just for you.'] :
    filter === 'media' ? ['No shared files', 'Photos, videos, voice notes and documents will appear here.'] :
    filter === 'tasks' ? ['No tasks yet', 'Tasks assigned in this conversation will appear here.'] :
    filter === 'pinned' ? ['No pinned messages', 'Open the actions on a message and choose Pin message.'] :
    filter === 'meetings' ? ['No meetings yet', 'Meetings scheduled in this conversation will appear here.'] : copy[room.kind];
  return <div className="tc-empty"><span><Icon size={22} /></span><strong>{title}</strong><p>{body}</p></div>;
}

export default function Timeline({ view, q, filter, action, patch, writable, refresh, canRead, cursor, navigate, phone }) {
  const { room, messages, me } = view;
  const members = new Map(view.members.map(member => [member.id, member]));
  const historical = Boolean(cursor.before || cursor.after);
  // Keep the entry boundary stable when marking the latest post as read.
  const [unread] = useState(() => canRead && !historical && !q && !filter ? view.unreadStart : null);
  const [away, setAway] = useState(false);
  const panel = useRef(null);
  const stick = useRef(true);
  const marked = useRef('');
  const latest = messages.at(-1);

  useLayoutEffect(() => {
    const el = panel.current;
    if (!cursor.after && (stick.current || (!historical && latest?.authorId === me))) el.scrollTop = el.scrollHeight;
  }, [latest?.id, latest?.authorId, me, historical, cursor.after]);

  useLayoutEffect(() => {
    const el = panel.current;
    const sync = new ResizeObserver(() => {
      if (stick.current && !cursor.after) el.scrollTop = el.scrollHeight;
    });
    sync.observe(el);
    for (const row of el.children) sync.observe(row);
    return () => sync.disconnect();
  }, [latest?.id, cursor.after]);

  useEffect(() => {
    const id = latest?.id;
    if (historical || !writable || !canRead || away || !room.unread || !id || q || filter || marked.current === id) return;
    const mark = async () => {
      if (document.hidden || !panel.current?.getClientRects().length || marked.current === id) return;
      marked.current = id;
      try {
        await chatRequest('post', '/read', { data: { room: room.key, messageId: id } });
        refresh();
      } catch { marked.current = ''; }
    };
    mark();
    document.addEventListener('visibilitychange', mark);
    return () => document.removeEventListener('visibilitychange', mark);
  }, [away, canRead, historical, filter, latest?.id, q, refresh, room, writable]);

  // Keep only one server-backed page mounted, including while looking back.
  // Edits, cancellations and deletions must be reflected on older pages too.
  return <>
    {historical && <div className="tc-history">
      <button onClick={() => navigate({})}><ArrowDown size={15} />Latest messages</button>
      {view.hasNewer && latest && <button onClick={() => navigate({ after: latest.id })}>Newer messages</button>}
    </div>}
    <div className="tc-log-wrap">
      <div className="tc-log" role="log" tabIndex={0} aria-label="Messages" ref={panel}
        onScroll={e => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          setAway(!stick.current);
        }}>
        {view.hasMore && messages.length > 0 && <button className="tc-older" onClick={() => navigate({ before: messages[0].id })}>Load earlier messages</button>}
        {!messages.length && (historical ? <p className="tc-empty">No more messages here.</p> : <Empty room={room} q={q} filter={filter} />)}
        {messages.map((item, index) => <div key={item.id}>
          {(!index || dayLabel(messages[index-1].createdAt) !== dayLabel(item.createdAt)) &&
            <div className="tc-day">{dayLabel(item.createdAt)}</div>}
          {phone && unread?.id === item.id && <div className="tc-unread-divider">
            {unread.more ? 'Unread messages' : unread.count === 1 ? '1 unread message' : unread.count + ' unread messages'}
          </div>}
          <Entry continuation={!q && !filter && (!phone || unread?.id !== item.id) && follows(messages[index - 1], item)} roomKey={room.key} group={room.kind !== 'dm'} item={item} me={me} author={members.get(item.authorId)}
            action={action} patch={patch} writable={writable} phone={phone} refresh={refresh} />
        </div>)}
      </div>
      {!historical && away && <button className="tc-latest" onClick={() => { panel.current.scrollTop = panel.current.scrollHeight; }}>
        <ArrowDown size={15} /> Latest
      </button>}
    </div>
  </>;
}
