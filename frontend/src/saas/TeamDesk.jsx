import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ChevronLeft, ChevronRight, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import StudioProductBrand from '../components/StudioProductBrand';
import { MemberPermissions } from './MemberPermissions';
import { PlanLock } from './PlanLock';
import { hasFeature } from './planAccess';
import { roleLabel, safeDate, workspaceId } from './workspaceValues';
import { directoryMatches, memberInitials, memberName, selectedMember } from './teamDirectory';
import folds from './teamFolds.svg';
import './teamDesk.css';

const roles = [['owner', 'Owner'], ['admin', 'Administrators'], ['staff', 'Team members']];

export function TeamProfile({ person, studio }) {
  return <div className="team-profile">
    <span className="team-mark" aria-hidden="true"><StudioProductBrand compact /></span>
    <div>
      <h1><span className="team-sr">Team &amp; access · </span>{person ? memberName(person) : studio}</h1>
      <p>{person?.email || studio}</p>
    </div>
  </div>;
}

function Portrait({ person }) {
  const id = workspaceId(person) || memberName(person);
  const tint = Array.from(id).reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 8, 0);
  return <span aria-hidden="true" className="team-portrait" data-tint={tint}>{memberInitials(person)}</span>;
}

function PeopleStrip({ members, current, onPick, invite }) {
  const rail = useRef(null);
  const [slots, setSlots] = useState(0);
  const count = members.length + Number(Boolean(invite));
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    const strip = rail.current.parentElement;
    // Keep both arrow gutters outside the scroller so the first and last
    // pages have the same width and never show a partial portrait.
    const size = new ResizeObserver(() => {
      const style = getComputedStyle(strip);
      const slot = parseFloat(style.getPropertyValue('--slot-min'));
      const gutter = parseFloat(style.getPropertyValue('--arrow-gutter'));
      const width = strip.clientWidth;
      setSlots(count * slot <= width - gutter ? 0 : Math.max(1, Math.floor((width - 2 * gutter) / slot)));
    });
    size.observe(strip);
    return () => size.disconnect();
  }, [count]);
  useEffect(() => {
    const list = rail.current;
    const measure = () => {
      const left = list.scrollLeft > 2;
      const right = list.scrollWidth - list.clientWidth - list.scrollLeft > 2;
      setEdges(previous => previous.left === left && previous.right === right ? previous : { left, right });
    };
    const resize = new ResizeObserver(measure);
    resize.observe(list);
    list.addEventListener('scroll', measure, { passive: true });
    measure();
    return () => {
      resize.disconnect();
      list.removeEventListener('scroll', measure);
    };
  }, [count, slots]);
  const shift = direction => rail.current.scrollBy({ left: direction * rail.current.clientWidth });
  return <section className="team-panel team-strip" aria-label="Choose a team member">
    {slots > 0 && <button type="button" disabled={!edges.left} className="team-step is-prev" aria-label="Previous people" onClick={() => shift(-1)}><ChevronLeft size={18} /></button>}
    <div className="team-rail" ref={rail} style={{ '--slots': slots || Math.max(count, 12) }}>
      {invite}
      {members.map(person => {
        const name = memberName(person);
        const label = person.firstName ? [person.firstName, person.lastName?.[0]].filter(Boolean).join(' ') : name;
        return <button type="button" key={workspaceId(person)} className="team-choice" title={name}
          aria-pressed={current === person} aria-label={'View ' + name} onClick={event => {
            onPick(workspaceId(person));
            event.currentTarget.scrollIntoView({ inline: 'nearest', block: 'nearest' });
          }}>
          <span className="team-orbit"><Portrait person={person} /></span>
          <span className="team-choice-label">{label}</span>
        </button>;
      })}
    </div>
    {slots > 0 && <button type="button" disabled={!edges.right} className="team-step is-next" aria-label="More people" onClick={() => shift(1)}><ChevronRight size={18} /></button>}
  </section>;
}

function TeamSummary({ members, refresh, refreshing, seatLimit, seatsTaken, seatUsage, onFilter }) {
  return <section className="team-panel team-summary">
    <header><h2>Studio team</h2>
      <button type="button" className="team-icon" title="Refresh" aria-label="Refresh" onClick={refresh} disabled={refreshing}><RefreshCw size={17} /></button>
    </header>
    <p>{seatUsage}</p>
    {seatLimit > 0 && <div className="team-usage" aria-hidden="true"><span style={{ width: Math.min(100, seatsTaken * 100 / seatLimit) + '%' }} /></div>}
    {roles.map(([role, label]) => {
      const group = members.filter(person => person.role === role);
      return <button type="button" className="team-breakdown" key={role} onClick={() => onFilter(role)}
        disabled={!group.length} aria-label={label + ' · ' + group.length}>
        <span>{label}</span><span className="team-faces">{group.slice(0, 3).map(person =>
          <Portrait key={workspaceId(person)} person={person} />)}</span>
        <strong>{group.length}</strong><ChevronRight aria-hidden="true" size={15} />
      </button>;
    })}
  </section>;
}

function PendingInvitations({ invitations, canManage, disabled, onReview }) {
  return <section className="team-panel team-pending">
    <header><h2>Pending invitations</h2><span>{invitations.length}</span></header>
    {invitations.length ? invitations.map(invitation => <article key={workspaceId(invitation)}>
      <strong>{invitation.email}</strong>
      <p>{roleLabel(invitation.role)} · Expires {safeDate(invitation.expiresAt)}</p>
      {canManage && <button type="button" className="team-text-action" disabled={disabled}
        aria-label={'Revoke invitation for ' + invitation.email} onClick={() => onReview({ type: 'revoke', invitation })}>Revoke</button>}
    </article>) : <p>No invitations waiting.</p>}
  </section>;
}

function MemberSpotlight({ person, workspace, editable, disabled, showDirectory }) {
  if (!person) return <section className="team-panel"><h2>Your studio team</h2><p>No team members to show.</p></section>;
  const owns = person.role === 'owner';
  return <section className="team-panel team-spotlight">
    <header>
      <Portrait person={person} />
      <div aria-live="polite" aria-atomic="true">
        <h2>{memberName(person)}</h2><p>{person.email}</p>
      </div>
      {editable ? <MemberPermissions key={workspaceId(person)} id={workspaceId(person)} name={memberName(person)}
        workspace={workspace} disabled={disabled} featured /> :
        <button className="team-primary" type="button" onClick={() => showDirectory('')}>Directory <ArrowDown size={15} /></button>}
    </header>
    <p className="team-description"><strong>{roleLabel(person.role)}</strong> at {workspace.name}.{' '}
      {owns ? 'The owner manages invitations, team roles and the studio plan.' :
        editable ? 'Choose which studio tools and records they can open.' :
          'The studio owner manages this member’s access.'}</p>
    <img className="team-folds" src={folds} alt="" width="1000" height="470" />
  </section>;
}

export function TeamDesk({ data, self, canManage, preview, busy, refreshing, refresh, seatUsage, seatsTaken, seatLimit, openInvite, onReview }) {
  const { members, workspace, role, invitations = [] } = data;
  const [picked, setPicked] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const directory = useRef(null);
  const person = selectedMember(members, picked, self);
  const results = directoryMatches(members, filter, query);
  const owner = role === 'owner';
  const disabled = preview || busy;
  const editable = member => canManage && member !== self && ['admin', 'staff'].includes(member?.role);
  const showDirectory = value => {
    setQuery('');
    setFilter(value);
    directory.current.focus({ preventScroll: true });
    directory.current.scrollIntoView({ block: 'start' });
  };
  const full = seatLimit > 0 && seatsTaken >= seatLimit;
  const locked = owner && !hasFeature(workspace, 'team');
  const invite = locked
    ? <PlanLock className="team-invite-lock" feature="team"><span className="team-add"><Plus size={26} /></span><span>Invite<span className="team-sr"> a member</span></span></PlanLock>
    : owner && <button type="button" className="team-choice team-invite" disabled={disabled || !canManage || seatsTaken >= seatLimit}
      onClick={openInvite} aria-label="Invite a member" title="Invite a member">
      <span className="team-add"><Plus size={26} strokeWidth={1.8} /></span>Invite
    </button>;
  return <>
    <PeopleStrip members={members} current={person} onPick={setPicked} invite={invite} />
    {!owner ? <p className="team-notice">Only the studio owner can invite people or change access.</p> :
      !canManage ? <p className="team-notice">Team access is read-only while your account is frozen.</p> :
        full && !locked && <p className="team-notice">All seats are taken. Pending invitations reserve a seat until accepted, cancelled or expired.</p>}
    <div className="team-highlights">
      <MemberSpotlight person={person} workspace={workspace} editable={editable(person) && !preview}
        disabled={disabled} showDirectory={showDirectory} />
      <aside className="team-side" aria-label="Team details">
        <TeamSummary {...{ members, refresh, refreshing, seatsTaken, seatLimit, seatUsage }} onFilter={showDirectory} />
        {owner && <PendingInvitations {...{ invitations, canManage, disabled, onReview }} />}
      </aside>
    </div>
    <section className="team-panel team-directory" ref={directory} tabIndex={-1} aria-label="Team directory">
      <header>
        <h2>People <span aria-live="polite">{results.length}</span></h2>
        <div className="team-filters">
          <label><Search size={17} aria-hidden="true" /><input type="search" value={query} aria-label="Search team members"
            placeholder="Search team" onChange={event => setQuery(event.target.value)} /></label>
          <select className="studio-input" aria-label="Filter by role" value={filter} onChange={event => setFilter(event.target.value)}>
            <option value="">All roles</option>
            {roles.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </div>
      </header>
      {results.map(member => {
        const name = memberName(member);
        return <article className="team-row" key={workspaceId(member)}>
          <Portrait person={member} />
          <div className="team-row-id"><h3>{name}{self === member && <small>You</small>}</h3><p>{member.email}</p></div>
          {editable(member) ? <div className="team-actions">
            <select className="studio-input saas-member-role" aria-label={'Role for ' + name} value={member.role}
              disabled={disabled} onChange={event => onReview({ type: 'role', member, role: event.target.value })}>
              <option value="admin">Administrator</option><option value="staff">Team member</option>
            </select>
            {!preview && <MemberPermissions id={workspaceId(member)} name={name} workspace={workspace} disabled={busy} />}
            <button className="team-icon team-remove" type="button" title="Remove access" aria-label={'Remove access for ' + name}
              disabled={disabled} onClick={() => onReview({ type: 'remove', member, role: 'removed' })}><Trash2 size={17} /></button>
          </div> : <span className="team-role">{roleLabel(member.role)}</span>}
        </article>;
      })}
      {!results.length && <div className="team-no-results"><p>No members match these filters.</p>
        <button className="team-text-action" type="button" onClick={() => { setQuery(''); setFilter(''); }}><X size={16} />Clear filters</button>
      </div>}
    </section>
  </>;
}
