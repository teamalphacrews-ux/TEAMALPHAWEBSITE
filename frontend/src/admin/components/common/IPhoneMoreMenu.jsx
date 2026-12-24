import useRevealNavGroup from './useRevealNavGroup';
import { PlanEmblem } from '../../../saas/PlanEmblem';
import { PlanBadge } from '../../../saas/PlanLock';
import { hasFeature, pathFeature, requestUpgrade } from '../../../saas/planAccess';
import { Fragment, useState } from 'react';
import { createPortal } from 'react-dom';
import { NavLink, useLocation } from 'react-router-dom';
import { CircleHelp, ChevronDown, ChevronRight, LogOut, Settings2, X } from 'lucide-react';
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
import { sortSidebarItems } from '../../../utils/sidebarOrder';
import MobileNavigation from './MobileNavigation';
import MoreTileFace from './MoreTileFace';
import { formatWorkspaceDate } from '../../../utils/workspaceLocale';
import { useSupport } from './useSupport';
import { commercialNavSections, workspaceMobileTabs, workspaceNavTarget, workspacePrimaryItems as allPrimaryItems, workspaceNavigationGroups as allNavigationGroups, workspaceIconTones } from './workspaceNavigation';

function MoreGrid({ sections, user, preferences, pathname, renderShortcut }) {
  const { language, sidebarSort, sidebarOrder, mobileTab } = preferences;
  const dock = new Set(workspaceMobileTabs(user, mobileTab).map(tab => tab.path));
  const tiles = sections.flatMap(section => {
    const items = sortSidebarItems(section.items, sidebarSort, sidebarOrder, language)
      .filter(item => !dock.has(item.path));
    if (!items.length) return [];
    if (section.id === 'workspace') return items;
    const active = items.some(item => pathname === item.path || pathname.startsWith(item.path + '/'));
    return [{ ...section, items, active }];
  });
  const [openId, setOpenId] = useState(() => tiles.find(tile => tile.active)?.id ?? null);
  const revealGroup = useRevealNavGroup(openId);

  // Keep each pair together. Its expanded links span the row while remaining
  // next to their trigger in keyboard and screen-reader order.
  const rows = [];
  for (let i = 0; i < tiles.length; i += 2) {
    rows.push(<section className="sx-more-row" key={i}>
      {tiles.slice(i, i + 2).map(tile => {
        if (tile.path) return renderShortcut(tile, true);
        const expanded = openId === tile.id;
        const panelId = 'sx-mobile-pages-' + tile.id;
        return <Fragment key={tile.id}>
          <button type="button" data-tile={tile.id} className={'sx-more-tile' + (tile.active ? ' is-active' : '')}
            aria-expanded={expanded} aria-controls={panelId} onClick={event => {
              revealGroup(event.currentTarget);
              setOpenId(expanded ? null : tile.id);
            }}>
            <MoreTileFace tile={tile} label={tile.label} language={language} />
          </button>
          <nav id={panelId} className="sx-more-links" aria-label={tile.label} hidden={!expanded}>
            {tile.items.map(item => renderShortcut(item))}
          </nav>
        </Fragment>;
      })}
    </section>);
  }
  return rows;
}

export default function IPhoneMoreMenu({ onClose, leaving = false }) {
  const support = useSupport();
  const { user, logout } = useAuth();
  const { pathname } = useLocation();
  const workspacePrimaryItems = allPrimaryItems.filter(item => canAccessStudioPath(user, item.path));
  const workspaceNavigationGroups = allNavigationGroups.map(group => ({ ...group, items: group.items.filter(item => canAccessStudioPath(user, item.path)) })).filter(group => group.items.length);
  const { identity, name: studioName } = useStudioIdentity();
  const { preferences } = useStudioPreferences();
  const [groupId, setGroupId] = useState(null);
  const dialogRef = useStudioDialog(onClose, { enabled: !leaving });
  const t = label => studioText(preferences.language, label);
  const sections = IS_COMMERCIAL_DEPLOYMENT ? commercialNavSections(user, t) : [
    { id: 'shortcuts', label: 'Workspace shortcuts', items: workspacePrimaryItems },
    ...workspaceNavigationGroups.map(group => ({ ...group, label: group.id === 'communication' ? 'Connections' : t(group.label) })),
  ].filter(section => section.items.length);
  const selectedGroup = workspaceNavigationGroups.find(group => group.id === groupId);
  const fullName = [user?.firstName, user?.lastName].filter(Boolean).join(' ') || user?.name || 'Your profile';
  const initials = [user?.firstName?.[0], user?.lastName?.[0]].filter(Boolean).join('') || 'ST';
  const profileTarget = canAccessStudioPath(user, '/admin/settings') ? '/admin/settings?section=workspace' : '/admin';
  const renderShortcut = (item, tile = false) => {
    const feature = pathFeature(item.path);
    const locked = feature && !hasFeature(user?.workspace, feature);
    return (
      <NavLink key={item.path} to={workspaceNavTarget(item.path, pathname)} end={item.exact} data-tile={tile ? item.path : undefined} data-plan-locked={locked || undefined}
        onClick={event => {
          if (locked) { event.preventDefault(); requestUpgrade(feature); }
          onClose();
        }}
        className={({ isActive }) => (tile ? 'sx-more-tile' : 'studio-more-shortcut') + (isActive ? ' is-active' : '')}>
        {tile ? <MoreTileFace tile={item} label={t(item.name)} language={preferences.language} /> : <>
          {IS_COMMERCIAL_DEPLOYMENT ? <StudioIcon icon={item.icon} size={18} decorative /> : <StudioAppIcon icon={item.icon} tone={workspaceIconTones[item.path]} size={34} />}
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
  const settingsLink = canAccessStudioPath(user, '/admin/settings') && <NavLink to="/admin/settings" onClick={onClose} className="studio-more-settings">{IS_COMMERCIAL_DEPLOYMENT ? <Settings2 size={18} aria-hidden="true" /> : <StudioAppIcon icon={Settings2} tone="slate" size={28} />}<span>{t('Settings')}</span><ChevronRight size={17} aria-hidden="true" /></NavLink>;

  return createPortal(<div data-leaving={leaving || undefined} inert={leaving} aria-hidden={leaving || undefined} className={'studio-app studio-personal-workspace studio-native-phone studio-iphone-more-overlay' + (IS_COMMERCIAL_DEPLOYMENT ? ' studio-commercial-glass' : '')} data-studio-text-size={preferences.textSize} data-studio-theme={preferences.theme}>
    <button type="button" className="studio-more-scrim" aria-label="Close More menu" data-studio-dismiss-for="studio-iphone-more" onClick={onClose} tabIndex={-1} />
    <section id="studio-iphone-more" className="studio-more-dialog" role="dialog" aria-modal={leaving ? undefined : true} aria-labelledby="studio-more-title" ref={dialogRef} tabIndex={-1}>
      <div className="studio-more-panel">
        {!IS_COMMERCIAL_DEPLOYMENT && <span className="studio-more-handle" aria-hidden="true" />}
        <header className="studio-more-header">
          {IS_COMMERCIAL_DEPLOYMENT ? <div className="sx-more-welcome">
            <h2 id="studio-more-title" aria-label="More">
              <NavLink className="studio-more-profile" to={profileTarget} onClick={onClose} aria-label={fullName + ' · ' + t('My workspace')}>
                <span className="studio-more-avatar" aria-hidden="true">{initials}</span>
                <span className="sx-more-profile-copy">
                  <bdi>{preferences.language === 'en' && 'Hello, '}{user?.firstName || fullName}</bdi>
                  <span className="sx-more-date">
                    {formatWorkspaceDate(new Date(), preferences, identity?.timezone, { weekday: 'long', day: 'numeric', month: 'long' })}
                  </span>
                </span>
              </NavLink>
            </h2>
          </div> : <div>
            <StudioProductBrand />
            <h2 id="studio-more-title">More</h2>
            <p>{user?.workspace?.name || studioName}</p>
          </div>}
          <button type="button" className="studio-more-close" aria-label="Close More menu" onClick={onClose}>
            <X size={19} aria-hidden="true" />
          </button>
        </header>
        <div className="studio-more-content">
          {IS_COMMERCIAL_DEPLOYMENT ? <MoreGrid sections={sections} user={user} preferences={preferences} pathname={pathname} renderShortcut={renderShortcut} /> : <>
          <nav className="studio-more-shortcuts" aria-label="Workspace shortcuts">{workspacePrimaryItems.map(item => renderShortcut(item))}</nav>
          <div className="studio-more-categories">{workspaceNavigationGroups.filter(group => group.id !== 'studio').map(groupButton)}</div>
          {selectedGroup && groupId !== 'studio' && <nav id="studio-more-group-pages" className="studio-more-group-pages" aria-label={selectedGroup.label}>{selectedGroup.items.map(item => renderShortcut(item))}</nav>}
          <div className="studio-more-studio-tools">{groupButton(workspaceNavigationGroups.find(group => group.id === 'studio'))}</div>
          {selectedGroup && groupId === 'studio' && <nav id="studio-more-group-pages" className="studio-more-group-pages" aria-label="Studio tools">{selectedGroup.items.map(item => renderShortcut(item))}</nav>}
          </>}
          <div className="sx-more-tools">
            {IS_COMMERCIAL_DEPLOYMENT ?
              <nav className="sx-more-utilities" aria-label="More options">
                {settingsLink}
                <SidebarOrganizer sections={sections} mobile label={t('Organize')} />
                {support.enabled
                  ? <button type="button" className="studio-more-settings" aria-haspopup="dialog" aria-label="Help &amp; Support" onClick={event => {
                    event.currentTarget.focus({ preventScroll: true }); support.open();
                  }}><CircleHelp size={18} aria-hidden="true" /><span>{t('Help')}</span><ChevronRight size={17} aria-hidden="true" /></button>
                  : <NavLink to="/studio-os/docs" className="studio-more-settings" onClick={onClose}><CircleHelp size={18} aria-hidden="true" /><span>{t('Help')}</span><ChevronRight size={17} aria-hidden="true" /></NavLink>}
              </nav>
             : <>{workspaceSwitcher}{settingsLink}</>}
            <div className="sx-more-identity">
              {IS_COMMERCIAL_DEPLOYMENT && workspaceSwitcher}
              <div className="studio-more-account">
                {!IS_COMMERCIAL_DEPLOYMENT && <NavLink to={profileTarget} onClick={onClose} className="studio-more-profile" aria-label="Your workspace preferences">
                  <span className="studio-more-avatar">{initials}</span>
                  <span><strong>{fullName}</strong><small>My workspace</small></span>
                </NavLink>}
                {IS_COMMERCIAL_DEPLOYMENT && <PlanEmblem planId={user?.workspace?.planId} />}
                <button type="button" className="studio-more-signout" title={t('Sign out')} onClick={() => { onClose(); logout(); }}><LogOut size={19} aria-hidden="true" /><span>{t('Sign out')}</span></button>
              </div>
            </div>
          </div>
        </div>
      </div>
      <MobileNavigation appMenu menuOpen onMenuClick={onClose} onNavigate={onClose} controlsId="studio-iphone-more" />
    </section>
  </div>, document.body);
}
