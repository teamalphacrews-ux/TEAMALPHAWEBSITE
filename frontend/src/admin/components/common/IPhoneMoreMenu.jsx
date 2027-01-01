import { PlanEmblem } from '../../../saas/PlanEmblem';
import { PlanBadge } from '../../../saas/PlanLock';
import { hasFeature, pathFeature, requestUpgrade } from '../../../saas/planAccess';
import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { NavLink, useLocation } from 'react-router-dom';
import { ChevronDown, ChevronRight, Gauge, Headset, LockKeyhole, LogOut, PanelRight, Search, Settings, X } from 'lucide-react';
import { canAccessStudioPath } from '../../../utils/moduleAccess';
import { useAuth } from '../../../context/AuthContext';
import { useStudioIdentity } from '../../../utils/studioIdentity';
import { studioText } from '../../../utils/studioTranslations';
import WorkspaceSwitcher from '../../../saas/WorkspaceSwitcher';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';
import StudioProductBrand from '../../../components/StudioProductBrand';
import useStudioDialog from '../studio/useStudioDialog';
import { useStudioPreferences } from './StudioPreferences';
import StudioAppIcon from './StudioAppIcon';
import StudioIcon from './StudioIcon';
import SidebarOrganizer from './SidebarOrganizer';
import { moreMenuSections } from '../../../utils/sidebarOrder';
import MobileNavigation from './MobileNavigation';
import './moreMenu.css';
import MoreDial from './MoreDial';
import MoreDirectory from './MoreDirectory';
import { currentMenuCard, matchesMenuView, menuCards, menuLayout } from './moreMenuModel';
import MorePageResults from './MorePageResults';
import { formatWorkspaceDate } from '../../../utils/workspaceLocale';
import { useSupport } from './useSupport';
import { commercialNavSections, workspaceMobileTabs, workspaceNavTarget, workspacePrimaryItems as allPrimaryItems, workspaceNavigationGroups as allNavigationGroups, workspaceIconTones } from './workspaceNavigation';

// The sheet already animates away, just like the bottom dock.
const phoneRouteState = IS_COMMERCIAL_DEPLOYMENT ? { studioPhoneDock: true } : undefined;

export default function IPhoneMoreMenu({ onClose, leaving = false }) {
  const support = useSupport();
  const { user, logout } = useAuth();
  const { pathname, search } = useLocation();
  const workspacePrimaryItems = IS_COMMERCIAL_DEPLOYMENT ? [] : allPrimaryItems.filter(item => canAccessStudioPath(user, item.path));
  const workspaceNavigationGroups = IS_COMMERCIAL_DEPLOYMENT ? [] : allNavigationGroups.map(group => ({ ...group, items: group.items.filter(item => canAccessStudioPath(user, item.path)) })).filter(group => group.items.length);
  const { identity, name: studioName } = useStudioIdentity();
  const { preferences } = useStudioPreferences();
  const [groupId, setGroupId] = useState(null);
  const [selection, setSelection] = useState(null);
  const layoutKey = 'studio-more-layout:' + (user?.id || user?._id || 'guest');
  const [layout, setLayout] = useState(() => {
    try {
      const saved = IS_COMMERCIAL_DEPLOYMENT && sessionStorage.getItem(layoutKey);
      return menuLayout(saved);
    } catch { return 'directory'; }
  });
  const directory = layout === 'directory';
  const MenuLayout = directory ? MoreDirectory : MoreDial;
  const LayoutIcon = directory ? Gauge : PanelRight;
  const layoutLabel = directory ? 'Show menu dial' : 'Show right-side menu';
  const dateStyle = IS_COMMERCIAL_DEPLOYMENT && preferences.fontSizePercent >= 120 ? 'short' : 'long';
  const content = useRef(null);
  function switchLayout() {
    const next = directory ? 'dial' : 'directory';
    setLayout(next);
    if (content.current) content.current.scrollTop = 0;
    try { sessionStorage.setItem(layoutKey, next); }
    catch { /* The switch also works when session storage is unavailable. */ }
  }
  const dialogRef = useStudioDialog(onClose, { enabled: !leaving });
  // Short screens and a compact workspace can give the two docks different
  // sizes. Match their centres during the fade, using untransformed geometry
  // so reversing an in-flight close doesn't accumulate another offset.
  useLayoutEffect(() => {
    if (!IS_COMMERCIAL_DEPLOYMENT) return;
    const dialog = dialogRef.current;
    const dock = dialog?.querySelector(':scope > .studio-phone-dock');
    const workspace = document.querySelector('#sx-workspace-shell .studio-iphone-navigation > .studio-phone-dock');
    if (!dock || !workspace) return;
    const alignDocks = () => {
      const base = workspace.getBoundingClientRect();
      const box = dialog.getBoundingClientRect();
      const width = dock.offsetWidth, height = dock.offsetHeight;
      if (!width || !height || !base.width) return;
      const x = base.x + base.width / 2 - box.x - dock.offsetLeft - width / 2;
      const y = base.y + base.height / 2 - box.y - dock.offsetTop - height / 2;
      const rest = Math.max(Math.abs(x), Math.abs(y), Math.abs(base.width - width), Math.abs(base.height - height)) < 1
        ? 'none' : `translate3d(${x}px,${y}px,0) scale(${base.width / width},${base.height / height})`;
      dock.style.setProperty('--more-dock-rest', rest);
    };
    // The app shell already fixes the phone dock in its resting position.
    // Use the observer's initial measurement there, before the first paint.
    if (document.documentElement.dataset.studioNative !== 'ios') alignDocks();
    const observer = new ResizeObserver(alignDocks);
    for (const node of [dialog, dock, workspace]) observer.observe(node);
    return () => observer.disconnect();
  }, [dialogRef]);
  const t = label => studioText(preferences.language, label);
  const sections = IS_COMMERCIAL_DEPLOYMENT ? commercialNavSections(user, t) : [
    { id: 'shortcuts', label: 'Workspace shortcuts', items: workspacePrimaryItems },
    ...workspaceNavigationGroups.map(group => ({ ...group, label: group.id === 'communication' ? 'Connections' : t(group.label) })),
  ].filter(section => section.items.length);
  const phoneSections = IS_COMMERCIAL_DEPLOYMENT ? commercialNavSections(user, t, { phoneMenu: true }) : [];
  const menuSections = IS_COMMERCIAL_DEPLOYMENT
    ? moreMenuSections(phoneSections, workspaceMobileTabs(user, preferences.mobileTab))
    : [];
  const cards = menuCards(menuSections, preferences, pathname);
  const active = currentMenuCard(cards, selection);
  const canOpenSettings = canAccessStudioPath(user, '/admin/settings');
  const searchSections = canOpenSettings ? [...phoneSections, {
    id: 'preferences', name: 'Personal', label: t('Personal'),
    items: [{ name: 'Settings', icon: Settings, path: '/admin/settings' }],
  }] : phoneSections;
  const selectedGroup = workspaceNavigationGroups.find(group => group.id === groupId);
  const fullName = [user?.firstName, user?.lastName].filter(Boolean).join(' ') || user?.name || 'Your profile';
  const initials = [user?.firstName?.[0], user?.lastName?.[0]].filter(Boolean).join('') || 'ST';
  const profileTarget = canOpenSettings ? '/admin/settings?section=workspace' : '/admin';
  const params = new URLSearchParams(search);
  const renderShortcut = (item, { heading, compact, textOnly } = {}) => {
    const target = workspaceNavTarget(item.path, pathname) + (item.query || '');
    const filterMatches = matchesMenuView(item, params);
    const baseClass = heading ? 'sx-more-heading' : 'studio-more-shortcut';
    const feature = pathFeature(item.path);
    const locked = feature && !hasFeature(user?.workspace, feature);
    return (
      <NavLink key={target} to={target} state={phoneRouteState} aria-current={filterMatches ? 'page' : false} end={item.exact} data-plan-locked={locked || undefined}
        onClick={event => {
          if (locked) { event.preventDefault(); requestUpgrade(feature); }
          onClose();
        }}
        className={({ isActive }) => baseClass + (isActive && filterMatches ? ' is-active' : '')}>
        {heading ?? <>
          {!textOnly && (IS_COMMERCIAL_DEPLOYMENT ? <StudioIcon icon={compact && locked ? LockKeyhole : item.icon} size={20} decorative /> : <StudioAppIcon icon={item.icon} tone={workspaceIconTones[item.path]} size={34} />)}
          <span lang={preferences.language} dir="auto">{t(item.name)}</span>
        </>}
        {locked && <PlanBadge feature={feature} />}
      </NavLink>
    );
  };
  const groupButton = group => group && <button type="button" key={group.id} aria-expanded={groupId === group.id} aria-controls="studio-more-group-pages" onClick={() => setGroupId(current => current === group.id ? null : group.id)} className={'studio-more-group-button' + (groupId === group.id ? ' is-selected' : '')}>
    <group.icon size={18} aria-hidden="true" />
    <span>{group.id === 'communication' ? 'Connections' : t(group.label)}</span>
    <ChevronDown size={15} aria-hidden="true" />
  </button>;
  const workspaceSwitcher = user?.workspace && <div className="studio-more-workspace-switch"><WorkspaceSwitcher onNavigate={onClose} inline={IS_COMMERCIAL_DEPLOYMENT} /></div>;
  const directoryHome = IS_COMMERCIAL_DEPLOYMENT && directory && cards.length > 0;
  const accountRow = <div className="sx-more-identity">
    {IS_COMMERCIAL_DEPLOYMENT && workspaceSwitcher}
    <div className="studio-more-account">
      {!IS_COMMERCIAL_DEPLOYMENT && <NavLink to={profileTarget} onClick={onClose} className="studio-more-profile" aria-label="Your workspace preferences">
        <span className="studio-more-avatar">{initials}</span>
        <span><strong>{fullName}</strong><small>My workspace</small></span>
      </NavLink>}
      {IS_COMMERCIAL_DEPLOYMENT && <PlanEmblem planId={user?.workspace?.planId} />}
      <button type="button" className="studio-more-signout" title={t('Sign out')} onClick={() => { onClose(); logout(); }}><LogOut size={19} aria-hidden="true" /><span>{t('Sign out')}</span></button>
    </div>
  </div>;
  const settingsLink = canOpenSettings && <NavLink to="/admin/settings" state={phoneRouteState} onClick={onClose} className="studio-more-settings">{IS_COMMERCIAL_DEPLOYMENT ? <Settings size={20} aria-hidden="true" /> : <StudioAppIcon icon={Settings} tone="slate" size={28} />}<span>{t('Settings')}</span><ChevronRight size={17} aria-hidden="true" /></NavLink>;
  const supportLabel = t('Support');
  const supportLink = support.enabled
    ? <button type="button" className="studio-more-settings" aria-haspopup="dialog" aria-label={t('Help & Support')}
      onClick={event => {
        event.currentTarget.focus({ preventScroll: true });
        support.open();
      }}><Headset size={20} aria-hidden="true" /><span>{supportLabel}</span></button>
    : <NavLink to="/studio-os/docs" className="studio-more-settings" onClick={onClose}>
      <Headset size={20} aria-hidden="true" /><span>{supportLabel}</span>
    </NavLink>;

  const tools = IS_COMMERCIAL_DEPLOYMENT && (
    <nav className={directoryHome ? 'sx-dir-actions' : 'sx-more-utilities'} aria-label={t('More options')}>
      {settingsLink}
      <SidebarOrganizer sections={menuSections} sidebarSections={sections} mobile label={t('Organize')} />
      {supportLink}
    </nav>
  );

  const label = t('Find a page');
  const header = <>
    {IS_COMMERCIAL_DEPLOYMENT ? <div className="sx-more-welcome">
      <h2 id="studio-more-title" aria-label="More">
        <NavLink className="studio-more-profile" to={profileTarget} state={phoneRouteState} onClick={onClose} aria-label={fullName + ' · ' + t('My workspace')}>
          <span className="studio-more-avatar" aria-hidden="true">{initials}</span>
          <span className="sx-more-profile-copy">
            <bdi>{preferences.language === 'en' && 'Hello, '}{user?.firstName || fullName}</bdi>
            <span className="sx-more-date">
              {formatWorkspaceDate(new Date(), preferences, identity?.timezone, { weekday: dateStyle, day: 'numeric', month: dateStyle })}
            </span>
          </span>
        </NavLink>
      </h2>
    </div> : <div>
      <StudioProductBrand />
      <h2 id="studio-more-title">More</h2>
      <p>{user?.workspace?.name || studioName}</p>
    </div>}
    {IS_COMMERCIAL_DEPLOYMENT && menuSections.length > 0 &&
      <button type="button" className="studio-more-close sx-more-layout" aria-label={t(layoutLabel)}
        title={t(layoutLabel)} onClick={switchLayout}>
        <LayoutIcon size={18} aria-hidden="true" />
      </button>}
  </>;
  return createPortal(<div data-leaving={leaving || undefined} inert={leaving} aria-hidden={leaving || undefined} className={'studio-app studio-personal-workspace studio-native-phone studio-iphone-more-overlay' + (IS_COMMERCIAL_DEPLOYMENT ? ' studio-commercial-glass' : '')} data-studio-text-size={preferences.textSize} data-studio-theme={preferences.theme}>
    <button type="button" className="studio-more-scrim" aria-label="Close More menu" data-studio-dismiss-for="studio-iphone-more" onClick={onClose} tabIndex={-1} />
    <MenuDialog dialogRef={dialogRef} leaving={leaving} contentRef={content} header={header} onClose={onClose}
      finder={{ sections: searchSections, preferences, renderShortcut, label }}
      dock={<MobileNavigation appMenu menuOpen onMenuClick={onClose} onNavigate={onClose} controlsId="studio-iphone-more" />}>
      {directoryHome && accountRow}
      {IS_COMMERCIAL_DEPLOYMENT ? <MenuLayout cards={cards} active={active} onSelect={setSelection} preferences={preferences}
        renderShortcut={renderShortcut} utilities={tools} /> : <>
      <nav className="studio-more-shortcuts" aria-label="Workspace shortcuts">{workspacePrimaryItems.map(item => renderShortcut(item))}</nav>
      <div className="studio-more-categories">{workspaceNavigationGroups.filter(group => group.id !== 'studio').map(groupButton)}</div>
      {selectedGroup && groupId !== 'studio' && <nav id="studio-more-group-pages" className="studio-more-group-pages" aria-label={selectedGroup.label}>{selectedGroup.items.map(item => renderShortcut(item))}</nav>}
      <div className="studio-more-studio-tools">{groupButton(workspaceNavigationGroups.find(group => group.id === 'studio'))}</div>
      {selectedGroup && groupId === 'studio' && <nav id="studio-more-group-pages" className="studio-more-group-pages" aria-label="Studio tools">{selectedGroup.items.map(item => renderShortcut(item))}</nav>}
      </>}
      {!directoryHome && <div className="sx-more-tools">
        {IS_COMMERCIAL_DEPLOYMENT ? tools : <>{workspaceSwitcher}{settingsLink}</>}
        {accountRow}
      </div>}
    </MenuDialog>
  </div>, document.body);
}

// The directory (or dial), account controls and dock are stable React elements
// while search is toggled. Keep the selected group and scroll position intact.
function MenuDialog({ dialogRef, leaving, contentRef, header, onClose, finder, dock, children }) {
  const [searching, setSearching] = useState(false);
  const searchTrigger = useRef(null);
  const closeSearch = () => {
    setSearching(false);
    requestAnimationFrame(() => searchTrigger.current?.focus({ preventScroll: true }));
  };
  return <section id="studio-iphone-more" className="studio-more-dialog" role="dialog" aria-modal={leaving ? undefined : true}
    aria-label={searching ? finder.label : undefined} aria-labelledby={searching ? undefined : 'studio-more-title'} ref={dialogRef} tabIndex={-1}>
    <div className="studio-more-panel" onKeyDown={event => {
      if (searching && event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeSearch();
      }
    }}>
      {!IS_COMMERCIAL_DEPLOYMENT && <span className="studio-more-handle" aria-hidden="true" />}
      {searching
        ? <MenuSearch {...finder} dialogRef={dialogRef} closeSearch={closeSearch} />
        : <header className="studio-more-header">
          {header}
          {IS_COMMERCIAL_DEPLOYMENT && <button type="button" ref={searchTrigger}
            className="studio-more-close sx-more-search" aria-label={finder.label} onClick={() => setSearching(true)}>
            <Search size={18} aria-hidden="true" />
          </button>}
          <button type="button" className="studio-more-close" aria-label="Close More menu" onClick={onClose}>
            <X size={19} aria-hidden="true" />
          </button>
        </header>}
      <div className="studio-more-content" ref={contentRef} hidden={searching}>
        {children}
      </div>
    </div>
    {dock}
  </section>;
}

// Keep typing local so the hidden dial, workspace switcher and dock stay mounted
// without rerendering for each letter.
function MenuSearch({ sections, preferences, renderShortcut, dialogRef, closeSearch, label }) {
  const [query, setQuery] = useState('');
  function onSearchKey(event) {
    if (event.nativeEvent.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key !== 'ArrowDown' && event.key !== 'Enter') return;
    const results = dialogRef.current.querySelectorAll('.sx-more-results a[href]');
    if (!results.length) return;
    event.preventDefault();
    if (event.key === 'Enter' && query.trim() && results.length === 1) results[0].click();
    else results[0].focus();
  }
  return <>
    <header className="studio-more-header">
      <label className="sx-more-find">
        <Search size={18} aria-hidden="true" />
        <input type="search" autoFocus enterKeyHint="search" autoComplete="off" onKeyDown={onSearchKey}
          aria-label={label} placeholder={label + '…'} value={query}
          onChange={event => setQuery(event.target.value)} />
      </label>
      <button type="button" className="studio-more-close" aria-label="Close search" onClick={closeSearch}>
        <X size={19} aria-hidden="true" />
      </button>
    </header>
    <MorePageResults sections={sections} preferences={preferences} query={query} renderShortcut={renderShortcut} />
  </>;
}
