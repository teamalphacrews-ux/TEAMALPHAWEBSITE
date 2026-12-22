import { ArrowUpRight, MessagesSquare } from 'lucide-react';
import { Link } from 'react-router-dom';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';
import { workspaceId } from '../../../saas/workspaceValues';
import { hasModuleAccess } from '../../../utils/moduleAccess';
import { isWorkspaceAccountFrozen, isWorkspaceSubscriptionReadOnly } from '../../../utils/workspaceActions';
import { useWorkspaceData } from '../operations/workspaceData';

function ChatSummary({ projectId }) {
  const { data: [summary], error, loading } = useWorkspaceData(['/api/team-chat/projects/' + projectId]);
  const names = summary?.assignees?.map(person => person.name).filter(Boolean) ?? [];
  let caption = 'Discuss this project with your team.';
  if (error) caption = 'Assignments unavailable. Open the discussion.';
  else if (!loading && names.length) {
    const others = names.length > 2 ? ' and ' + (names.length - 2) + ' more' : '';
    caption = 'Assigned to ' + names.slice(0, 2).join(', ') + others;
  } else if (!loading && summary?.canAssign) caption = 'Assign this project and discuss next steps.';

  return <Link className="sx-project-team-chat" to={'/admin/team-chat?project=' + projectId}>
    <MessagesSquare size={19} aria-hidden="true" />
    <span><strong>Team chat</strong><small>{caption}</small></span>
    <ArrowUpRight size={17} aria-hidden="true" />
  </Link>;
}

export default function ProjectTeamChat({ project, user }) {
  const studio = workspaceId(user?.workspace);
  const member = workspaceId(user);
  const projectId = workspaceId(project);
  if (!IS_COMMERCIAL_DEPLOYMENT || project?.status === 'Archived' || !studio || !member || !/^[a-f0-9]{24}$/i.test(projectId) ||
      user.role !== 'admin' || user.isPreview || user.workspace.setupRequired ||
      user.workspace.state !== 'active' || isWorkspaceAccountFrozen(user) || isWorkspaceSubscriptionReadOnly(user.workspace) ||
      !hasModuleAccess(user, 'projects') || !hasModuleAccess(user, 'teamChat')) return null;

  // Never reuse the previous project's assignees across a record or account change.
  return <ChatSummary key={studio + '/' + member + '/' + projectId} projectId={projectId} />;
}
