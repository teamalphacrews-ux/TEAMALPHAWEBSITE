import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import { Fragment, Suspense, lazy, useEffect } from "react";
import { useAuth } from './context/AuthContext';
import { StudioPreviewStart, StudioPreviewNavigation } from './native/StudioPreview';
import { IS_COMMERCIAL_DEPLOYMENT, SAAS_RELEASE_ENABLED } from './saas/release';
import { PRODUCT_HELP_LINKS } from './saas/productLinks';
import { studioAccountTheme } from './utils/studioBrowserTheme';
import StudioProductMetadata from './components/StudioProductMetadata';
import StudioProductBrand from './components/StudioProductBrand';
import useProductPhoneWidth from './saas/useProductPhoneWidth';
import { isIOSWorkspace } from './admin/components/common/workspaceMotion';
import { workspaceId } from './saas/workspaceValues';

// The marketing surface authors its own motion. Load the personal site's route
// transition runtime only when that deployment is actually rendered.
const RoutePresence = IS_COMMERCIAL_DEPLOYMENT ? Fragment : lazy(() => import('./public/RoutePresence'));

// Public website pages load independently of internal Studio OS routes.
const PublicLayout = lazy(() => import("./public/PublicLayout"));
const LuxuryHome = lazy(() => import("./public/LuxuryHome"));
const Portfolio = lazy(() => import("./public/Portfolio"));
const StoryPage = lazy(() => import("./public/StoryPage"));
const Films = lazy(() => import("./public/Films"));
const StudioEnquiry = lazy(() => import("./public/StudioEnquiry"));
const Enquiry = lazy(() => import("./public/Enquiry"));
const StudioPage = lazy(() =>
  import("./public/StudioPages").then((module) => ({
    default: module.StudioPage,
  })),
);
const CollectionsPage = lazy(() =>
  import("./public/StudioPages").then((module) => ({
    default: module.CollectionsPage,
  })),
);
const LocationPage = lazy(() =>
  import("./public/StudioPages").then((module) => ({
    default: module.LocationPage,
  })),
);
const LegalPage = lazy(() =>
  import("./public/StudioPages").then((module) => ({
    default: module.LegalPage,
  })),
);
const PublicNotFound = lazy(() =>
  import("./public/StudioPages").then((module) => ({
    default: module.PublicNotFound,
  })),
);
const CrewBrief = IS_COMMERCIAL_DEPLOYMENT ? lazy(() => import("./pages/CrewBrief")) : null;
const SharedQuotation = lazy(() => import("./pages/SharedQuotation"));
const AuthPage = lazy(() => import("./components/AuthPage"));
const SignupPage = SAAS_RELEASE_ENABLED ? lazy(() => import('./saas/AuthPages').then(module => ({ default: module.SignupPage }))) : null;
const AcceptInvitationPage = SAAS_RELEASE_ENABLED ? lazy(() => import('./saas/AuthPages').then(module => ({ default: module.AcceptInvitationPage }))) : null;
// A client-side redirect can return an existing app session to the marketing document.
function OpenCommercialHome() {
  useEffect(() => {
    const url = new URL(window.location.href);
    const home = url.pathname === '/' ? '/' : '/studio-os';
    if (url.pathname === home) window.location.reload();
    else {
      url.pathname = home;
      window.location.replace(url.href);
    }
  }, []);
  return null;
}
const ProductHome = IS_COMMERCIAL_DEPLOYMENT && import.meta.env.PROD
  ? OpenCommercialHome : SAAS_RELEASE_ENABLED ? lazy(() => import('./saas/ProductHome')) : null;
const ProductDocs = SAAS_RELEASE_ENABLED ? lazy(() => import('./saas/ProductDocs')) : null;
const ProductHelpPage = SAAS_RELEASE_ENABLED ? lazy(() => import('./saas/ProductHelpPage')) : null;
const ProductLoginPage = SAAS_RELEASE_ENABLED ? lazy(() => import('./saas/SocialAuth').then(module => ({ default: module.ProductLoginPage }))) : null;
const PasswordRecoveryPage = SAAS_RELEASE_ENABLED ? lazy(() => import('./saas/PasswordRecoveryPage')) : null;
const SocialCallbackPage = SAAS_RELEASE_ENABLED ? lazy(() => import('./saas/SocialAuth').then(module => ({ default: module.SocialCallbackPage }))) : null;
const StudioSetupRoute = SAAS_RELEASE_ENABLED ? lazy(() => import('./saas/StudioSetupRoute')) : null;
const WorkspacePage = SAAS_RELEASE_ENABLED ? lazy(() => import('./saas/WorkspacePage')) : null;

import ProtectedRoute from "./components/ProtectedRoute";

// Admin imports
const loadAdminLayout = () => import("./admin/components/common/Layout");
const loadAdminDashboard = () => import("./admin/pages/Dashboard");
const AdminLayout = lazy(loadAdminLayout);
const ShootDay = lazy(()=>import('./admin/pages/ShootDay'));
const OfflineDraftsHub = lazy(()=>import('./offline/OfflineDrafts').then(module=>({default:module.OfflineDraftsHub})));
const AdminDashboard = lazy(loadAdminDashboard);
const AdminContacts = lazy(() => import("./admin/pages/Contacts"));
const AdminContactDetail = lazy(() => import("./admin/pages/ContactDetail"));
const AdminStudioProjects = lazy(() => import("./admin/pages/StudioProjects"));
const AdminStudioProjectDetail = lazy(
  () => import("./admin/pages/StudioProjectDetail"),
);
const AdminQuoteTemplates = lazy(() => import("./admin/pages/QuoteTemplates"));
const AdminInvoices = lazy(() => import('./admin/pages/Invoices'));
const InvoiceWorkspace = lazy(() => import("./admin/pages/InvoiceWorkspace"));
const PublicInvoice = lazy(() => import("./pages/PublicInvoice"));
const AdminQuotations = lazy(() => import("./admin/pages/Quotations"));
const AdminDataManagement = lazy(() => import("./admin/pages/DataManagement"));
const AccountDetails = SAAS_RELEASE_ENABLED ? lazy(() => import("./admin/components/settings/AccountDetails")) : null;
const AdminSettings = lazy(() => import("./admin/pages/Settings"));
const AdminIntegrations = lazy(() => import("./admin/pages/Integrations"));
const AdminEmail = lazy(() => import("./admin/pages/GmailInbox"));
const AdminWhatsApp = lazy(() => import("./admin/pages/WhatsAppInbox"));
const AdminProjects = lazy(() => import("./admin/pages/Projects"));
const AdminCrew = lazy(() => import("./admin/pages/Crew"));
const AdminPostProduction = lazy(() => import("./admin/pages/PostProduction"));
const AdminCRM = lazy(() => import("./admin/pages/CRM"));
const AdminFinance = lazy(() => import("./admin/pages/Finance"));
const AdminCalendarPage = lazy(() => import("./admin/pages/Calendar"));
const AdminActivityLog = lazy(() => import("./admin/pages/ActivityLog"));
const TeamChat = IS_COMMERCIAL_DEPLOYMENT ? lazy(() => import("./admin/pages/TeamChat")) : null;
const AdminChats = lazy(() => import("./admin/pages/ProjectSupport"));
const PlatformPage = IS_COMMERCIAL_DEPLOYMENT && SAAS_RELEASE_ENABLED ? lazy(() => import('./platform/PlatformPage')) : null;
const AdminUserManagement = lazy(() => import("./admin/pages/UserManagement"));

import { Toaster } from "react-hot-toast";

const WorkspaceMotionRoutes = lazy(() => import('./admin/components/common/WorkspaceMotionRoutes'));

function App() {
  const { user, loading } = useAuth();
  const location = useLocation();
  const inWorkspace = /^\/admin(?:\/|$)/.test(location.pathname);
  const StudioRoutes = IS_COMMERCIAL_DEPLOYMENT && inWorkspace && user?.role === 'admin' && !isIOSWorkspace() ? WorkspaceMotionRoutes : Routes;
  const waitingForWorkspace = IS_COMMERCIAL_DEPLOYMENT && loading && inWorkspace && user?.role === 'admin' &&
    user.workspace?.setupRequired !== true && !/^\/admin\/setup\/?$/.test(location.pathname);
  const openingOverview = /^\/admin\/?$/.test(location.pathname);
  useEffect(() => {
    if (!waitingForWorkspace) return;
    // Download route code during session verification. ProtectedRoute still decides what can mount.
    loadAdminLayout().catch(() => {});
    if (openingOverview) loadAdminDashboard().catch(() => {});
  }, [waitingForWorkspace, openingOverview]);
  const workspaceOwner = user && (user._id || user.id || user.email || '') + '/' + workspaceId(user.workspace);
  const isDocsPage = /^\/(?:studio-os\/)?docs(?:\/|$)/.test(location.pathname);
  const isHelpPage = Object.values(PRODUCT_HELP_LINKS).includes(location.pathname.replace(/\/$/, ''));
  const isAccountPage = (IS_COMMERCIAL_DEPLOYMENT && /^\/auth\/?$/i.test(location.pathname)) ||
    (SAAS_RELEASE_ENABLED && /^\/(?:studio-os\/(?:login|forgot-password|reset-password|auth\/callback)|signup|(?:join|invite)\/[^/]+)\/?$/i.test(location.pathname));
  const accountTheme = isAccountPage ? studioAccountTheme(location.pathname) : null;
  const phoneSignIn = useProductPhoneWidth(accountTheme === 'auth');
  const darkAccount = accountTheme === 'product-auth';
  const darkLoading = IS_COMMERCIAL_DEPLOYMENT || isDocsPage || darkAccount;
  const isStudioPage = IS_COMMERCIAL_DEPLOYMENT || location.pathname.startsWith("/studio-os") || location.pathname === "/auth" || location.pathname === '/signup' || /^\/(?:join|invite)\//.test(location.pathname) || location.pathname === "/admin" || location.pathname.startsWith("/admin/");

  return (
    <div className={`font-sans text-[#1C1C1C] ${darkAccount ? "bg-black" : isStudioPage ? "bg-white" : "bg-[#F7F5F2]"} min-h-screen selection:bg-black selection:text-white`}>
      {import.meta.env.DEV && <StudioPreviewNavigation />}
      {isStudioPage && <StudioProductMetadata accountTheme={IS_COMMERCIAL_DEPLOYMENT && isAccountPage ? 'vision' : accountTheme} />}
      <Toaster position="top-right" containerStyle={isStudioPage ? { top: 'calc(80px + env(safe-area-inset-top, 0px))' } : undefined} toastOptions={{ className: isStudioPage ? "studio-toast" : undefined }} />
      <Suspense
        fallback={
          isStudioPage ? <div className="studio-product-loading" role="status" style={darkLoading ? { background: IS_COMMERCIAL_DEPLOYMENT ? '#060b25' : '#000', color: '#c8c8cf' } : undefined}><StudioProductBrand tone={darkLoading ? 'inverse' : 'auto'} /><p>{isDocsPage ? 'Opening guides…' : isHelpPage ? 'Opening Studio X OS…' : isAccountPage ? 'Opening your account…' : 'Opening your workspace…'}</p></div> : <div className="flex h-screen w-full items-center justify-center text-xl">Loading...</div>
        }
      >
        <RoutePresence>
          <StudioRoutes location={location} owner={workspaceOwner}>
            {IS_COMMERCIAL_DEPLOYMENT && <Route path="/enquiry/:token" element={<StudioEnquiry />} />}
            {IS_COMMERCIAL_DEPLOYMENT && <Route path="/crew-brief" element={<CrewBrief />} />}
            <Route path="/quote/:token" element={<SharedQuotation />} />
            <Route path="/invoice/:token" element={<PublicInvoice />} />
            <Route element={<ProtectedRoute allowedRoles={["admin"]} />}>
              <Route path="/quote-preview/:id" element={<SharedQuotation />} />
            </Route>
            {IS_COMMERCIAL_DEPLOYMENT ? <Route path="/" element={<ProductHome />} /> : <Route element={<PublicLayout />}>
              <Route index element={<LuxuryHome />} />
              <Route
                path="portfolio"
                element={
                  <main id="public-main" tabIndex={-1}>
                    <Portfolio />
                  </main>
                }
              />
              <Route path="stories/:slug" element={<StoryPage />} />
              <Route
                path="films"
                element={
                  <main id="public-main" tabIndex={-1}>
                    <Films />
                  </main>
                }
              />
              <Route path="studio" element={<StudioPage />} />
              <Route path="collections" element={<CollectionsPage />} />
              <Route path="locations/:slug" element={<LocationPage />} />
              <Route path="enquire" element={<Enquiry />} />
              <Route path="privacy" element={<LegalPage type="privacy" />} />
              <Route path="terms" element={<LegalPage type="terms" />} />
              <Route path="*" element={<PublicNotFound />} />
            </Route>}
            <Route path="/quote" element={<Navigate to={IS_COMMERCIAL_DEPLOYMENT ? "/" : "/enquire"} replace />} />
            <Route path="/auth" element={IS_COMMERCIAL_DEPLOYMENT ? <Navigate to="/studio-os/login" replace /> : <AuthPage />} />
            {import.meta.env.DEV && <Route path="/native-preview/start" element={<StudioPreviewStart />} />}
            {SAAS_RELEASE_ENABLED && <><Route path="/signup" element={<SignupPage />} />
            <Route path="/studio-os" element={<ProductHome />} />
            {Object.entries(PRODUCT_HELP_LINKS).map(([page, path]) => (
              <Fragment key={page}>
                <Route path={path} element={<ProductHelpPage page={page} homeHref={IS_COMMERCIAL_DEPLOYMENT ? "/" : "/studio-os"} />} />
                {IS_COMMERCIAL_DEPLOYMENT && <Route path={'/' + page} element={<Navigate to={path} replace />} />}
              </Fragment>
            ))}
            <Route path="/studio-os/docs" element={<ProductDocs />} />
            <Route path="/studio-os/docs/:slug" element={<ProductDocs />} />
            {IS_COMMERCIAL_DEPLOYMENT && <><Route path="/docs" element={<ProductDocs />} /><Route path="/docs/:slug" element={<ProductDocs />} /></>}
            {IS_COMMERCIAL_DEPLOYMENT && <Route path="/platform" element={<PlatformPage />} />}
            <Route path="/studio-os/login" element={<ProductLoginPage phone={phoneSignIn} />} />
            <Route path="/studio-os/forgot-password" element={<PasswordRecoveryPage key="request" />} />
            <Route path="/studio-os/reset-password" element={<PasswordRecoveryPage key="reset" reset />} />
            <Route path="/studio-os/auth/callback" element={<SocialCallbackPage />} />
            <Route path="/join/:token" element={<AcceptInvitationPage />} />
            <Route path="/invite/:token" element={<AcceptInvitationPage />} /></>}
            <Route path="/portal/*" element={<Navigate to="/" replace />} />
            {IS_COMMERCIAL_DEPLOYMENT && <Route path="*" element={<Navigate to="/" replace />} />}

            {/* Protected Admin Routes */}
            <Route element={<ProtectedRoute allowedRoles={["admin"]} />}>
              {SAAS_RELEASE_ENABLED && <Route path="/admin/setup" element={<StudioSetupRoute key={workspaceOwner} />} />}
              <Route path="/admin" element={<AdminLayout />}>
                <Route index element={<AdminDashboard />} />
                <Route path="shoot-day" element={<ShootDay/>}/><Route path="offline-drafts" element={<OfflineDraftsHub/>}/>
                <Route path="crm" element={<AdminCRM />} />
                <Route path="quotations" element={<AdminQuotations />} />
                <Route path="contacts" element={<AdminContacts />} />
                <Route path="contacts/:id" element={<AdminContactDetail />} />
                <Route
                  path="studio-projects"
                  element={<AdminStudioProjects />}
                />
                <Route
                  path="studio-projects/:id"
                  element={<AdminStudioProjectDetail />}
                />
                <Route
                  path="quote-templates"
                  element={<AdminQuoteTemplates />}
                />
                <Route path="templates" element={<AdminQuoteTemplates />} />
                <Route path="invoices" element={<AdminInvoices />} />
                <Route path="invoices/new" element={<InvoiceWorkspace />} />
                <Route path="invoices/:id" element={<InvoiceWorkspace />} />
                <Route
                  path="clients"
                  element={<Navigate to="/admin/contacts" replace />}
                />
                <Route path="data" element={<AdminDataManagement />} />
                {SAAS_RELEASE_ENABLED && <Route path="account" element={
                  <section className="studio-page account-page">
                    <header className="studio-page-heading"><div><h1>Account details</h1></div></header>
                    <AccountDetails />
                  </section>
                } />}
                <Route path="settings" element={<AdminSettings />} />
                <Route path="integrations" element={<AdminIntegrations />} />
                <Route path="email" element={<AdminEmail />} />
                <Route path="whatsapp" element={<AdminWhatsApp />} />
                <Route path="projects" element={<AdminProjects />} />
                <Route path="crew" element={<AdminCrew />} />
                <Route
                  path="post-production"
                  element={<AdminPostProduction />}
                />
                <Route
                  path="gallery/*"
                  element={<Navigate to="/admin/studio-projects" replace />}
                />
                <Route path="finance" element={<AdminFinance />} />
                <Route path="calendar" element={<AdminCalendarPage />} />
                <Route path="activity-log" element={<AdminActivityLog />} />
                {IS_COMMERCIAL_DEPLOYMENT && <Route path="team-chat" element={<TeamChat />} />}
                <Route path="chats" element={<AdminChats />} />
                <Route path="users" element={SAAS_RELEASE_ENABLED && user?.workspace ? <WorkspacePage initialTab="team" /> : <AdminUserManagement />} />
                {SAAS_RELEASE_ENABLED && <><Route path="workspace" element={<WorkspacePage />} />
                <Route path="subscription" element={<WorkspacePage initialTab="subscription" />} /></>}
              </Route>
            </Route>
          </StudioRoutes>
        </RoutePresence>
      </Suspense>
    </div>
  );
}

export default App;
