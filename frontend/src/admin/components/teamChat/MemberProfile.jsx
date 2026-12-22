import { CalendarDays, MessageCircle, UserRound } from 'lucide-react';
import { roleLabel, safeDate } from '../../../saas/workspaceValues';
import StudioButton from '../common/StudioButton';
import { OperationsModal } from '../operations/OperationsUI';
import { Avatar } from './ChatDialogs';
import './profile.css';

export function MemberProfile({ view, memberId, close, choose }) {
  // Resolve the current directory on each render so role and access changes
  // are reflected even while the profile is open.
  const member = view.members.find(m => m.id === memberId);
  const self = memberId === view.me;
  const dm = 'dm_' + memberId;
  const inChat = view.room?.key === dm;
  return <OperationsModal title={self ? 'Your profile' : 'Member profile'} className="tc-sheet" onClose={close}
    footer={member && !self && <StudioButton variant="primary" icon={MessageCircle} fullWidth
      onClick={() => inChat ? close() : choose(dm)}>{inChat ? 'Back to chat' : 'Message'}</StudioButton>}>
    {member ? <div className="tc-profile">
      <Avatar id={member.id} name={member.name} />
      <strong dir="auto">{member.name}</strong>
      <dl>
        <div>
          <dt><UserRound size={17} aria-hidden="true" />Workspace role</dt>
          <dd>{roleLabel(member.role)}</dd>
        </div>
        {member.joinedAt && <div>
          <dt><CalendarDays size={17} aria-hidden="true" />Joined studio</dt>
          <dd>{safeDate(member.joinedAt)}</dd>
        </div>}
      </dl>
    </div> : <p role="status">This teammate is no longer available.</p>}
  </OperationsModal>;
}
