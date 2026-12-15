import { useAuth } from '../../../context/AuthContext';
import { NavLink, useLocation } from 'react-router-dom';
import { CircleEllipsis, CircleX, Grid2X2 } from 'lucide-react';
import { useStudioPreferences } from './StudioPreferences';
import { studioText } from '../../../utils/studioTranslations';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';
import StudioAppIcon from './StudioAppIcon';
import StudioIcon from './StudioIcon';

import { workspaceMobileTabs, workspaceNavTarget } from './workspaceNavigation';

export default function MobileNavigation({ onMenuClick, menuOpen, onNavigate, appMenu = false, controlsId = 'studio-navigation-drawer' }) {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const { preferences } = useStudioPreferences();
  const tabs = workspaceMobileTabs(user, preferences.mobileTab);
  const t = label => studioText(preferences.language, label);
  const commercialDock = appMenu && IS_COMMERCIAL_DEPLOYMENT;
  const renderIcon = (icon, tone) => commercialDock
    ? <StudioIcon icon={icon} size={24} decorative motion="none" className="studio-phone-dock-icon" />
    : <StudioAppIcon icon={icon} tone={tone} size={30} className="studio-mobile-tab-icon" />;
  const renderLabel = label => !commercialDock && <span className="studio-mobile-tab-label" lang={preferences.language} dir="auto">{t(label)}</span>;
  const closeMenu = commercialDock && menuOpen;
  const activeTab = tabs.findIndex(tab => tab.end ? pathname === workspaceNavTarget(tab.path, pathname) : pathname === tab.path || pathname.startsWith(tab.path + '/'));
  const moreSelected = activeTab === -1 || (appMenu && menuOpen);
  const count = tabs.length + 1;
  return <nav className={'studio-mobile-navigation' + (commercialDock ? ' studio-phone-dock' : '')} style={{
    gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))`,
    ...(commercialDock && {
      '--dock-tab-count': count,
      '--dock-active-tab': moreSelected ? tabs.length : activeTab,
      '--dock-start-tab': activeTab === -1 ? tabs.length : activeTab,
    }),
  }} aria-label="Main workspace navigation">
    {commercialDock && <span className="studio-phone-dock-track" aria-hidden="true"><span className="studio-phone-dock-highlight" /></span>}
    {tabs.map(({ label, path, icon, tone, end }) => <NavLink key={path} to={workspaceNavTarget(path, pathname)} end={end} onClick={onNavigate}
      aria-label={commercialDock ? t(label) : undefined} lang={commercialDock ? preferences.language : undefined}
      className={({ isActive }) => isActive && !(appMenu && menuOpen) ? 'is-active' : ''}>
      {renderIcon(icon, tone)}{renderLabel(label)}
    </NavLink>)}
    <button type="button" onClick={onMenuClick} aria-label={commercialDock ? t(closeMenu ? 'Close More menu' : 'More workspace pages') : 'All workspace pages'}
      aria-haspopup={commercialDock && !menuOpen ? 'dialog' : undefined} aria-expanded={menuOpen} aria-controls={appMenu && !menuOpen ? undefined : controlsId}
      className={moreSelected ? 'is-active' : ''}>
      {renderIcon(commercialDock ? (closeMenu ? CircleX : CircleEllipsis) : Grid2X2, 'slate')}{renderLabel('More')}
    </button>
  </nav>;
}
