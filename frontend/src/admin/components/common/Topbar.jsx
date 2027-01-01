import { VisionAppearance } from '../../../saas/VisionAppearance';
import { canAccessStudioPath, hasFullModuleAccess } from '../../../utils/moduleAccess';
import StudioButton from './StudioButton';
import NotificationFeed from './NotificationFeed';
import StudioIcon from './StudioIcon';
import { lazy, Suspense, useState, useEffect, useLayoutEffect, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Layers3, House, Bell, Search, Settings, Menu, ArrowUpRight, X, Sun, Moon, ChevronDown, LifeBuoy, Megaphone, ChevronRight } from 'lucide-react';
import axios from 'axios';
import toast from 'react-hot-toast';
import { useAuth } from '../../../context/AuthContext';
import { IS_COMMERCIAL_DEPLOYMENT, SAAS_RELEASE_ENABLED } from '../../../saas/release';
import { workspaceGuideTarget } from '../../../utils/workspaceGuide';
import { commercialNavSections, workspacePageNames } from './workspaceNavigation';
import WorkspacePageGuide from './WorkspacePageGuide';
import { useSupport } from './useSupport';
import { OperationsLoading, OperationsModal } from '../operations/OperationsUI';
import RouteErrorBoundary from '../../../components/RouteErrorBoundary';
import StudioProductBrand from '../../../components/StudioProductBrand';
import { formatStudioDate, studioDayKey } from '../../../utils/studioTime';
import { roleLabel } from '../../../saas/workspaceValues';
import { useStudioPreferences } from './StudioPreferences';
import { useStudioIdentity } from '../../../utils/studioIdentity';
import { studioText } from '../../../utils/studioTranslations';
import { FocusClock } from '../../focus/FocusTiles';
import { isFocusActive, useFocusActive } from '../../focus/focusSession';
import { claimNotificationAlerts, collectNewNotifications, notificationAlertAllowed, notificationIsSelected, playNotificationSound, prepareNotificationAudio } from '../../../utils/studioNotifications';

const API = import.meta.env.VITE_API_URL || '';
const PlatformHelp = lazy(() => import('./PlatformHelp'));
const AdminProfileModal = lazy(() => import('./AdminProfileModal'));
const destinations = [
  ['Shoot day','/admin/shoot-day','schedule crew location checklist'],
  ['Offline drafts','/admin/offline-drafts','local drafts recover offline'],
  ...(SAAS_RELEASE_ENABLED ? [['Workspace & plan', '/admin/workspace', 'studio team subscription monthly billing members invitations']] : []),
  ["Contacts", "/admin/contacts", "clients leads address"], ["Projects", "/admin/studio-projects", "contact projects documents"], [workspacePageNames.templates, "/admin/quote-templates", "reusable proposal templates"],
  ['Overview', '/admin', 'dashboard studio summary'], ['Enquiries', '/admin/crm', 'leads crm follow-up'],
  ['Quotations', '/admin/quotations', 'proposals pricing services terms'], [workspacePageNames.data, '/admin/data', 'nas storage folders backup checks'], ['Settings', '/admin/settings', 'studio profile configuration'],
  ['Production projects', '/admin/projects', 'weddings bookings'], ['Crew & scheduling', '/admin/crew', 'photographers team assignments'],
  [IS_COMMERCIAL_DEPLOYMENT ? 'Tasks' : 'Post production', '/admin/post-production', 'post-production tasks editing delivery'], ['Calendar', '/admin/calendar', 'shoots events dates'],
  ['Invoices', '/admin/invoices', 'client billing documents'],
  ['Finance', '/admin/finance', 'invoices expenses payments'],
  [workspacePageNames.integrations, '/admin/integrations', 'webhook enquiries connect automation'],
  ['Email', '/admin/email', 'gmail inbox sent mail messages'],
  ['WhatsApp', '/admin/whatsapp', 'business inbox messages clients templates'],
  ...(IS_COMMERCIAL_DEPLOYMENT ? [[workspacePageNames['team-chat'], '/admin/team-chat', 'internal messages channels direct meetings']] : []),
  [workspacePageNames.chats, '/admin/chats', 'messages chat client project help'], ['Activity', '/admin/activity-log', 'notifications'], ['Team & access', '/admin/users', 'settings permissions users'],
];

import WorkspaceRecordSearch from './WorkspaceRecordSearch';
import QuickCreate from './QuickCreate';
import useWorkspaceMotionPresence from './useWorkspaceMotionPresence';
import { isIOSWorkspace, workspaceMotionAllowed } from './workspaceMotion';

function TopbarDialog({ title, onClose, returnFocusRef, children }) {
  const loading = <OperationsModal title={title} onClose={onClose} returnFocusRef={returnFocusRef}>
    <OperationsLoading label="Opening dialog…" />
  </OperationsModal>;
  const unavailable = () => <OperationsModal title={title} onClose={onClose} returnFocusRef={returnFocusRef}>
    <p role="alert">This dialog couldn’t open. Reload the page to try again.</p>
  </OperationsModal>;
  return <RouteErrorBoundary fallback={unavailable}><Suspense fallback={loading}>{children}</Suspense></RouteErrorBoundary>;
}

export default function Topbar({ onMenuClick, nativeNavigation, navOpen, onToggleRail, compact }) {
  const { user, token, logout, updateUser } = useAuth();
  const fullAccess = hasFullModuleAccess(user);
  const { resolvedTheme, preferences, toggleTheme, update } = useStudioPreferences();
  const t = text => studioText(preferences.language, text);
  const { identity } = useStudioIdentity();
  const location = useLocation();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [notificationError, setNotificationError] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const support = useSupport();
  const { scope, hasUpdates, markRead, hasTicketUpdates } = support.updates;
  const focusActive = useFocusActive();
  const hasReplies = support.enabled && hasTicketUpdates;
  const [help, setHelp] = useState(null);
  const notificationPresence = useWorkspaceMotionPresence(showNotifications, 150);
  const [showProfile, setShowProfile] = useState(false);
  const [markingRead, setMarkingRead] = useState(false);
  const panelRef = useRef(null);
  useLayoutEffect(() => {
    const bar = panelRef.current;
    if (!IS_COMMERCIAL_DEPLOYMENT || !bar) return;
    const root = bar.ownerDocument.documentElement;
    const syncHeight = () => root.style.setProperty('--studio-topbar-height', bar.offsetHeight + 'px');
    syncHeight();
    const observer = new ResizeObserver(syncHeight);
    observer.observe(bar, { box: 'border-box' });
    return () => {
      observer.disconnect();
      root.style.removeProperty('--studio-topbar-height');
    };
  }, []);
  useLayoutEffect(() => {
    if (!panelRef.current || isIOSWorkspace() || !workspaceMotionAllowed()) return;
    const controls = panelRef.current.querySelectorAll('.sx-desk-mobile-mark,.studio-record-search-trigger,.sx-desk-date,.studio-quick-create > button,.vision-appearance,.vision-mobile-mode,.vision-settings,.studio-notification-button,.studio-profile-button,.sx-page-guide-trigger');
    const players = [...controls].filter(control => control.offsetHeight).map((control, index) => control.animate([
      { opacity: 0, transform: 'translateY(-10px)' }, { opacity: 1, transform: 'none' },
    ], { duration: 550, delay: 100 + index * 40, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'backwards' }));
    return () => players.forEach(player => player.cancel());
  }, []);
  const searchInputRef = useRef(null);
  const notificationButtonRef = useRef(null);
  const notificationPreferences = useRef(preferences), studioZone = useRef(identity?.timezone);
  const notificationLogout = useRef(logout);
  const accountId = user?._id || user?.id || user?.email || 'current';
  const searchShortcut = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K';
  const active = destinations.find(item => item[1] !== '/admin' && (item[1] === location.pathname || location.pathname.startsWith(item[1] + '/')))?.[0] || ({ '/admin/templates': workspacePageNames.templates, '/admin/subscription': 'Subscription', '/admin/account': 'Account' }[location.pathname] || 'Overview');
  const activeGroup = IS_COMMERCIAL_DEPLOYMENT && commercialNavSections(user, t).find(group =>
    group.items.some(item => location.pathname === item.path || (item.path !== '/admin' && location.pathname.startsWith(item.path + '/'))));
  useLayoutEffect(() => {
    if (!IS_COMMERCIAL_DEPLOYMENT) return;
    const header = panelRef.current;
    // Only the wide navigation bar changes its surface on scroll.
    const wide = window.matchMedia('(min-width: 1101px)');
    const sync = () => header?.toggleAttribute('data-pinned', window.scrollY > 8);
    const listen = () => {
      if (wide.matches) {
        sync();
        window.addEventListener('scroll', sync, { passive: true });
      } else {
        window.removeEventListener('scroll', sync);
        header?.removeAttribute('data-pinned');
      }
    };
    listen();
    wide.addEventListener('change', listen);
    return () => {
      wide.removeEventListener('change', listen);
      window.removeEventListener('scroll', sync);
    };
  }, []);
  const mode = preferences.theme === 'system' ? resolvedTheme : preferences.theme;
  const ModeIcon = mode === 'light' ? Sun : mode === 'dark' ? Moon : Layers3;
  const nextMode = mode === 'light' ? 'dark' : mode === 'dark' ? 'vision' : 'light';
  const modeLabel = { light: 'Day', dark: 'Dark', vision: 'Default' };
  const now = new Date();
  const guide = IS_COMMERCIAL_DEPLOYMENT && canAccessStudioPath(user, location.pathname) && workspaceGuideTarget(location.pathname, location.search, IS_COMMERCIAL_DEPLOYMENT);
  const compactTitle = active === 'Subscription' ? 'Plan' : active === 'Crew & scheduling' ? 'Crew' : active;
  const pageTitle = <strong lang={preferences.language} dir="auto"><span className="studio-topbar-full-title">{t(active)}</span><span className="studio-topbar-phone-title">{t(compactTitle)}</span></strong>;
  useEffect(() => { notificationPreferences.current = preferences; studioZone.current = identity?.timezone; }, [preferences, identity?.timezone]);
  useEffect(() => { notificationLogout.current = logout; }, [logout]);
  useEffect(() => {
    if (!preferences.notificationSound) return;
    const unlock = event => { if (event.isTrusted) prepareNotificationAudio(); };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock);
    return () => { window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); };
  }, [preferences.notificationSound]);
  useEffect(() => {
    const searchShortcut = event => {
      if (event.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !document.querySelector('.studio-record-search-trigger')) {
        event.preventDefault();
        setSearchOpen(true);
        setShowNotifications(false);
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', searchShortcut);
    return () => window.removeEventListener('keydown', searchShortcut);
  }, []);
  useEffect(() => {
    if (focusActive) toast.dismiss('studio-new-activity:' + accountId);
    if (!fullAccess) return;
    const controller = new AbortController();
    // Start a new baseline after focus, avoiding replay from delayed polls.
    let seen = null, fetching = false;
    const fetchNotifications = async () => {
      if (fetching || !token) return;
      fetching = true;
      try {
        const result = await axios.get(API + '/api/notifications', { headers: { Authorization: 'Bearer ' + token }, signal: controller.signal });
        if (controller.signal.aborted) return;
        const rows = Array.isArray(result.data) ? result.data : [];
        const batch = collectNewNotifications(rows, seen); seen = batch.seen;
        setNotifications(rows);
        setNotificationError(false);
        // Initial snapshots and muted/hidden-tab activity are never replayed later.
        if (focusActive || isFocusActive() || !batch.fresh.length || document.visibilityState !== 'visible') return;
        const selected = batch.fresh.filter(item => notificationAlertAllowed(item, notificationPreferences.current, new Date(), studioZone.current));
        if (!selected.length) return;
        const claimed = await claimNotificationAlerts(accountId, selected);
        if (controller.signal.aborted || isFocusActive() || document.visibilityState !== 'visible') return;
        const prefs = notificationPreferences.current;
        const alerts = claimed.filter(item => notificationAlertAllowed(item, prefs, new Date(), studioZone.current));
        if (!alerts.length) return;
        if (prefs.notificationToasts !== false) toast(alerts.length === 1 ? alerts[0].title || 'New studio activity' : `${alerts.length} new studio notifications`, { id: 'studio-new-activity:' + accountId, icon: <Bell size={18} />, duration: 6000 });
        if (prefs.notificationSound === true) playNotificationSound(prefs.notificationTone, prefs.notificationVolume);
      } catch (error) {
        if (axios.isCancel(error)) return;
        if (error.response?.status === 401) notificationLogout.current();
        setNotificationError(true);
      } finally { fetching = false; }
    };
    fetchNotifications();
    const timer = setInterval(fetchNotifications, 60000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [token, accountId, fullAccess, focusActive]);
  useEffect(() => {
    const close = event => { if (!panelRef.current?.contains(event.target)) { setSearchOpen(false); setShowNotifications(false); } };
    const escape = event => { if (event.key === 'Escape') {
      if (document.activeElement?.closest('.studio-notification-panel')) notificationButtonRef.current?.focus();
      else if (document.activeElement?.closest('.studio-search-results')) searchInputRef.current?.focus();
      setSearchOpen(false); setShowNotifications(false);
    } };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', escape); };
  }, []);
  const markAll = async () => {
    if (markingRead) return;
    setMarkingRead(true);
    try {
      await axios.post(API + '/api/notifications/mark-all-read', {}, { headers: { Authorization: 'Bearer ' + localStorage.getItem('token') } });
      setNotifications(current => current.map(item => ({ ...item, isRead: true })));
    } catch { toast.error('Could not mark notifications as read.'); }
    finally { setMarkingRead(false); }
  };
  const closeNotifications = () => { setShowNotifications(false); notificationButtonRef.current?.focus(); };
  const badgeUnread = !focusActive && fullAccess && preferences.notificationBadges !== false ? notifications.filter(item => !item.isRead && notificationIsSelected(item, preferences)).length : 0;
  const showUpdateBadge = !focusActive && (hasUpdates || hasReplies) && preferences.notificationBadges !== false;
  const openHelp = section => {
    closeNotifications();
    if (support.enabled && section !== 'bulletins') support.open({ tab: section });
    else setHelp({ section, scope });
  };
  const matches = destinations.filter(item => canAccessStudioPath(user, item[1]) && (item[0] + ' ' + t(item[0]) + ' ' + item[2]).toLowerCase().includes(query.toLowerCase()));
  return <>
    <header className="studio-topbar" ref={panelRef}>
      {IS_COMMERCIAL_DEPLOYMENT && <div className="vision-route">
        <nav aria-label="Breadcrumb">
          <Link to="/admin" aria-label={t('Overview')}><House size={14} aria-hidden="true" /></Link>
          <span aria-hidden="true">/</span><span>{activeGroup?.label || t('Studio')}</span>
          <span aria-hidden="true">/</span><span aria-current="page">{t(active)}</span>
        </nav>
        <strong>{t(active)}</strong>
      </div>}
      {IS_COMMERCIAL_DEPLOYMENT && onToggleRail && <button type="button" className="vision-rail-button"
        aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!compact}
        aria-controls="studio-navigation-drawer" onClick={onToggleRail}><Menu size={21} aria-hidden="true" /></button>}
      <div className="studio-topbar-context">{IS_COMMERCIAL_DEPLOYMENT ? (
        nativeNavigation ? <Link to="/admin" className="sx-desk-mobile-mark" aria-label="Studio X OS overview"><StudioProductBrand compact /></Link>
          : <button type="button" className="sx-desk-mobile-mark" aria-label="Open navigation" aria-expanded={navOpen} aria-controls="studio-navigation-drawer" onClick={onMenuClick}><Menu size={20} aria-hidden="true" /></button>
      ) : <StudioButton type="button" variant="icon" className="studio-menu-button studio-icon-button" label="Open navigation" icon={Menu} aria-expanded={navOpen} aria-controls="studio-navigation-drawer" onClick={onMenuClick} />}<span className="studio-topbar-workspace" lang={preferences.language} dir="auto">{t("Workspace")}</span><span className="studio-breadcrumb-separator" aria-hidden="true">/</span>
        {guide ? <WorkspacePageGuide key={location.pathname + guide} target={guide} pageName={t(active)}>{pageTitle}</WorkspacePageGuide> : pageTitle}
      </div>
      <div className="studio-topbar-actions"><WorkspaceRecordSearch />
        {IS_COMMERCIAL_DEPLOYMENT && <time className="sx-desk-date" dateTime={studioDayKey(now, identity?.timezone)}>
          {formatStudioDate(now, { weekday: 'long', day: 'numeric', month: 'long' }, identity?.timezone)}</time>}
        <QuickCreate />
        {IS_COMMERCIAL_DEPLOYMENT ? <>
          <VisionAppearance value={mode} onChange={(theme, origin) => update({ theme }, { origin })} />
          <button className="vision-mobile-mode" type="button"
            aria-label={modeLabel[mode] + ' mode. Switch to ' + modeLabel[nextMode] + ' mode'}
            onClick={event => update({ theme: nextMode }, { origin: event.currentTarget })}>
            <ModeIcon aria-hidden="true" size={18} />
          </button>
        </> : <StudioButton type="button" variant="icon" className="studio-icon-button studio-theme-toggle" icon={resolvedTheme === 'dark' ? Sun : Moon} onClick={event => toggleTheme(event.currentTarget)} label={resolvedTheme === 'dark' ? 'Switch to Daylight mode' : 'Switch to Dark mode'} title={resolvedTheme === 'dark' ? 'Daylight mode' : 'Dark mode'} />}
        {!IS_COMMERCIAL_DEPLOYMENT && <div className="studio-global-search"><Search size={16} /><input ref={searchInputRef} aria-label={t("Find a page")} aria-controls="studio-page-results" aria-expanded={searchOpen} placeholder={t("Find a page") + "…"} value={query} onFocus={() => { setSearchOpen(true); setShowNotifications(false); }} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'ArrowDown') { e.preventDefault(); setSearchOpen(true); panelRef.current?.querySelector('.studio-search-results a')?.focus(); } if (e.key === 'Enter' && matches[0]) { navigate(matches[0][1]); setSearchOpen(false); setQuery(''); } }} /><kbd className="studio-search-shortcut" aria-hidden="true">{searchShortcut}</kbd>
          {searchOpen && <div id="studio-page-results" className="studio-search-results" onKeyDown={event => { if (!['ArrowDown','ArrowUp'].includes(event.key)) return; const links = [...event.currentTarget.querySelectorAll('a')]; const index = links.indexOf(document.activeElement); if (index < 0) return; event.preventDefault(); links[(index + (event.key === 'ArrowDown' ? 1 : links.length - 1)) % links.length]?.focus(); }}><p className="studio-search-label">{t("Find a page")}</p>{matches.length ? matches.map(item => <Link to={item[1]} key={item[1]} onClick={() => { setSearchOpen(false); setQuery(''); }}>{t(item[0])}<ArrowUpRight size={14} /></Link>) : <p className="studio-muted">No matching pages.</p>}</div>}
        </div>}
        {IS_COMMERCIAL_DEPLOYMENT && canAccessStudioPath(user, '/admin/settings') &&
          <Link className="vision-settings" to="/admin/settings?section=workspace" aria-label="Workspace appearance" title="Workspace appearance">
            <Settings size={18} aria-hidden="true" />
          </Link>}
        {focusActive ? <FocusClock/> : (fullAccess || scope) && <div className="studio-notification-wrap"><button type="button" className="studio-icon-button studio-notification-button" aria-label={'Notifications' + (badgeUnread ? ', ' + badgeUnread + ' unread' : '') + (showUpdateBadge ? ', new Studio X OS updates' : '')} aria-expanded={showNotifications} aria-controls="studio-notifications" ref={notificationButtonRef} onClick={() => { setShowNotifications(value => !value); setSearchOpen(false); }}><StudioIcon icon={Bell} size={18} />{badgeUnread > 0 ? (IS_COMMERCIAL_DEPLOYMENT ? <span className="sx-desk-badge" aria-hidden="true">{badgeUnread > 99 ? "99+" : badgeUnread}</span> : <i />) : showUpdateBadge && <span className="sx-help-dot" aria-hidden="true" />}</button>
          {notificationPresence.present && <section inert={notificationPresence.leaving} aria-hidden={notificationPresence.leaving || undefined} data-leaving={notificationPresence.leaving || undefined} className="studio-notification-panel" id="studio-notifications" aria-label="Notifications"><div className="studio-notification-heading"><h2>Notifications</h2><StudioButton type="button" variant="icon" className="studio-icon-button" label="Close notifications" icon={X} onClick={closeNotifications} /></div>
            {scope && <div className="sx-help-links">
              <button type="button" aria-haspopup="dialog" onClick={() => openHelp('bulletins')}>
                <Megaphone size={17} aria-hidden="true" /><span>Updates &amp; offers</span>{hasUpdates && <small>New</small>}<ChevronRight size={16} aria-hidden="true" />
              </button>
              {hasReplies && <button type="button" aria-haspopup="dialog" onClick={() => openHelp('tickets')}>
                <LifeBuoy size={17} aria-hidden="true" /><span>Ticket updates</span><small>New</small><ChevronRight size={16} aria-hidden="true" />
              </button>}
              <button type="button" aria-haspopup="dialog" onClick={() => openHelp(support.enabled ? 'ask' : 'report')}>
                <LifeBuoy size={17} aria-hidden="true" /><span>{support.enabled ? 'Help & Support' : 'Report an issue'}</span><ChevronRight size={16} aria-hidden="true" />
              </button>
            </div>}
            {fullAccess && <NotificationFeed workspace={user?.workspace} notifications={notifications} error={notificationError}
              hasUpdates={hasUpdates || hasReplies} markingRead={markingRead} markAll={markAll} close={closeNotifications} />}
          </section>}
        </div>}
        <span className="studio-topbar-divider" /><button type="button" className="studio-profile-button" onClick={() => setShowProfile(true)} aria-label="Edit your profile"><span className="studio-avatar">{user?.firstName?.[0] || 'A'}{user?.lastName?.[0] || ''}</span>
          {IS_COMMERCIAL_DEPLOYMENT && <><span className="sx-desk-profile-name"><strong>{[user?.firstName, user?.lastName].filter(Boolean).join(' ') || user?.name || 'Your profile'}</strong>
            <small>{roleLabel(user?.workspaceRole)}</small></span><ChevronDown className="sx-desk-profile-arrow" size={14} aria-hidden="true" /></>}
        </button>
      </div>
    </header>
    {scope && help?.scope === scope && (!support.enabled || help.section === 'bulletins') && <TopbarDialog key={scope}
      title={help.section === 'bulletins' ? 'Updates & offers' : 'Help & support'} onClose={() => setHelp(null)} returnFocusRef={notificationButtonRef}>
      <PlatformHelp updatesOnly={support.enabled} token={token} initialSection={help.section}
        markRead={markRead} onClose={() => setHelp(null)} returnFocusRef={notificationButtonRef} />
    </TopbarDialog>}
    {showProfile && <TopbarDialog title="Edit profile" onClose={() => setShowProfile(false)}>
      <AdminProfileModal profile={user} onClose={() => setShowProfile(false)} onSave={updated => { updateUser(updated); setShowProfile(false); toast.success('Profile updated'); }} />
    </TopbarDialog>}
  </>;
}
