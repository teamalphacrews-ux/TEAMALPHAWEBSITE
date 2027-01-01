import { LockedPage, UpgradeDialog } from '../../../saas/PlanLock';
import { hasFeature, pathFeature } from '../../../saas/planAccess';
import { useState, useRef, useEffect, useLayoutEffect, Suspense, lazy } from 'react';
import { TabReads, useTabReads } from '../../utils/useTabReads';
import { Outlet, Link, useLocation, useNavigationType } from 'react-router-dom';
import { workspacePageNames } from './workspaceNavigation';
import { studioText } from '../../../utils/studioTranslations';
import Sidebar from './Sidebar';
import SupportProvider from './SupportProvider';
import ChatAlertProvider from '../teamChat/ChatAlertProvider';
import HelpWithError from './HelpWithError';
import { canAccessStudioPath } from '../../../utils/moduleAccess';
import { isWorkspaceAccountFrozen, isWorkspaceSubscriptionReadOnly } from '../../../utils/workspaceActions';
import { PRODUCT_HELP_LINKS } from '../../../saas/productLinks';
import FocusProvider from '../../focus/FocusProvider';
import Topbar from './Topbar';
import { OfflineDraftsProvider } from '../../../offline/OfflineDrafts';
import { NativeDeviceBridge } from '../../../native/NativeDeviceBridge';
import '../../studio.css';
import '../../studio-motion.css';
import '../../studio-mobile.css';
import '../../studio-brand.css';
import { useAuth } from '../../../context/AuthContext';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';
import { workspaceId } from '../../../saas/workspaceValues';
import useStudioDialog from '../studio/useStudioDialog';
import StudioProductBrand from '../../../components/StudioProductBrand';
import StudioIdentityProvider from './StudioIdentityProvider';
import { StudioPreferencesProvider, useStudioPreferences } from './StudioPreferences';
import { WorkspaceModuleSearchProvider } from './WorkspaceModuleSearch';
import '../../studio-appearance.css';
import '../../studio-responsive.css';
import '../../studio-sidebar.css';
import '../../studio-overview-shell.css';
import MobileNavigation from './MobileNavigation';
import useMobileViewport from './useMobileViewport';
import useIPhoneAppNavigation from './useIPhoneAppNavigation';
import IPhoneMoreMenu from './IPhoneMoreMenu';
import { isIOSWorkspace } from './workspaceMotion';
import { watchPhonePosition } from './phoneScrollPosition';
import useWorkspaceMotionPresence from './useWorkspaceMotionPresence';
import '../../studio-phone.css';
import '../../studio-control-polish.css';
import '../../studio-compact-phone.css';
import '../../studio-workflow-upgrade.css';
import '../../studio-phone-refinement.css';
import '../../studio-device-refinement.css';
import '../../studio-drawer-refinement.css';
import '../../studio-iphone-more.css';
import '../../studio-precision-controls.css';
import '../../studio-live-mobile.css';
import '../../studio-commercial-glass.css';
import '../../studio-commercial-workspace.css';
import '../../studio-commercial-flow.css';
import '../../studio-commercial-documents.css';
import '../../studio-commercial-controls.css';
import '../../studio-commercial-legacy-controls.css';
import '../../studio-workspace-shell.css';
import '../../studio-workspace-phone.css';
import '../../workspace-route-motion.css';
import '../../studio-color-themes.css';
import '../../studio-view-size.css';
import '../../vision/foundation.css';
import '../../vision/navigation.css';
import '../../vision/modules.css';
import '../../vision/operations-fixes.css';
import '../../vision/settings-fixes.css';
import '../../vision/document-preparation.css';
import { enterWorkspacePage, followPrimaryAction, isPhoneDockNavigation, routeDirection } from './workspaceRouteMotion';

const StudioControlReview = import.meta.env.DEV ? lazy(() => import('./StudioControlReview')) : null;
const PHONE_WORKSPACE_QUERY = '(max-width: 768px)';
const RECORD_REGISTERS = /^\/admin\/(?:contacts|studio-projects|projects|crm|post-production|quotations|invoices)\/?$/;

const pageTitles = {
  '': 'Overview', 'shoot-day': 'Shoot day', 'offline-drafts': 'Offline drafts',
  crm: 'Enquiries', quotations: 'Quotations', contacts: 'Contacts',
  'studio-projects': 'Projects', 'quote-templates': 'Document templates', templates: 'Document templates',
  invoices: 'Invoices', clients: 'Clients', data: 'Data management', settings: 'Settings',
  integrations: 'Connections', email: 'Email', whatsapp: 'WhatsApp', projects: 'Production',
  crew: 'Crew', 'post-production': IS_COMMERCIAL_DEPLOYMENT ? 'Tasks' : 'Post-production', gallery: 'Galleries', finance: 'Finance',
  calendar: 'Calendar', 'activity-log': 'Activity', chats: 'Messages', users: 'Team',
  workspace: 'Workspace', subscription: 'Subscription',
};
function studioRouteTitle(pathname, search, language) {
  const [section = '', record] = pathname.replace(/^\/admin\/?/, '').split('/');
  if (IS_COMMERCIAL_DEPLOYMENT) {
    if (Object.hasOwn(workspacePageNames, section)) return studioText(language, workspacePageNames[section]);
    if (section === 'settings') {
      const pane = new URLSearchParams(search).get('section');
      if (pane === 'backups') return studioText(language, 'Data management');
      if (pane === 'connections') return studioText(language, 'Connections');
    }
  }
  if (record && section === 'contacts') return 'Contact details';
  if (record && section === 'studio-projects') return 'Project details';
  if (record && section === 'invoices') return record === 'new' ? 'New invoice' : 'Invoice';
  if (record && section === 'gallery') return 'Gallery';
  return pageTitles[section] || 'Workspace';
}

function IPhoneNavigation({ routeKey }) {
  const [navigation, setNavigation] = useState({ routeKey, menu: null, compact: false });
  // Keep the dock mounted so the highlight can travel across route changes.
  if (navigation.routeKey !== routeKey) setNavigation({ routeKey, menu: null, compact: false });
  const { menu, compact } = navigation;
  const open = menu === 'open';
  const opener = useRef(null);
  useEffect(() => {
    if (menu !== 'closed' || !opener.current) return;
    const frame = requestAnimationFrame(() => {
      if (opener.current?.isConnected && !document.querySelector('[aria-modal=true]')) {
        opener.current.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [menu, routeKey]);
  const { present, leaving } = useWorkspaceMotionPresence(open, isIOSWorkspace() ? 135 : 210, menu !== null);
  const showMenu = present && menu !== null;
  useEffect(() => {
    const viewport = document.scrollingElement;
    // The installed iOS dock has fixed geometry. Avoid reading document
    // dimensions on every scroll event just to re-render the same controls.
    if (!IS_COMMERCIAL_DEPLOYMENT || showMenu || !viewport || document.documentElement.dataset.studioNative === 'ios') return;
    // Clamp rubber-band scrolling and wait for a sustained change of direction.
    const scrollPosition = () => Math.max(0, Math.min(viewport.scrollTop, viewport.scrollHeight - viewport.clientHeight));
    // Measure from the furthest scroll position in the current state so small
    // reversals during a swipe do not keep resetting the threshold.
    let scrollLimit = scrollPosition();
    let collapsed = false;
    const onScroll = () => {
      const position = scrollPosition();
      if (document.documentElement.hasAttribute('data-studio-keyboard')) {
        scrollLimit = position;
        return;
      }
      if (collapsed) {
        scrollLimit = Math.max(scrollLimit, position);
        if (position > 20 && scrollLimit - position < 26) return;
      } else {
        scrollLimit = Math.min(scrollLimit, position);
        if (position <= 52 || position - scrollLimit < 44) return;
      }
      collapsed = !collapsed;
      scrollLimit = position;
      const nextCompact = collapsed;
      setNavigation(current => current.routeKey === routeKey && current.menu !== 'open'
        ? { ...current, compact: nextCompact }
        : current);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [routeKey, showMenu]);

  // Leave the real dock under the commercial menu for the entire transition.
  // The modal isolates it while open, and its More button can reverse an exit.
  return <div className={'studio-iphone-navigation' + (open && !IS_COMMERCIAL_DEPLOYMENT ? ' is-more-open' : '')}
    data-compact={compact || undefined} data-menu-closing={showMenu && leaving || undefined}>
    <MobileNavigation appMenu menuOpen={open} keepTabActive={IS_COMMERCIAL_DEPLOYMENT} onMenuClick={event => {
      opener.current = event.currentTarget;
      setNavigation({ routeKey, menu: 'open', compact: false });
    }} controlsId="studio-iphone-more" />
    {showMenu && <IPhoneMoreMenu leaving={leaving} onClose={() => setNavigation({ routeKey, menu: 'closed', compact: false })} />}
  </div>;
}

function StudioOutlet({ setIsFocusMode, phoneLayout }) {
  // Browser history can leave a section without going through its discard dialog.
  const settingsDraft = useState(null);
  return <Outlet context={{ setIsFocusMode, settingsDraft, phoneLayout }} />;
}

function StudioLayout() {
  useMobileViewport();
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isFocusMode, setIsFocusMode] = useState(false);
  const location = useLocation();
  const tabReads = useTabReads(location.pathname);
  const navigationType = useNavigationType();
  const mainRef = useRef(null);
  const lastArrival = useRef(null);
  const [smallScreen, setSmallScreen] = useState(() => window.matchMedia(PHONE_WORKSPACE_QUERY).matches);
  const previousPath = useRef(location.pathname);
  const phonePositions = useRef(new Map());
  // New pages start below the header; tabs and browser Back retain their scroll position.
  useLayoutEffect(() => {
    const changedPage = previousPath.current !== location.pathname;
    previousPath.current = location.pathname;
    if (changedPage && navigationType !== 'POP') window.scrollTo({ top: 0, left: 0, behavior: 'instant' });

    const viewport = document.scrollingElement;
    if (!viewport || !IS_COMMERCIAL_DEPLOYMENT || !smallScreen) return;
    const positions = phonePositions.current;
    const target = navigationType === 'POP' ? positions.get(location.key) : undefined;
    let observer;
    const restore = () => {
      window.scrollTo({ top: target, left: 0, behavior: 'instant' });
      if (Math.abs(viewport.scrollTop - target) < 1) observer?.disconnect();
    };
    const stop = () => observer?.disconnect();
    if (target !== undefined) {
      restore();
      // Lazy routes can initially be shorter than their saved scroll position.
      if (target > viewport.scrollTop + 1) {
        observer = new ResizeObserver(restore);
        observer.observe(mainRef.current);
        window.addEventListener('pointerdown', stop, { passive: true });
        window.addEventListener('wheel', stop, { passive: true });
        window.addEventListener('keydown', stop);
      }
    }
    const remember = () => {
      positions.set(location.key, viewport.scrollTop);
      if (positions.size > 60) positions.delete(positions.keys().next().value);
    };
    const unwatch = watchPhonePosition(viewport, remember, isIOSWorkspace());
    return () => {
      stop();
      unwatch();
      window.removeEventListener('pointerdown', stop);
      window.removeEventListener('wheel', stop);
      window.removeEventListener('keydown', stop);
    };
  }, [location.key, location.pathname, navigationType, smallScreen]);
  useLayoutEffect(() => {
    if (!IS_COMMERCIAL_DEPLOYMENT || !mainRef.current) return;
    const direction = lastArrival.current && lastArrival.current !== location.pathname
      ? routeDirection(lastArrival.current, location.pathname) : 0;
    lastArrival.current = location.pathname;
    return enterWorkspacePage(mainRef.current, direction, {
      fromPhoneDock: isPhoneDockNavigation(location),
    });
  // A view or query change within the same page should not replay its entrance.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname]);
  useEffect(() => {
    if (IS_COMMERCIAL_DEPLOYMENT && mainRef.current) return followPrimaryAction(mainRef.current);
  }, []);
  const { user, sessionError } = useAuth();
  const feature = pathFeature(location.pathname);
  const outletKey = [user?._id || user?.id || user?.email, workspaceId(user?.workspace), user?.workspaceDataVersion, user?.workspaceRole].join('/');
  const nativePhoneNavigation = useIPhoneAppNavigation(user, { allowMobileWeb: !IS_COMMERCIAL_DEPLOYMENT });
  const iPhoneNavigation = nativePhoneNavigation || (IS_COMMERCIAL_DEPLOYMENT && smallScreen);
  useEffect(() => {
    const media = window.matchMedia(PHONE_WORKSPACE_QUERY);
    const resize = () => setSmallScreen(media.matches);
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, []);
  const sidebarKey = 'teamalpha-sidebar-compact:' + (user?._id || user?.id || user?.email || 'current');
  const [isSidebarCompact, setIsSidebarCompact] = useState(() => {
    try { return localStorage.getItem(sidebarKey) === 'true'; } catch { return false; }
  });
  const [isDrawerLayout, setIsDrawerLayout] = useState(() => window.matchMedia('(max-width: 1100px)').matches);
  const { preferences } = useStudioPreferences();
  // Content arrival is styled on the mounted page, after Suspense resolves.
  // The shell and existing forms stay mounted; fixed controls never move with it.
  useLayoutEffect(() => {
    if (!IS_COMMERCIAL_DEPLOYMENT) return undefined;
    // A few legacy dialogs portal directly to body. This flag exists only while
    // the commercial workspace is mounted, so auth and personal UI stay isolated.
    document.body.classList.add('studio-commercial-workspace');
    return () => document.body.classList.remove('studio-commercial-workspace');
  }, []);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 1100px)');
    const resize = () => { setIsDrawerLayout(media.matches); setIsSidebarOpen(false); };
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, []);
  const toggleSidebar = () => {
    const next = !isSidebarCompact;
    setIsSidebarCompact(next);
    try { localStorage.setItem(sidebarKey, String(next)); } catch { /* Still usable without storage. */ }
  };
  useEffect(() => {
    const previous = document.title;
    document.title = studioRouteTitle(location.pathname, location.search, preferences.language) + ' — ' + (user?.workspace?.name || 'Team Alpha') + ' · Studio X OS';
    return () => { document.title = previous; };
  }, [location.pathname, location.search, preferences.language, user?.workspace?.name]);
  const drawerOpen = !iPhoneNavigation && isDrawerLayout && isSidebarOpen;
  const frozen = IS_COMMERCIAL_DEPLOYMENT && isWorkspaceAccountFrozen(user);
  const showSubscriptionNotice = IS_COMMERCIAL_DEPLOYMENT && !frozen && !isFocusMode &&
    RECORD_REGISTERS.test(location.pathname) && isWorkspaceSubscriptionReadOnly(user?.workspace);
  const compact = isSidebarCompact && !isDrawerLayout;
  const drawerRef = useStudioDialog(() => setIsSidebarOpen(false), { enabled: drawerOpen });
  const openSidebar = event => {
    // Safari does not focus a button when tapped. Set the focus origin for the dialog.
    event.currentTarget.focus({ preventScroll: true });
    setIsSidebarOpen(true);
  };

  return <div id={IS_COMMERCIAL_DEPLOYMENT ? 'sx-workspace-shell' : undefined} data-studio-text-size={preferences.textSize} data-studio-theme={preferences.theme} className={'studio-app studio-personal-workspace' + (IS_COMMERCIAL_DEPLOYMENT ? ' studio-commercial-glass studio-marlo-workspace' : '') + (iPhoneNavigation ? ' studio-native-phone' : '') + (location.pathname.replace(/\/$/, '') === '/admin' ? ' studio-overview-shell' : '') + (compact ? ' studio-sidebar-compact' : '') + (isFocusMode ? ' studio-focus-mode' : '')}>
    <UpgradeDialog key={user?.workspace?.id} user={user} />
    <NativeDeviceBridge />
    <a className="studio-skip-link" href="#studio-main">Skip to content</a>
    {!isFocusMode && !iPhoneNavigation && <>
      {drawerOpen && <button className="studio-sidebar-scrim" data-studio-dismiss-for="studio-navigation-drawer" aria-label="Close navigation" onClick={() => setIsSidebarOpen(false)} tabIndex={-1} />}
      <div id="studio-navigation-drawer" className={'studio-sidebar-container' + (drawerOpen ? ' is-open' : '')} ref={drawerRef} role={drawerOpen ? "dialog" : undefined} aria-modal={drawerOpen || undefined} aria-label={drawerOpen ? "Studio navigation drawer" : undefined} inert={isDrawerLayout && !drawerOpen} aria-hidden={isDrawerLayout && !drawerOpen ? true : undefined} tabIndex={-1}><Sidebar compact={compact} onToggleCompact={isDrawerLayout ? undefined : toggleSidebar} onClose={() => setIsSidebarOpen(false)} /></div>
    </>}
    {/* The dialog hook owns background isolation, including its cleanup. */}
    <div className="studio-workspace">
      {!isFocusMode && <Topbar onToggleRail={isDrawerLayout ? undefined : toggleSidebar} compact={compact} nativeNavigation={iPhoneNavigation} navOpen={drawerOpen} onMenuClick={openSidebar} />}
      {sessionError && <div className="studio-session-warning" role="status"><span>{sessionError}</span><HelpWithError /><button className="studio-button small" type="button" onClick={() => window.location.reload()}>Retry connection</button></div>}
      {frozen && <div className="studio-session-warning studio-subscription-notice" role="status">
        <span><strong>Account frozen.</strong> You can view your studios, but you can’t make changes.</span>
        <Link className="studio-button small" to={PRODUCT_HELP_LINKS.support}>Contact support</Link>
      </div>}
      {showSubscriptionNotice && <div className="studio-session-warning studio-subscription-notice" role="status">
        <span>This studio is read-only. An active subscription is required to create records.</span>
        {canAccessStudioPath(user, '/admin/subscription') && <Link className="studio-button small" to="/admin/subscription">View subscription</Link>}
      </div>}
      {!IS_COMMERCIAL_DEPLOYMENT && <div className="studio-preview-label" hidden={!user?.isPreview}>DESIGN PREVIEW · SAMPLE DATA · Changes in this local preview are temporary.</div>}
        <main ref={mainRef} id="studio-main" className={"studio-main" + (["/admin/users", "/admin/activity-log"].includes(location.pathname) ? " studio-legacy-page" : "")} tabIndex={-1}>
        <TabReads.Provider value={tabReads}>
        <Suspense fallback={<div className="studio-loading" role="status"><span className="studio-loader" /> Opening your workspace…</div>}>
          {!canAccessStudioPath(user, location.pathname) ? <section className="studio-card studio-empty" role="status"><h1>Module unavailable</h1><p>Your account has not been assigned access to this area.</p><HelpWithError /><Link className="studio-button" to="/admin">Open your workspace</Link></section> :
            feature && !hasFeature(user?.workspace, feature) ? <LockedPage feature={feature} /> :
            StudioControlReview && new URLSearchParams(location.search).get('controls') === 'review' ? <StudioControlReview /> : <StudioOutlet key={outletKey} setIsFocusMode={setIsFocusMode} phoneLayout={smallScreen} />}
        </Suspense>
        </TabReads.Provider>
      </main>
      {!isFocusMode && <footer className="studio-footer"><span className="studio-product-footer-identity"><StudioProductBrand /><span>{user?.workspace?.name || 'Team Alpha'}</span></span>{IS_COMMERCIAL_DEPLOYMENT && user?.isPreview ? <span className="studio-preview-label">Sample workspace · Changes in this preview are temporary.</span> : <span>Made for the stories you create.</span>}</footer>}
    </div>
    {!isFocusMode && (iPhoneNavigation ? <IPhoneNavigation key={IS_COMMERCIAL_DEPLOYMENT ? 'commercial' : location.key} routeKey={location.key} /> : <MobileNavigation menuOpen={drawerOpen} onMenuClick={openSidebar} />)}
  </div>;
}
export default function Layout() {
  return <StudioPreferencesProvider>
    <OfflineDraftsProvider>
      <StudioIdentityProvider>
        <WorkspaceModuleSearchProvider><StudioHelpLayout /></WorkspaceModuleSearchProvider>
      </StudioIdentityProvider>
    </OfflineDraftsProvider>
  </StudioPreferencesProvider>;
}

function StudioHelpLayout() {
  const { preferences } = useStudioPreferences();
  const workspace = <SupportProvider language={preferences.language}><ChatAlertProvider><StudioLayout /></ChatAlertProvider></SupportProvider>;
  return IS_COMMERCIAL_DEPLOYMENT ? <FocusProvider>{workspace}</FocusProvider> : workspace;
}
