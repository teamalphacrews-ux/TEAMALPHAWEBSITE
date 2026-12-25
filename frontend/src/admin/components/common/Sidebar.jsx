import useRevealNavGroup from './useRevealNavGroup';
import { PlanBadge } from '../../../saas/PlanLock';
import { hasFeature, pathFeature, requestUpgrade } from '../../../saas/planAccess';
import { useEffect, useRef, useState } from "react";
import { NavLink, Link, useLocation } from "react-router-dom";
import { useAuth } from "../../../context/AuthContext";
import { useStudioIdentity } from "../../../utils/studioIdentity";
import { canAccessStudioPath, hasModuleAccess } from '../../../utils/moduleAccess';
import StudioAppIcon from "./StudioAppIcon";
import SidebarOrganizer from './SidebarOrganizer';
import { sortSidebarItems } from '../../../utils/sidebarOrder';
import { useStudioPreferences } from './StudioPreferences';
import { studioText } from '../../../utils/studioTranslations';
import WorkspaceSwitcher from '../../../saas/WorkspaceSwitcher';
import StudioProductBrand from '../../../components/StudioProductBrand';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';
import { X, LogOut, Settings, ArrowUpRight, ChevronDown, PanelLeftClose, PanelLeftOpen, Search, Headset } from "lucide-react";
import { commercialNavSections, workspaceNavTarget, workspaceIconTones as iconTones, workspacePrimaryItems as primaryItems, workspaceNavigationGroups as groups } from "./workspaceNavigation";

import { useFocusActive } from '../../focus/focusSession';
import { useSupport } from './useSupport';
import { useWorkspaceRailMotion } from './useWorkspaceRailMotion';
import WorkspaceNavIndicator from './WorkspaceNavIndicator';

const API_URL = import.meta.env.VITE_API_URL || "";
export default function Sidebar({ onClose, compact, onToggleCompact }) {
  const support = useSupport();
  const identity = useStudioIdentity();
  const { preferences } = useStudioPreferences();
  const t = text => studioText(preferences.language, text);
  const { user, token, logout } = useAuth();
  const { pathname } = useLocation();
  const [expanded, setExpanded] = useState({});
  const revealGroup = useRevealNavGroup(expanded);
  const [query, setQuery] = useState('');
  const searchTerm = compact ? '' : query.trim().toLowerCase();
  const aliases = { Quotations: 'quotes proposal', Contacts: 'clients address book', Finance: 'invoices payments expenses', Email: 'gmail mail inbox', 'Team chat': 'internal messages channels direct meetings', 'Client support': 'chat messages', 'Crew & scheduling': 'team photographers', Tasks: 'post production editing delivery', Help: 'documentation docs guides' };
  const matches = item => (item.name + ' ' + t(item.name) + ' ' + (aliases[item.name] || '')).toLowerCase().includes(searchTerm);
  const matchingPrimary = primaryItems.filter(item => canAccessStudioPath(user, item.path) && matches(item));
  const matchingGroups = groups.map(group => ({ ...group, items: group.items.filter(item => canAccessStudioPath(user, item.path) && (matches(item) || matches({ name: group.label }))) })).filter(group => group.items.length);
  const closeNavigation = () => { setQuery(''); onClose?.(); };
  const [unreadCount, setUnreadCount] = useState(0);
  const focusActive = useFocusActive();
  const hasUnreadMessages = !focusActive && preferences.notificationBadges && preferences.notificationCategories.includes('messages') && unreadCount > 0;
  const navRef = useRef(null);
  const { railRef, toggleRail } = useWorkspaceRailMotion(compact, onToggleCompact);
  useEffect(() => {
    const nav = navRef.current;
    const link = nav?.querySelector('[aria-current="page"]');
    if (!link) return;
    if (!IS_COMMERCIAL_DEPLOYMENT) {
      link.scrollIntoView({ block: 'nearest' });
      return;
    }
    const { top, bottom } = nav.getBoundingClientRect();
    const row = link.getBoundingClientRect();
    const inset = parseFloat(getComputedStyle(nav).scrollPaddingBlockStart) || 0;
    if (row.top < top + inset) nav.scrollTop += row.top - top - inset;
    else if (row.bottom > bottom - inset) nav.scrollTop += row.bottom - bottom + inset;
  }, [pathname, compact]);
  useEffect(() => {
    if (!user || !token || !hasModuleAccess(user, 'support')) return;
    const controller = new AbortController();
    const refresh = () =>
      fetch(API_URL + "/api/project-support/unread", {
        headers: { Authorization: "Bearer " + token },
        signal: controller.signal,
      })
        .then((response) => (response.ok ? response.json() : null))
        .then((data) => {
          if (data && !controller.signal.aborted)
            setUnreadCount(data.count || 0);
        })
        .catch(() => {});
    refresh();
    const poll = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const timer = setInterval(poll, 30000);
    window.addEventListener("studio-support-read", refresh);
    document.addEventListener("visibilitychange", poll);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener("studio-support-read", refresh);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [user, token]);

  const renderLink = (item) => {
    const feature = pathFeature(item.path);
    const locked = feature && !hasFeature(user?.workspace, feature);
    return (
      <NavLink
        key={item.path}
        to={workspaceNavTarget(item.path, pathname)}
        end={item.exact}
        onClick={event => {
          if (locked) { event.preventDefault(); requestUpgrade(feature); }
          closeNavigation();
        }}
        title={compact ? t(item.name) : undefined}
        aria-label={compact ? t(item.name) : undefined}
        className={({ isActive }) =>
          "studio-nav-item" + (isActive ? " is-active" : "")
        }
      >
        {IS_COMMERCIAL_DEPLOYMENT && item.path === '/admin/settings'
          ? <Settings size={18} aria-hidden="true" />
          : <StudioAppIcon icon={item.icon} tone={iconTones[item.path]} size={28} />}
        <span className="studio-nav-text" lang={preferences.language} dir="auto">{t(item.name)}</span>
        {locked && !compact && <PlanBadge feature={feature} />}
        {item.path === "/admin/chats" && hasUnreadMessages && (
          <span
            className="studio-nav-count"
            aria-label={`${unreadCount} unread messages`}
          >
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </NavLink>
    );
  };
  if (IS_COMMERCIAL_DEPLOYMENT) {
    const sections = commercialNavSections(user, t);
    const sorted = items => sortSidebarItems(items, preferences.sidebarSort, preferences.sidebarOrder, preferences.language);
    const visibleSections = sections.map(section => {
      const active = section.items.some(item => item.exact
        ? pathname === workspaceNavTarget(item.path, pathname)
        : pathname === item.path || pathname.startsWith(item.path + '/'));
      const override = expanded[section.id];
      const open = override?.pathname === pathname ? override.open : active || Boolean(override?.open);
      const items = sorted(section.items).filter(item => matches(item) || matches(section));
      return { ...section, active, open, items };
    }).filter(section => section.items.length);
    const showSettings = canAccessStudioPath(user, '/admin/settings') && matches({ name: 'Settings' });
    const showHelp = matches({ name: 'Help' }) || (support.enabled && matches({ name: 'Help & Support tickets articles' }));
    const showOrganize = !searchTerm || matches({ name: 'Organize sidebar reorder sort navigation menu' });
    const utilityLinks = <>
      {showSettings && renderLink({ name: 'Settings', path: '/admin/settings', icon: Settings })}
      {showOrganize &&
        <SidebarOrganizer sections={sections} label={t('Organize')} />}
      {showHelp && (support.enabled
        ? <button type="button" className="studio-nav-item" title="Help & Support"
          aria-label="Help & Support" aria-haspopup="dialog" onClick={event => { event.currentTarget.focus({ preventScroll: true }); support.open(); }}>
          <Headset size={17} aria-hidden="true" /><span className="studio-nav-text">{searchTerm ? 'Help & Support' : t('Help')}</span></button>
        : <Link to="/studio-os/docs" className="studio-nav-item" title={compact ? t('Help') : undefined} onClick={closeNavigation} aria-label={t('Help')}>
        <Headset size={17} aria-hidden="true" /><span className="studio-nav-text">{t('Help')}</span></Link>)}
    </>;
    return <aside ref={railRef} className="studio-sidebar sx-desk-sidebar" aria-label="Studio navigation">
      <div className="sx-desk-nav-panel">
        <header className="sx-desk-brand-row">
          <Link className="sx-desk-brand" to="/admin" onClick={closeNavigation} aria-label="Studio X OS overview">
            <StudioProductBrand compact />
            <span className="sx-desk-brand-name"><strong>Studio X OS</strong><small>{user?.workspace?.name || identity.name}</small></span>
          </Link>
          {onToggleCompact ? <button type="button" className="sx-desk-rail-toggle" onClick={toggleRail}
            aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!compact} title={compact ? 'Expand sidebar' : 'Collapse sidebar'}>
            {compact ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
          </button> : <button type="button" className="sx-desk-rail-toggle" onClick={onClose} aria-label="Close navigation"><X size={16} /></button>}
        </header>
        {!compact && <label className="sx-desk-filter"><Search size={16} aria-hidden="true" />
          <input type="search" aria-label="Find a workspace page" placeholder="Find a page…" value={query} onChange={event => setQuery(event.target.value)} />
        </label>}
        <nav ref={navRef} className="studio-nav sx-desk-nav" aria-label="Workspace pages">
          <WorkspaceNavIndicator navRef={navRef} selection={[
            pathname, compact, searchTerm, preferences.language, visibleSections.map(section => [section.id, section.open, section.items.map(item => item.path)]),
          ].join('|')} />
          {visibleSections.map(({ id, label, icon, items, active, open }) => {
            const GroupIcon = icon;
            return <section className="sx-desk-nav-group" data-current={active || undefined} key={id} aria-label={label}>
              {(id === 'workspace' || searchTerm) ? <><h2 lang={preferences.language} dir="auto">{label}</h2>{items.map(renderLink)}</> : <>
                <button type="button" className={'studio-nav-item sx-desk-more' + (active && !open ? ' has-current' : '')}
                  onClick={event => {
                    revealGroup(event.currentTarget);
                    setExpanded(current => ({ ...current, [id]: { pathname, open: !open } }));
                  }}
                  aria-expanded={open} aria-controls={'sx-sidebar-' + id} aria-label={label} title={compact ? label : undefined}>
                  <GroupIcon size={17} aria-hidden="true" /><span className="studio-nav-text" lang={preferences.language} dir="auto">{label}</span>
                  {id === 'communication' && hasUnreadMessages && !open &&
                    <span className="studio-group-unread" aria-label={`${unreadCount} unread support messages`} />}
                  <ChevronDown size={14} className="sx-desk-expand-icon" aria-hidden="true" />
                </button>
                <div className="sx-desk-group-pages" id={'sx-sidebar-' + id} hidden={!open}>
                  {items.map(renderLink)}
                </div>
              </>}
            </section>;
          })}
          {!visibleSections.length && !showSettings && !showHelp && !showOrganize && <p role="status" className="studio-menu-empty">No matching pages.</p>}
          {searchTerm && utilityLinks}
        </nav>
        {!searchTerm && <div className="sx-desk-nav-foot">
          {utilityLinks}
        </div>}
      </div>
      <div className="sx-desk-account-panel">
        {user?.isPreview && <p className="sx-desk-preview-note">Sample workspace</p>}
        {user?.workspace && <WorkspaceSwitcher compact={compact} onNavigate={closeNavigation} />}
        <div className="sx-desk-account-actions">
          <Link to="/" onClick={closeNavigation} title={t('View website')} aria-label={t('View website')}><span>{t('View website')}</span><ArrowUpRight size={15} /></Link>
          <button type="button" onClick={logout} title={t('Sign out')} aria-label={t('Sign out')}><LogOut size={16} /></button>
        </div>
      </div>
    </aside>;
  }
  return (
    <aside className="studio-sidebar" aria-label="Studio navigation">
      <div className="studio-brand-row">
        {user?.workspace ? <WorkspaceSwitcher compact={compact} onNavigate={onClose} /> : <Link
          to="/admin"
          className="studio-brand studio-x-brand"
          onClick={closeNavigation}
          aria-label={`${identity.name} — Studio X OS home`}
          title={compact ? identity.name : undefined}
        >
          <StudioProductBrand />
          <small>{identity.name}</small>
        </Link>}
        {onToggleCompact && <button
          type="button"
          className="studio-sidebar-resize"
          onClick={onToggleCompact}
          aria-label={compact ? "Expand sidebar" : "Collapse sidebar"}
          title={compact ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!compact}
        >
          {compact ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
        </button>}
        <button
          type="button"
          className="studio-nav-close"
          onClick={onClose}
          aria-label="Close navigation"
        >
          <X size={18} />
        </button>
      </div>
      {!compact && <label className="studio-menu-search"><Search size={17} aria-hidden="true" /><input type="search" aria-label="Find a workspace page" placeholder="Find a page…" value={query} onChange={event => setQuery(event.target.value)} />{query && <button type="button" aria-label="Clear menu search" onClick={() => setQuery('')}><X size={16} /></button>}</label>}
      <nav ref={navRef} className="studio-nav" aria-label="Workspace pages">
        {matchingPrimary.length > 0 && <div className="studio-nav-section-label" lang={preferences.language} dir="auto">{t('Workspace')}</div>}
        <div className="studio-nav-primary">{matchingPrimary.map(renderLink)}</div>
        {!matchingPrimary.length && !matchingGroups.length && !matches({ name: "Settings" }) && <p className="studio-menu-empty" role="status">No pages found. Try “calendar” or “settings”.</p>}
        {searchTerm && matches({ name: 'Settings' }) && renderLink({ name: 'Settings', path: '/admin/settings', icon: Settings })}
        {matchingGroups.map((group) => {
          const containsCurrentPage = group.items.some(
            (item) =>
              pathname === item.path || pathname.startsWith(item.path + "/"),
          );
          // Opening a deep link should reveal its section, even after a previous
          // page's section was collapsed. Manual collapsing still works here.
          const override = expanded[group.id];
          const isExpanded = searchTerm ? true : override?.pathname === pathname
            ? override.open
            : containsCurrentPage || (override?.open ?? false);
          const GroupIcon = group.icon;
          return (
            <section className="studio-nav-group" key={group.id}>
              <button
                type="button"
                className={
                  "studio-nav-group-toggle" +
                  (containsCurrentPage ? " has-current-page" : "")
                }
                aria-expanded={isExpanded}
                aria-label={t(group.label)}
                title={compact ? t(group.label) : undefined}
                aria-controls={`studio-nav-${group.id}`}
                onClick={() =>
                  setExpanded((current) => ({
                    ...current,
                    [group.id]: { open: !isExpanded, pathname },
                  }))
                }
              >
                <GroupIcon className="studio-nav-group-icon" size={18} aria-hidden="true" />
                <span className="studio-nav-text" lang={preferences.language} dir="auto">{t(group.label)}</span>
                {group.id === "communication" && hasUnreadMessages && !isExpanded && <span className="studio-group-unread" aria-label={`${unreadCount} unread support messages`} />}
                <ChevronDown className="studio-nav-chevron" size={14} aria-hidden="true" />
              </button>
              <div id={`studio-nav-${group.id}`} hidden={!isExpanded}>
                {group.items.map(renderLink)}
              </div>
            </section>
          );
        })}
      </nav>
      <div className="studio-sidebar-bottom">
        <div className="studio-sidebar-utilities">
          {canAccessStudioPath(user, "/admin/settings") && renderLink({ name: "Settings", path: "/admin/settings", icon: Settings })}
          <Link to="/" onClick={onClose} className="studio-website-shortcut" aria-label={t('View website')} title={t('View website')}><ArrowUpRight size={18} /></Link>
        </div>
        <div className="studio-sidebar-profile">
          <Link to={canAccessStudioPath(user, "/admin/settings") ? "/admin/settings?section=workspace" : "/admin"} onClick={onClose} className="studio-avatar" aria-label="Your workspace preferences" title="Your workspace preferences">
            {user?.firstName?.[0] || "A"}
            {user?.lastName?.[0] || ""}
          </Link>
          <div className="studio-sidebar-user-copy">
            <strong>
              {user?.firstName || "Studio"} {user?.lastName || ""}
            </strong>
            <small>Administrator</small>
          </div>
          <button
            type="button"
            aria-label={t('Sign out')}
            title={t('Sign out')}
            onClick={logout}
          >
            <LogOut size={17} />
          </button>
        </div>
      </div>
    </aside>
  );
}
