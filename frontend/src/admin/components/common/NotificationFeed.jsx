import { Link } from 'react-router-dom';
import { ArrowUpRight, CheckCheck } from 'lucide-react';
import { hasFeature, requestUpgrade } from '../../../saas/planAccess';
import { PlanBadge } from '../../../saas/PlanLock';
import StudioButton from './StudioButton';

function recordLink(link) {
  if (typeof link !== 'string' || !link.startsWith('/admin/') || link.length > 500) return null;
  try {
    const url = new URL(link, window.location.origin);
    const allowed = /^\/admin\/(?:quotations|invoices|calendar|post-production|crm|studio-projects|chats)(?:\/[a-zA-Z0-9_-]+)?$/;
    return url.origin === window.location.origin && allowed.test(url.pathname) ? url.pathname + url.search + url.hash : null;
  } catch { return null; }
}

export default function NotificationFeed({ workspace, notifications, error, hasUpdates, markingRead, markAll, close }) {
  const history = hasFeature(workspace, 'activityHistory');
  const historyPath = '/admin/activity-log';
  const unread = notifications.some(item => !item.isRead);
  return <>
    {error ? <p className="studio-empty">Activity is unavailable. Try again shortly.</p>
      : notifications.length ? <div className="studio-notification-list">
        {notifications.slice(0, history ? 6 : 20).map(item => {
          const to = recordLink(item.link) || (history ? historyPath : null);
          const content = <><span className="studio-status-dot" /><div><strong>{item.title}</strong><p>{item.description}</p></div></>;
          const className = item.isRead ? '' : 'is-unread';
          return to ? <Link key={item._id} to={to} className={className} onClick={close}>{content}</Link>
            : <article key={item._id} className={className}>{content}</article>;
        })}
      </div>
        : <p className="studio-empty">{hasUpdates ? 'No new studio activity.' : 'You’re all caught up.'}</p>}
    <div className="studio-notification-footer">
      <StudioButton type="button" variant="ghost" size="sm" icon={CheckCheck} onClick={markAll} disabled={!unread} loading={markingRead} loadingLabel="Marking notifications as read">Mark all read</StudioButton>
      {history ? <Link to={historyPath} onClick={close}>View all <ArrowUpRight size={14} /></Link>
        : <StudioButton type="button" variant="ghost" size="sm" onClick={() => { close(); requestUpgrade('activityHistory'); }}>
          History <PlanBadge feature="activityHistory" />
        </StudioButton>}
    </div>
  </>;
}
