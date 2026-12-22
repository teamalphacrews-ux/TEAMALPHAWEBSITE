import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Check, Link2, MapPin, MessageCircle } from 'lucide-react';
import { OperationsModal } from '../operations/OperationsUI';
import StudioButton from '../common/StudioButton';
import { MessageText } from './MessageTools';
import { Avatar } from './ChatDialogs';
import { failureText } from './chatData';

const stickers = new Map([
  ['Love it', ['😍', '#fcacc6']], ['Great shot', ['📸', '#ffd674']], ['On my way', ['🛵', '#a5e5ff']],
  ['Thank you', ['🙏', '#d9baff']], ['All set', ['👌', '#a2ebcd']], ['Let’s go', ['🚀', '#ffb384']],
  ['Looks good', ['🤩', '#fdda76']], ['It’s a wrap', ['🎬', '#c0cfff']], ['Nice work', ['🙌', '#a9eadc']],
]);

export function Sticker({ label }) {
  const [symbol, tint] = stickers.get(label) || ['⭐', '#ffd674'];
  return <span className="tc-sticker" style={{ '--sticker-color': tint }}>
    <span aria-hidden="true">{symbol}</span><strong>{label}</strong>
  </span>;
}

// Both the photo and the name lead to the same profile. Keep just the name
// in the tab order to avoid a duplicate stop for every message.
export function ProfileButton({ member, action, avatar = false, children }) {
  if (!member) return children;
  return <button type="button" aria-haspopup="dialog" aria-label={'View profile for ' + member.name}
    className={avatar ? 'tc-profile-avatar' : 'tc-profile-name'} tabIndex={avatar ? -1 : undefined}
    onClick={() => action('profile', { id: member.id })}>{children}</button>;
}

export function ContactCard({ member, me, action }) {
  return <div className="tc-contact">
    {member ? <>
      <ProfileButton member={member} action={action} avatar><Avatar id={member.id} name={member.name} /></ProfileButton>
      <div><ProfileButton member={member} action={action}><strong>{member.name}</strong></ProfileButton>
        {member.id === me ? <p>You</p> :
          <Link to={'/admin/team-chat?room=dm_' + member.id}><MessageCircle size={15} />Message</Link>}
      </div>
    </> : 'This teammate is no longer available.'}
  </div>;
}

export function MessageContent({ text, link }) {
  if (link) return <a className="tc-link-card" href={link.href} target="_blank" rel="noopener noreferrer" dir="ltr">
    <span aria-hidden="true">{link.studio ? <img src="/assets/studio-x-os/symbol-color-144-20261108.webp"
      width="48" height="48" alt="" /> : <Link2 size={27} />}</span>
    <span><strong>{text}</strong><small><Link2 size={14} />{link.host}</small></span>
  </a>;
  if (!isLocation(text)) return <MessageText text={text} />;
  const coordinates = text.split('=')[1];
  return <a className="tc-location" href={'https://maps.google.com/?q=' + coordinates}
    target="_blank" rel="noopener noreferrer">
    <MapPin size={22} /><span><strong>Open in Maps</strong><small>{coordinates.replace(',', ', ')}</small></span>
    <ArrowUpRight size={16} />
  </a>;
}
const isLocation = text => /^Location · https:\/\/maps\.google\.com\/\?q=-?\d{1,2}\.\d{5},-?\d{1,3}\.\d{5}$/.test(text);

export function CardDialog({ type, view, send, close }) {
  const [selected, choose] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sticker = type === 'sticker';
  const valid = sticker ? stickers.has(selected) : view.members.some(m => m.id === selected);
  async function submit() {
    if (!valid || busy) return;
    setBusy(true);
    try {
      await send(sticker ? { sticker: selected } : { teammateId: selected });
      close();
    } catch (err) { setError(failureText(err)); }
    finally { setBusy(false); }
  }
  return <OperationsModal className="tc-sheet" title={sticker ? 'Studio stickers' : 'Share a teammate'} onClose={close}
    description={sticker ? 'Send to ' + view.room.title : 'Share a name and a Team chat link in ' + view.room.title + '. Phone numbers and email addresses stay private.'}
    busy={busy} footer={<>
      <StudioButton variant="ghost" onClick={close} disabled={busy}>Cancel</StudioButton>
      <StudioButton variant="primary" onClick={submit} disabled={!valid} loading={busy}>
        {sticker ? 'Send sticker' : 'Share teammate'}
      </StudioButton>
    </>}>
    {sticker ? <div className="tc-stickers">{[...stickers.keys()].map(label =>
      <button key={label} type="button" aria-pressed={selected === label} onClick={() => choose(label)} disabled={busy}>
        <Sticker label={label} />
      </button>)}</div> :
      <div className="tc-choices tc-members">{view.members.map(({ id, name }) =>
        <button key={id} type="button" aria-pressed={selected === id} onClick={() => choose(id)} disabled={busy}>
          <Avatar id={id} name={name} />{name}{id === view.me && ' (you)'}{id === selected && <Check size={18} />}
        </button>)}</div>}
    {error && <p role="alert">{error}</p>}
  </OperationsModal>;
}
