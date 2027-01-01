import { useEffect } from 'react';
import { isIOSWorkspace } from './workspaceMotion';
import { useAuth } from '../../../context/AuthContext';
import { NavLink, useLocation } from 'react-router-dom';
import { Grid2X2 } from 'lucide-react';
import { useStudioPreferences } from './StudioPreferences';
import { studioText } from '../../../utils/studioTranslations';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';
import StudioAppIcon from './StudioAppIcon';
import PhoneDockIcon from './PhoneDockIcon';
import usePhoneDockSwipe from './usePhoneDockSwipe';

import { workspaceMobileTabs, workspaceNavTarget } from './workspaceNavigation';

const dockIcons = {
  '/admin': 'overview',
  '/admin/post-production': 'tasks',
  '/admin/studio-projects': 'projects',
  '/admin/finance': 'finance',
  '/admin/team-chat': 'teamChat',
};

export default function MobileNavigation({ onMenuClick, menuOpen, onNavigate, appMenu = false, keepTabActive = false, controlsId = 'studio-navigation-drawer' }) {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const { preferences } = useStudioPreferences();
  const tabs = workspaceMobileTabs(user, preferences.mobileTab);
  const t = label => studioText(preferences.language, label);
  const commercialDock = appMenu && IS_COMMERCIAL_DEPLOYMENT;
  const warmTasks = tabs.some(tab => tab.path === '/admin/post-production');
  const warmProjects = tabs.some(tab => tab.path === '/admin/studio-projects');
  useEffect(() => {
    // Warm code only, after first paint. The route still owns all account reads.
    // Only the permanent dock warms routes. More mounts a second dock.
    if (!commercialDock || !keepTabActive || !isIOSWorkspace() || navigator.connection?.saveData) return;
    const timer = setTimeout(() => {
      if (document.hidden) return;
      if (warmTasks) import('../../pages/PostProduction').catch(() => {});
      if (warmProjects) import('../../pages/StudioProjects').catch(() => {});
    }, 550);
    return () => clearTimeout(timer);
  }, [commercialDock, keepTabActive, warmTasks, warmProjects]);
  const renderIcon = (icon, tone, kind) => commercialDock
    ? <PhoneDockIcon kind={kind} className="studio-phone-dock-icon" />
    : <StudioAppIcon icon={icon} tone={tone} size={30} className="studio-mobile-tab-icon" />;
  const renderLabel = label => !commercialDock && <span className="studio-mobile-tab-label" lang={preferences.language} dir="auto">{t(label)}</span>;
  const closeMenu = commercialDock && menuOpen;
  const activeTab = tabs.findIndex(tab => tab.end ? pathname === workspaceNavTarget(tab.path, pathname) : pathname === tab.path || pathname.startsWith(tab.path + '/'));
  const moreSelected = activeTab === -1 || (appMenu && menuOpen && !keepTabActive);
  const selectedIndex = moreSelected ? tabs.length : activeTab;
  const swipe = usePhoneDockSwipe(commercialDock, selectedIndex);
  const layout = commercialDock
    ? { '--dock-tab-count': tabs.length, '--dock-active-tab': selectedIndex }
    : { gridTemplateColumns: `repeat(${tabs.length + 1}, minmax(0, 1fr))` };
  return <nav {...swipe} className={'studio-mobile-navigation' + (commercialDock ? ' studio-phone-dock' : '')}
    style={layout} aria-label="Main workspace navigation">
    {commercialDock && <span className="studio-phone-dock-track" aria-hidden="true"><span className="studio-phone-dock-highlight" /></span>}
    {tabs.map(({ label, path, icon, tone, end }) => <NavLink key={path} to={workspaceNavTarget(path, pathname)} end={end} onClick={onNavigate}
      state={commercialDock ? { studioPhoneDock: true } : undefined}
      data-dock-control={commercialDock || undefined} aria-label={commercialDock ? t(label) : undefined} lang={commercialDock ? preferences.language : undefined}
      className={({ isActive }) => isActive && !moreSelected ? 'is-active' : ''}>
      {renderIcon(icon, tone, dockIcons[path])}{renderLabel(label)}
    </NavLink>)}
    <button type="button" data-dock-control={commercialDock || undefined} onClick={onMenuClick} aria-label={commercialDock ? t(closeMenu ? 'Close More menu' : 'More workspace pages') : 'All workspace pages'}
      title={commercialDock && !closeMenu ? t('More workspace pages') : undefined}
      aria-haspopup={commercialDock && !menuOpen ? 'dialog' : undefined} aria-expanded={menuOpen} aria-controls={appMenu && !menuOpen ? undefined : controlsId}
      className={moreSelected ? 'is-active' : ''}>
      {renderIcon(Grid2X2, 'slate', 'more')}{renderLabel('More')}
    </button>
  </nav>;
}
