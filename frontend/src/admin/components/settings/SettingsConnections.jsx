import { useId } from 'react';
import { ArrowUpRight, UsersRound, Webhook } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import { hasFeature } from '../../../saas/planAccess';
import { PlanBadge } from '../../../saas/PlanLock';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';
import { canAccessStudioPath } from '../../../utils/moduleAccess';
import SettingsIcon from './SettingsIcon';
import IntegrationLogo from '../integrations/IntegrationLogo';
import './settingsConnections.css';

const assistantsPath = '/admin/integrations#assistants';
const communication = [
  { to: '/admin/email', title: 'Gmail & Email', copy: 'Connect Gmail or open your studio mailbox.', brand: 'gmail' },
  { to: '/admin/whatsapp', title: 'WhatsApp Business', copy: IS_COMMERCIAL_DEPLOYMENT ? 'Check direct inbox access, manage reminders or open WhatsApp Web.' : 'Open your WhatsApp setup and client sharing tools.', brand: 'whatsapp-business' },
  { to: '/admin/calendar', title: 'Google Calendar', copy: 'Manage your connection and sync studio events.', brand: 'google-calendar', feature: 'googleCalendar' },
];
const studioServices = [
  { to: '/admin/integrations#drive', title: 'Google Drive', copy: 'Connect Drive to store encrypted recovery copies.', brand: 'drive' },
  { to: '/admin/integrations', title: 'Website enquiries', copy: 'Manage the webhook that brings website enquiries into your studio.', symbol: 'website', icon: Webhook, tone: 'violet' },
  { to: '/admin/users', title: 'Team & access', copy: 'Manage studio team accounts.', symbol: 'team', icon: UsersRound, tone: 'cyan' },
];
const assistants = [
  { to: assistantsPath, title: 'ChatGPT', copy: 'Set up OpenAI drafting for client replies, quotes and project updates.', brand: 'openai', feature: 'aiDrafting' },
  { to: assistantsPath, title: 'Claude', copy: 'Set up Anthropic drafting and review for studio messages.', brand: 'claude', feature: 'aiDrafting' },
];
const openClaw = { to: assistantsPath, title: 'OpenClaw', copy: 'Check your private assistant gateway and restricted drafting agent.', brand: 'openclaw' };

function ConnectionGroup({ title, entries, workspace }) {
  const titleId = useId();
  const rows = entries.map(({ to, title, copy, brand, symbol, icon, tone, feature }, index) => {
    const logo = brand ? <IntegrationLogo brand={brand} size={34} /> : <SettingsIcon id={symbol} icon={icon} tone={tone} size={34} />;
    const label = <strong>{title}{feature && !hasFeature(workspace, feature) && <> <PlanBadge feature={feature} /></>}</strong>;
    const arrow = <ArrowUpRight size={16} aria-hidden="true" />;
    if (!IS_COMMERCIAL_DEPLOYMENT) return <li key={title}>
      <Link className="settings-connection-row" to={to}>
        {logo}
        <span className="settings-connection-label">{label}<span>{copy}</span></span>
        {arrow}
      </Link>
    </li>;

    const descriptionId = `${titleId}-description-${index}`;
    return <tr key={title}>
      <th scope="row">
        <Link className="settings-service-link" to={to} aria-describedby={descriptionId}>{logo}{label}</Link>
      </th>
      <td id={descriptionId}>{copy}</td>
      <td>{arrow}</td>
    </tr>;
  });
  return <section className="settings-connection-group" aria-labelledby={titleId}>
    <h2 id={titleId}>{title}</h2>
    {IS_COMMERCIAL_DEPLOYMENT ? <table className="settings-connections-table" aria-labelledby={titleId}>
      <thead>
        <tr><th scope="col">Service</th><th scope="col">Description</th><th scope="col">Open</th></tr>
      </thead>
      <tbody>{rows}</tbody>
    </table> : <ul>{rows}</ul>}
  </section>;
}

export default function SettingsConnections() {
  const { user } = useAuth();
  const allowed = entries => entries.filter(({ to }) => canAccessStudioPath(user, to.split('#')[0]));
  const groups = [
    { title: 'Communication & scheduling', entries: allowed(communication) },
    { title: 'Writing assistants', entries: allowed(!IS_COMMERCIAL_DEPLOYMENT && !user?.workspace ? [...assistants, openClaw] : assistants) },
    { title: 'Workspace services', entries: allowed(studioServices) },
  ].filter(({ entries }) => entries.length);

  if (!groups.length) return <p className="settings-connection-note">Your account has no connection settings to manage.</p>;

  return <div className="settings-connection-directory">
    {groups.map(group => <ConnectionGroup key={group.title} workspace={user?.workspace} {...group} />)}
    <p className="settings-connection-note">Manage the WhatsApp, Instagram and Facebook links that clients see in Studio profile.</p>
  </div>;
}
