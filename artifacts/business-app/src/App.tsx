import { lazy, Suspense, Component as ReactComponent, useEffect, useRef, useState } from "react";
import type { ReactNode, ErrorInfo } from "react";
import { Switch, Route, Router as WouterRouter, Redirect, useLocation, useParams, useSearch } from "wouter";
import { QueryClient, QueryClientProvider, QueryCache } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/hooks/use-auth";
import { usePlanFeatures } from "@/hooks/use-plan-features";
import { useInitData } from "@/hooks/use-init-data";
import { PortalAuthProvider, usePortalAuth } from "@/hooks/use-portal-auth";
import { Layout } from "@/components/layout";
import { ToolsPublicLayout } from "@/components/tools-public-layout";
import { OfflineProvider } from "@/contexts/offline-context";
import { toast } from "@/hooks/use-toast";
import { CookieConsentBanner } from "@/components/cookie-consent-banner";
import { getStoredConsent, isMarketingSitePath } from "@/lib/cookie-consent";
import { subscribeMarketingEvents, trackMarketingEvent } from "@/lib/marketing-analytics";
import { SEOHead } from "@/components/seo-head";
import { COUNTRY_SLUGS } from "@/data/locations";

const CHUNK_RELOAD_ATTEMPTS_KEY = "chunk_reload_attempts";
const ACTIVE_SW_SCRIPT_KEY = "active_sw_script_url";

function getChunkReloadAttempts(): number {
  const raw = Number(sessionStorage.getItem(CHUNK_RELOAD_ATTEMPTS_KEY) || "0");
  return Number.isFinite(raw) && raw >= 0 ? raw : 0;
}

function incrementChunkReloadAttempts(): number {
  const next = getChunkReloadAttempts() + 1;
  sessionStorage.setItem(CHUNK_RELOAD_ATTEMPTS_KEY, String(next));
  return next;
}

function resetChunkReloadAttempts() {
  sessionStorage.removeItem(CHUNK_RELOAD_ATTEMPTS_KEY);
}

async function clearSwAndReload() {
  try {
    localStorage.removeItem(ACTIVE_SW_SCRIPT_KEY);

    if ("serviceWorker" in navigator && navigator.serviceWorker.getRegistrations) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((registration) => registration.unregister()));
    }

    if (window.caches && caches.keys) {
      const keys = await caches.keys();
      await Promise.all(keys.map(k => caches.delete(k)));
    }
  } catch (_) {
    // Ignore — still force a network navigation even if cleanup partially fails.
  }

  const cacheBustedUrl = new URL(window.location.href);
  cacheBustedUrl.searchParams.set("__reload", Date.now().toString());
  window.location.href = cacheBustedUrl.toString();
}

function lazyRetry(importFn: () => Promise<{ default: React.ComponentType<any> }>) {
  return lazy(() =>
    importFn().catch(async (err) => {
      resetChunkReloadAttempts();
      throw err;
    })
  );
}

class ChunkErrorBoundary extends ReactComponent<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };
  static getDerivedStateFromError() { return { hasError: true }; }
  componentDidCatch(error: Error, _info: ErrorInfo) {
    if (error.message?.includes("Loading chunk") || error.message?.includes("Failed to fetch") || error.message?.includes("dynamically imported module") || error.message?.includes("MIME type")) {
      resetChunkReloadAttempts();
    }
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50">
          <div className="text-center space-y-4 max-w-md px-4">
            <p className="text-foreground font-semibold">App update required</p>
            <p className="text-muted-foreground text-sm">We could not load the latest app files. Update now to refresh the app and clear old cached files.</p>
            <div className="flex items-center justify-center gap-2">
              <button className="px-4 py-2 bg-primary text-white rounded-lg text-sm" onClick={() => {
                incrementChunkReloadAttempts();
                clearSwAndReload();
              }}>
                Update Now
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const Login = lazyRetry(() => import("@/pages/login"));
const Dashboard = lazyRetry(() => import("@/pages/dashboard"));
const Customers = lazyRetry(() => import("@/pages/customers"));
const CustomerDetail = lazyRetry(() => import("@/pages/customer-detail"));
const Properties = lazyRetry(() => import("@/pages/properties"));
const PropertyDetail = lazyRetry(() => import("@/pages/property-detail"));
const Appliances = lazyRetry(() => import("@/pages/appliances"));
const ApplianceDetail = lazyRetry(() => import("@/pages/appliance-detail"));
const Jobs = lazyRetry(() => import("@/pages/jobs"));
const JobDetail = lazyRetry(() => import("@/pages/job-detail"));
const ServiceRecordForm = lazyRetry(() => import("@/pages/service-record-form"));
const BreakdownReportForm = lazyRetry(() => import("@/pages/breakdown-report-form"));
const CommissioningRecordForm = lazyRetry(() => import("@/pages/commissioning-record-form"));
const OilTankInspectionForm = lazyRetry(() => import("@/pages/oil-tank-inspection-form"));
const OilTankRiskAssessmentForm = lazyRetry(() => import("@/pages/oil-tank-risk-assessment-form"));
const CombustionAnalysisForm = lazyRetry(() => import("@/pages/combustion-analysis-form"));
const BurnerSetupForm = lazyRetry(() => import("@/pages/burner-setup-form"));
const FireValveTestForm = lazyRetry(() => import("@/pages/fire-valve-test-form"));
const OilLineVacuumTestForm = lazyRetry(() => import("@/pages/oil-line-vacuum-test-form"));
const JobCompletionReportForm = lazyRetry(() => import("@/pages/job-completion-report-form"));
const HeatPumpServiceForm = lazyRetry(() => import("@/pages/heat-pump-service-form"));
const HeatPumpCommissioningForm = lazyRetry(() => import("@/pages/heat-pump-commissioning-form"));
const DhwCylinderCommissioningForm = lazyRetry(() => import("@/pages/dhw-cylinder-commissioning-form"));
const JobFiles = lazyRetry(() => import("@/pages/job-files"));
const JobSignatures = lazyRetry(() => import("@/pages/job-signatures"));
const Reports = lazyRetry(() => import("@/pages/reports"));
const SearchPage = lazyRetry(() => import("@/pages/search"));
const PropertyLookupPage = lazyRetry(() => import("@/pages/property-lookup"));
const AdminUsers = lazyRetry(() => import("@/pages/admin-users"));
const AdminInviteCodes = lazyRetry(() => import("@/pages/admin-invite-codes"));
const AdminLookupOptions = lazyRetry(() => import("@/pages/admin-lookup-options"));
const AdminCompanySettings = lazyRetry(() => import("@/pages/admin-company-settings"));
const AdminBranding = lazyRetry(() => import("@/pages/admin-branding"));
const AdminSocial = lazyRetry(() => import("@/pages/admin-social"));
const AdminSmsTemplates = lazyRetry(() => import("@/pages/admin-sms-templates"));
const AdminEmailTemplates = lazyRetry(() => import("@/pages/admin-email-templates"));
const AdminReassignJobs = lazyRetry(() => import("@/pages/admin-reassign-jobs"));
const AdminInvoiceLog = lazyRetry(() => import("@/pages/admin-invoice-log"));
const AdminStripeConnect = lazyRetry(() => import("@/pages/admin-stripe-connect"));
const AdminPaymentProviders = lazyRetry(() => import("@/pages/admin-payment-providers"));
const AdminAuditLog = lazyRetry(() => import("@/pages/admin-audit-log"));
const TenantReporting = lazyRetry(() => import("@/pages/tenant-reporting"));
const Register = lazyRetry(() => import("@/pages/register"));
const PlatformDashboard = lazyRetry(() => import("@/pages/platform-dashboard"));
const PlatformAnalytics = lazyRetry(() => import("@/pages/platform-analytics"));
const PlatformMarketingAnalytics = lazyRetry(() => import("@/pages/platform-marketing-analytics"));
const PlatformWebsiteAnalytics = lazyRetry(() => import("@/pages/platform-website-analytics"));
const PlatformTenants = lazyRetry(() => import("@/pages/platform-tenants"));
const PlatformCompaniesHouse = lazyRetry(() => import("@/pages/platform-companies-house"));
const PlatformTenantDetail = lazyRetry(() => import("@/pages/platform-tenant-detail"));
const PlatformAnnouncements = lazyRetry(() => import("@/pages/platform-announcements"));
const PlatformAuditLog = lazyRetry(() => import("@/pages/platform-audit-log"));
const PlatformBetaInvites = lazyRetry(() => import("@/pages/platform-beta-invites"));
const PlatformAddons = lazyRetry(() => import("@/pages/platform-addons"));
const PlatformPartnerProducts = lazyRetry(() => import("@/pages/platform-partner-products"));
const PlatformPlans = lazyRetry(() => import("@/pages/platform-plans"));
const PlatformSettingsPage = lazyRetry(() => import("@/pages/platform-settings"));
const PlatformCommunityPage = lazyRetry(() => import("@/pages/platform-community"));
const AdminWebsiteTemplatesPage = lazyRetry(() => import("@/pages/admin-website-templates"));
const SuperadminTemplatesPage = lazyRetry(() => import("@/pages/superadmin-templates"));
const SuperadminTemplateConversionsPage = lazyRetry(() => import("@/pages/superadmin-template-conversions"));
const SuperadminTemplateDetailPage = lazyRetry(() => import("@/pages/superadmin-template-detail"));
const SuperadminTemplatePreviewPage = lazyRetry(() => import("@/pages/superadmin-template-preview"));
const SuperadminDbHousekeepingPage = lazyRetry(() => import("@/pages/superadmin-db-housekeeping"));
const QuickRecord = lazyRetry(() => import("@/pages/quick-record"));
const Enquiries = lazyRetry(() => import("@/pages/enquiries"));
const EnquiryDetail = lazyRetry(() => import("@/pages/enquiry-detail"));
const FollowUps = lazyRetry(() => import("@/pages/follow-ups"));
const SchedulePage = lazyRetry(() => import("@/pages/schedule"));
const LeaveHolidaysPage = lazyRetry(() => import("@/pages/leave-holidays"));
const AccountSettings = lazyRetry(() => import("@/pages/account-settings"));
const OAuthConsent = lazyRetry(() => import("@/pages/oauth-consent"));
const Approvals = lazyRetry(() => import("@/pages/approvals"));
const NotFound = lazyRetry(() => import("@/pages/not-found"));
const Todos = lazyRetry(() => import("@/pages/todos"));
const ShoppingLists = lazyRetry(() => import("@/pages/shopping-lists"));
const Community = lazyRetry(() => import("@/pages/community"));
const Invoices = lazyRetry(() => import("@/pages/invoices"));
const Expenses = lazyRetry(() => import("@/pages/expenses"));
const InvoiceDetail = lazyRetry(() => import("@/pages/invoice-detail"));
const HelpPage = lazyRetry(() => import("@/pages/help"));
const GettingStartedPage = lazyRetry(() => import("@/pages/getting-started"));
const SupportTicketsPage = lazyRetry(() => import("@/pages/support-tickets"));
const PlatformSupportTicketsPage = lazyRetry(() => import("@/pages/platform-support-tickets"));

const WebsiteSetup = lazyRetry(() => import("@/pages/website-setup"));
const WebsitePages = lazyRetry(() => import("@/pages/website-pages"));
const WebsitePageEditor = lazyRetry(() => import("@/pages/website-page-editor"));
const WebsiteDomain = lazyRetry(() => import("@/pages/website-domain"));
const WebsiteSettings = lazyRetry(() => import("@/pages/website-settings"));
const WebsiteBlog = lazyRetry(() => import("@/pages/website-blog"));
const WebsiteBlogEditor = lazyRetry(() => import("@/pages/website-blog-editor"));
const WebsiteGallery = lazyRetry(() => import("@/pages/website-gallery"));
const WebsiteLlms = lazyRetry(() => import("@/pages/website-llms"));
const WebsitePreview = lazyRetry(() => import("@/pages/website-preview"));
const WebsiteAnalytics = lazyRetry(() => import("@/pages/website-analytics"));
const WebsiteIndexNow = lazyRetry(() => import("@/pages/website-indexnow"));
const WebsiteBuilderEditor = lazyRetry(() => import("@/pages/website-builder"));

const BookingSetup = lazyRetry(() => import("@/pages/booking-setup"));
const Bookings = lazyRetry(() => import("@/pages/bookings"));
const BookingConvertPage = lazyRetry(() => import("@/pages/booking-convert"));
const ReviewRequests = lazyRetry(() => import("@/pages/review-requests"));
const MaintenancePlans = lazyRetry(() => import("@/pages/maintenance-plans"));
const EmailCampaigns = lazyRetry(() => import("@/pages/email-campaigns"));
const MissedCallSettings = lazyRetry(() => import("@/pages/missed-call-settings"));
const ResetPassword = lazyRetry(() => import("@/pages/reset-password"));

const ToolsIndex = lazyRetry(() => import("@/pages/tools/index"));
const RadiatorSizing = lazyRetry(() => import("@/pages/tools/radiator-sizing"));
const OilTankLocation = lazyRetry(() => import("@/pages/tools/oil-tank-location"));
const VentilationCalculator = lazyRetry(() => import("@/pages/tools/ventilation-calculator"));
const FlueSiting = lazyRetry(() => import("@/pages/tools/flue-siting"));
const GasFlueSiting = lazyRetry(() => import("@/pages/tools/gas-flue-siting"));
const CondensatePipe = lazyRetry(() => import("@/pages/tools/condensate-pipe"));
const ExpansionVessel = lazyRetry(() => import("@/pages/tools/expansion-vessel"));
const PumpHead = lazyRetry(() => import("@/pages/tools/pump-head"));
const HotWaterCost = lazyRetry(() => import("@/pages/tools/hot-water-cost"));

const PortalLogin = lazyRetry(() => import("@/pages/portal/portal-login"));
const PortalRegister = lazyRetry(() => import("@/pages/portal/portal-register"));
const PortalDashboard = lazyRetry(() => import("@/pages/portal/portal-dashboard"));
const PortalProperties = lazyRetry(() => import("@/pages/portal/portal-properties"));
const PortalPropertyDetail = lazyRetry(() => import("@/pages/portal/portal-property-detail"));
const PortalJobs = lazyRetry(() => import("@/pages/portal/portal-jobs"));
const PortalJobDetail = lazyRetry(() => import("@/pages/portal/portal-job-detail"));
const PortalInvoices = lazyRetry(() => import("@/pages/portal/portal-invoices"));

const HomePage = lazyRetry(() => import("@/pages/marketing/home"));
const FeaturesPage = lazyRetry(() => import("@/pages/marketing/features"));
const PricingPage = lazyRetry(() => import("@/pages/marketing/pricing"));
const AboutPage = lazyRetry(() => import("@/pages/marketing/about"));
const ContactPage = lazyRetry(() => import("@/pages/marketing/contact"));
const TradeLandingPage = lazyRetry(() => import("@/pages/marketing/trade-landing"));
const IndustriesPage = lazyRetry(() => import("@/pages/marketing/industries"));
const AlternativesPage = lazyRetry(() => import("@/pages/marketing/alternatives"));
const ComparisonPage = lazyRetry(() => import("@/pages/marketing/comparison"));
const BlogIndex = lazyRetry(() => import("@/pages/marketing/blog-index"));
const BlogPostPage = lazyRetry(() => import("@/pages/marketing/blog-post"));
const PrivacyPolicyPage = lazyRetry(() => import("@/pages/marketing/privacy-policy"));
const TermsOfServicePage = lazyRetry(() => import("@/pages/marketing/terms-of-service"));
const DirectoryPage = lazyRetry(() => import("@/pages/marketing/directory"));
const BusinessProfilePage = lazyRetry(() => import("@/pages/marketing/business-profile"));
const LocationPage = lazyRetry(() => import("@/pages/marketing/location"));
const LocationHubPage = lazyRetry(() => import("@/pages/marketing/location-hub"));

const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (_error) => {},
  }),
  defaultOptions: {
    queries: {
      retry: (failureCount, error) => {
        const status = (error as { status?: number })?.status;
        if (status === 401 || status === 403) return false;
        return failureCount < 1;
      },
      refetchOnWindowFocus: true,
      staleTime: 1000 * 60 * 2,
      gcTime: 1000 * 60 * 30,
    },
  },
});

const PageFallback = () => (
  <div className="min-h-screen flex items-center justify-center bg-slate-50">
    <div className="animate-pulse flex flex-col items-center">
      <div className="w-12 h-12 bg-primary rounded-xl mb-4" />
      <div className="h-4 w-32 bg-slate-200 rounded" />
    </div>
  </div>
);

function getSafeNextPathFromSearch(search: string): string | null {
  if (!search) return null;

  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const raw = params.get("next");
  if (!raw) return null;

  // Only allow app-internal relative paths.
  if (!raw.startsWith("/") || raw.startsWith("//")) return null;
  return raw;
}

function AccountLoadError() {
  const { error, isFetching, refetch } = useInitData();
  const { signOut } = useAuth();
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
      <div role="alert" className="w-full max-w-md rounded-xl border bg-background p-6 space-y-4 text-center">
        <h1 className="text-xl font-bold">Unable to load your account</h1>
        <p className="text-sm text-muted-foreground">
          {error instanceof Error && error.message !== "unauthorized" ? error.message : "Your account details could not be loaded. Please retry or sign in again."}
        </p>
        <button type="button" onClick={() => void refetch()} disabled={isFetching} className="w-full rounded-lg bg-primary p-3 text-primary-foreground disabled:opacity-50">
          {isFetching ? "Retrying..." : "Try Again"}
        </button>
        <button type="button" onClick={signOut} className="block w-full text-sm text-primary">Sign Out &amp; Sign In Again</button>
      </div>
    </div>
  );
}

function ProtectedRoute({ component: Component, roles, requiredFeature }: { component: React.ComponentType; roles?: string[]; requiredFeature?: "job_management" | "website_builder" | "geo_mapping" }) {
  const { session, isLoading, profile, mfaPending } = useAuth();
  const { hasFeature } = usePlanFeatures();
  const isReadOnlySupportMode = !!localStorage.getItem("superadmin_readonly_tenant_id");
  const { isLoading: accountLoading } = useInitData();

  if (isLoading) return <PageFallback />;
  if (!session || mfaPending) {
    const nextPath = `${window.location.pathname}${window.location.search || ""}`;
    return <Redirect to={`/login?next=${encodeURIComponent(nextPath)}`} />;
  }

  if (accountLoading) return <PageFallback />;
  if (!profile) return <AccountLoadError />;

  if (requiredFeature && !hasFeature(requiredFeature)) {
    if (requiredFeature === "job_management") {
      return <Redirect to={hasFeature("website_builder") ? "/website" : "/billing"} />;
    }
    return <Redirect to={hasFeature("job_management") ? "/" : "/billing"} />;
  }

  if (roles) {
    if (!profile) return <PageFallback />;
    const hasRole = roles.includes(profile.role) || (isReadOnlySupportMode && profile.role === "super_admin");
    if (!hasRole) return <Redirect to="/" />;
  }

  return (
    <Layout>
      <Suspense fallback={<div className="flex-1 flex items-center justify-center"><div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin" /></div>}>
        <Component />
      </Suspense>
    </Layout>
  );
}

function PublicToolRoute({ component: Component }: { component: React.ComponentType }) {
  const { session, isLoading } = useAuth();
  if (isLoading) return <PageFallback />;
  if (session) {
    return (
      <Layout>
        <Suspense fallback={<div className="flex-1 flex items-center justify-center"><div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin" /></div>}>
          <Component />
        </Suspense>
      </Layout>
    );
  }
  return (
    <ToolsPublicLayout>
      <Suspense fallback={<div className="flex items-center justify-center py-20"><div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin" /></div>}>
        <Component />
      </Suspense>
    </ToolsPublicLayout>
  );
}

function PublicPage<P extends Record<string, unknown>>({ component: Component, ...props }: { component: React.ComponentType<P> } & P) {  return (
    <Suspense fallback={<PageFallback />}>
      <Component {...(props as unknown as P)} />
    </Suspense>
  );
}

function RegisterRoute() {
  const { session, signOut } = useAuth();
  const [signingOut, setSigningOut] = useState(false);
  const inviteCode = new URLSearchParams(window.location.search).get("code");

  if (session && inviteCode) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-slate-50">
        <div className="max-w-md w-full bg-background border border-border rounded-2xl shadow-sm p-6 text-center space-y-4">
          <h1 className="text-xl font-display font-bold">You're already signed in</h1>
          <p className="text-sm text-muted-foreground">
            You're currently signed in as <strong>{session.user.email}</strong>. To accept this invite as a
            different account, sign out first, then reopen the invite link (or use a private/incognito window).
          </p>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              disabled={signingOut}
              onClick={() => { setSigningOut(true); signOut(); }}
              className="w-full h-11 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-60"
            >
              {signingOut ? "Signing out..." : "Sign Out & Accept Invite"}
            </button>
            <a href="/" className="w-full h-11 flex items-center justify-center rounded-lg border border-border font-medium">
              Go to Dashboard Instead
            </a>
          </div>
        </div>
      </div>
    );
  }

  return session ? <Redirect to="/" /> : <Register />;
}

function RootRoute() {
  const { session, isLoading, mfaPending, profile, profileReady } = useAuth();
  const { hasFeature } = usePlanFeatures();
  const isReadOnlySupportMode = !!localStorage.getItem("superadmin_readonly_tenant_id");

  if (isLoading) return <PageFallback />;
  if (mfaPending) return <Redirect to="/login" />;

  if (session && !profileReady) return <PageFallback />;
  if (session && !profile) return <AccountLoadError />;

  if (session && profile?.role === "super_admin" && !isReadOnlySupportMode) {
    return <Redirect to="/platform" />;
  }

  if (session && !hasFeature("job_management") && hasFeature("website_builder")) {
    return <Redirect to="/website" />;
  }

  if (session) {
    return (
      <Layout>
        <Dashboard />
      </Layout>
    );
  }

  return (
    <Suspense fallback={<PageFallback />}>
      <HomePage />
    </Suspense>
  );
}

function PortalProtectedRoute({ component: Component }: { component: React.ComponentType }) {
  const { session, isLoading } = usePortalAuth();
  const [location] = useLocation();

  if (isLoading) return <PageFallback />;
  if (!session) {
    const next = location !== "/portal/login" ? `?next=${encodeURIComponent(location)}` : "";
    return <Redirect to={`/portal/login${next}`} />;
  }

  return (
    <Suspense fallback={<div className="flex-1 flex items-center justify-center"><div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin" /></div>}>
      <Component />
    </Suspense>
  );
}

// ─── Stable module-level route components ────────────────────────────────────
// Inline arrow functions like `() => <ProtectedRoute component={X} />` inside
// AppRouter create a new component type on every render, causing React to
// unmount and remount the page (resetting all local state). Defining wrappers
// here gives every route a permanent stable identity.

function protect(C: React.ComponentType, roles?: string[]) {
  return function ProtectedPage() { return <ProtectedRoute component={C} roles={roles} />; };
}
function protectFeature(C: React.ComponentType, requiredFeature: "job_management" | "website_builder" | "geo_mapping", roles?: string[]) {
  return function ProtectedFeaturePage() { return <ProtectedRoute component={C} roles={roles} requiredFeature={requiredFeature} />; };
}
function pub(C: React.ComponentType, extra?: Record<string, unknown>) {
  return function PublicPageRoute() { return <PublicPage component={C} {...(extra as Record<string, unknown>)} />; };
}
function tool(C: React.ComponentType) {
  return function ToolRoute() { return <PublicToolRoute component={C} />; };
}
function portalPage(C: React.ComponentType) {
  return function PortalRoute() { return <PortalProtectedRoute component={C} />; };
}

function portalStandalonePage(C: React.ComponentType) {
  return function PortalStandaloneRoute() {
    return (
      <PortalAuthProvider>
        <Suspense fallback={<PageFallback />}>
          <C />
        </Suspense>
      </PortalAuthProvider>
    );
  };
}

const PortalLoginRoute = () => <Suspense fallback={<PageFallback />}><PortalLogin /></Suspense>;
const PortalRegisterRoute = () => <Suspense fallback={<PageFallback />}><PortalRegister /></Suspense>;
const PortalDashboardRoute = portalPage(PortalDashboard);
const PortalPropertiesRoute = portalPage(PortalProperties);
const PortalPropertyDetailRoute = portalPage(PortalPropertyDetail);
const PortalJobsRoute = portalPage(PortalJobs);
const PortalJobDetailRoute = portalPage(PortalJobDetail);
const PortalInvoicesRoute = portalPage(PortalInvoices);
const PortalJobDetailStandaloneRoute = portalStandalonePage(PortalJobDetail);
const PortalPropertyDetailStandaloneRoute = portalStandalonePage(PortalPropertyDetail);

const FeaturesRoute = pub(FeaturesPage);
const PricingRoute = pub(PricingPage);
const AboutRoute = pub(AboutPage);
const ContactRoute = pub(ContactPage);
const BlogRoute = pub(BlogIndex);
const BlogPostRoute = pub(BlogPostPage);
const GasEngineerRoute = pub(TradeLandingPage, { slug: "gas-engineer-software" });
const BoilerServiceRoute = pub(TradeLandingPage, { slug: "boiler-service-management-software" });
const JobMgmtHeatingRoute = pub(TradeLandingPage, { slug: "job-management-software-heating-engineers" });
const OilEngineerRoute = pub(TradeLandingPage, { slug: "oil-engineer-software" });
const HeatPumpEngineerRoute = pub(TradeLandingPage, { slug: "heat-pump-engineer-software" });
const PlumberRoute = pub(TradeLandingPage, { slug: "plumber-software" });
const LandlordGasRoute = pub(TradeLandingPage, { slug: "landlord-gas-safety-software" });
const SoleTraderRoute = pub(TradeLandingPage, { slug: "sole-trader-software" });
const HeatingCompanyRoute = pub(TradeLandingPage, { slug: "heating-company-software" });
const InvoicingSoftwareRoute = pub(TradeLandingPage, { slug: "invoicing-software" });
const SchedulingSoftwareRoute = pub(TradeLandingPage, { slug: "scheduling-software" });
const QuotingSoftwareRoute = pub(TradeLandingPage, { slug: "quoting-software" });
const BestJobMgmtRoute = pub(TradeLandingPage, { slug: "best-job-management-software-for-trades" });
const IndustriesRoute = pub(IndustriesPage);
const AlternativesRoute = pub(AlternativesPage);
const ComparisonRoute = pub(ComparisonPage);
const FindRoute = pub(DirectoryPage);
const LocationRoute = pub(LocationPage);
function FindSlugRoute() {
  const params = useParams();
  const slug = params.slug ?? "";
  // Single-segment /find/:slug is either a country hub (/find/england) or a
  // business profile. Country slugs take precedence.
  return COUNTRY_SLUGS.includes(slug)
    ? <PublicPage component={LocationHubPage} />
    : <PublicPage component={BusinessProfilePage} />;
}
const PrivacyRoute = pub(PrivacyPolicyPage);
const TermsRoute = pub(TermsOfServicePage);

const CustomersRoute = protectFeature(Customers, "job_management");
const CustomerDetailRoute = protectFeature(CustomerDetail, "job_management");
const PropertiesRoute = protectFeature(Properties, "job_management");
const PropertyDetailRoute = protectFeature(PropertyDetail, "job_management");
const AppliancesRoute = protectFeature(Appliances, "job_management");
const ApplianceDetailRoute = protectFeature(ApplianceDetail, "job_management");
const JobsRoute = protectFeature(Jobs, "job_management");
const JobDetailRoute = protectFeature(JobDetail, "job_management");
const ServiceRecordRoute = protectFeature(ServiceRecordForm, "job_management");
const OilServiceRecordRoute = protectFeature(() => {
  const search = useSearch();
  return <ServiceRecordForm key={search} oil />;
}, "job_management");
const BreakdownReportRoute = protectFeature(BreakdownReportForm, "job_management");
const CommissioningRoute = protectFeature(CommissioningRecordForm, "job_management");
const OilTankInspectionRoute = protectFeature(OilTankInspectionForm, "job_management");
const OilTankRiskAssessmentRoute = protectFeature(OilTankRiskAssessmentForm, "job_management");
const CombustionAnalysisRoute = protectFeature(CombustionAnalysisForm, "job_management");
const BurnerSetupRoute = protectFeature(BurnerSetupForm, "job_management");
const FireValveTestRoute = protectFeature(FireValveTestForm, "job_management");
const OilLineVacuumTestRoute = protectFeature(OilLineVacuumTestForm, "job_management");
const JobCompletionRoute = protectFeature(JobCompletionReportForm, "job_management");
const HeatPumpServiceRoute = protectFeature(HeatPumpServiceForm, "job_management");
const HeatPumpCommissioningRoute = protectFeature(HeatPumpCommissioningForm, "job_management");
const DhwCylinderCommissioningRoute = protectFeature(DhwCylinderCommissioningForm, "job_management");
const JobFilesRoute = protectFeature(JobFiles, "job_management");
const JobSignaturesRoute = protectFeature(JobSignatures, "job_management");
const ScheduleRoute = protectFeature(SchedulePage, "job_management");
const LeaveHolidaysRoute = protectFeature(LeaveHolidaysPage, "job_management");
const FollowUpsRoute = protectFeature(FollowUps, "job_management");
const EnquiriesRoute = protectFeature(Enquiries, "job_management");
const EnquiryDetailRoute = protectFeature(EnquiryDetail, "job_management");
const QuickRecordRoute = protectFeature(QuickRecord, "job_management");
const SearchRoute = protectFeature(SearchPage, "job_management");
const PropertyLookupRoute = protectFeature(PropertyLookupPage, "geo_mapping");
const ReportsRoute = protectFeature(Reports, "job_management");
const AdminCompanySettingsRoute = protect(AdminCompanySettings);
const AdminBrandingRoute = protect(AdminBranding);
const AdminUsersRoute = protect(AdminUsers);
const AdminInviteCodesRoute = protect(AdminInviteCodes);
const AdminLookupOptionsRoute = protect(AdminLookupOptions);
const AdminSocialRoute = protect(AdminSocial, ["admin", "super_admin"]);
const AdminSmsTemplatesRoute = protect(AdminSmsTemplates, ["admin", "super_admin"]);
const AdminEmailTemplatesRoute = protect(AdminEmailTemplates, ["admin", "super_admin"]);
const AdminReassignJobsRoute = protect(AdminReassignJobs, ["admin"]);
const AdminInvoiceLogRoute = protect(AdminInvoiceLog, ["admin", "office_staff", "bookkeeper", "accountant"]);
const AdminStripeConnectRoute = protect(AdminStripeConnect, ["admin"]);
const AdminPaymentProvidersRoute = protect(AdminPaymentProviders, ["admin"]);
const AdminAuditLogRoute = protect(AdminAuditLog, ["admin"]);
const TenantReportingRoute = protect(TenantReporting);
const AccountRoute = protect(AccountSettings);
const OAuthConsentRoute = protect(OAuthConsent);
const TodosRoute = protect(Todos);
const ShoppingListsRoute = protect(ShoppingLists);
const CommunityRoute = protect(Community);
const InvoicesRoute = protectFeature(Invoices, "job_management");
const ExpensesRoute = protectFeature(Expenses, "job_management");
const InvoiceDetailRoute = protectFeature(InvoiceDetail, "job_management");
const ApprovalsRoute = protectFeature(Approvals, "job_management", ["admin", "office_staff", "bookkeeper", "accountant", "super_admin"]);
const HelpRoute = protect(HelpPage);
const GettingStartedRoute = protect(GettingStartedPage);
const SupportTicketsRoute = protect(SupportTicketsPage);
const WebsiteSetupRoute = protectFeature(WebsiteSetup, "website_builder");
const WebsitePagesRoute = protectFeature(WebsitePages, "website_builder");
const WebsitePageEditorRoute = protectFeature(WebsitePageEditor, "website_builder");
const WebsiteDomainRoute = protectFeature(WebsiteDomain, "website_builder");
const WebsiteSettingsRoute = protectFeature(WebsiteSettings, "website_builder");
const WebsiteBlogRoute = protectFeature(WebsiteBlog, "website_builder");
const WebsiteBlogEditorRoute = protectFeature(WebsiteBlogEditor, "website_builder");
const WebsiteGalleryRoute = protectFeature(WebsiteGallery, "website_builder");
const WebsiteLlmsRoute = protectFeature(WebsiteLlms, "website_builder");
const WebsitePreviewRoute = protectFeature(WebsitePreview, "website_builder");
const WebsiteAnalyticsRoute = protectFeature(WebsiteAnalytics, "website_builder");
const WebsiteIndexNowRoute = protectFeature(WebsiteIndexNow, "website_builder");
const WebsiteBuilderEditorRoute = protectFeature(WebsiteBuilderEditor, "website_builder");
const BookingSetupRoute = protect(BookingSetup, ["admin", "super_admin"]);
const BookingReviewRoute = protect(Bookings, ["admin", "office_staff", "super_admin"]);
const BookingConvertRoute = protect(BookingConvertPage, ["admin", "office_staff", "super_admin"]);
const ReviewRequestsRoute = protectFeature(ReviewRequests, "website_builder");
const MaintenancePlansRoute = protectFeature(MaintenancePlans, "website_builder");
const EmailCampaignsRoute = protectFeature(EmailCampaigns, "website_builder");
const MissedCallRoute = protectFeature(MissedCallSettings, "website_builder");
const ToolsIndexRoute = tool(ToolsIndex);
const RadiatorSizingRoute = tool(RadiatorSizing);
const OilTankLocationRoute = tool(OilTankLocation);
const VentilationCalculatorRoute = tool(VentilationCalculator);
const FlueSitingRoute = tool(FlueSiting);
const GasFlueSitingRoute = tool(GasFlueSiting);
const CondensatePipeRoute = tool(CondensatePipe);
const ExpansionVesselRoute = tool(ExpansionVessel);
const PumpHeadRoute = tool(PumpHead);
const HotWaterCostRoute = tool(HotWaterCost);
const PlatformDashboardRoute = protect(PlatformDashboard, ["super_admin"]);
const PlatformAnalyticsRoute = protect(PlatformAnalytics, ["super_admin"]);
const PlatformMarketingAnalyticsRoute = protect(PlatformMarketingAnalytics, ["super_admin"]);
const PlatformWebsiteAnalyticsRoute = protect(PlatformWebsiteAnalytics, ["super_admin"]);
const PlatformTenantDetailRoute = protect(PlatformTenantDetail, ["super_admin"]);
const PlatformTenantsRoute = protect(PlatformTenants, ["super_admin"]);
const PlatformCompaniesHouseRoute = protect(PlatformCompaniesHouse, ["super_admin"]);
const PlatformAddonsRoute = protect(PlatformAddons, ["super_admin"]);
const PlatformPartnerProductsRoute = protect(PlatformPartnerProducts, ["super_admin"]);
const PlatformPlansRoute = protect(PlatformPlans, ["super_admin"]);
const PlatformAnnouncementsRoute = protect(PlatformAnnouncements, ["super_admin"]);
const PlatformBetaInvitesRoute = protect(PlatformBetaInvites, ["super_admin"]);
const PlatformAuditLogRoute = protect(PlatformAuditLog, ["super_admin"]);
const PlatformSettingsRoute = protect(PlatformSettingsPage, ["super_admin"]);
const AdminWebsiteTemplatesRoute = protect(AdminWebsiteTemplatesPage, ["super_admin"]);
const PlatformCommunityRoute = protect(PlatformCommunityPage, ["super_admin"]);
const SuperadminTemplatesRoute = protect(SuperadminTemplatesPage, ["super_admin"]);
const SuperadminTemplateConversionsRoute = protect(SuperadminTemplateConversionsPage, ["super_admin"]);
const SuperadminTemplateDetailRoute = protect(SuperadminTemplateDetailPage, ["super_admin"]);
const SuperadminTemplatePreviewRoute = protect(SuperadminTemplatePreviewPage, ["super_admin"]);
const SuperadminDbHousekeepingRoute = protect(SuperadminDbHousekeepingPage, ["super_admin"]);
const AdminWebsiteTemplatePreviewRoute = protect(lazyRetry(() => import("@/pages/admin-website-template-preview")), ["super_admin"]);
const PlatformSupportTicketsRoute = protect(PlatformSupportTicketsPage, ["super_admin"]);
const NotFoundRoute = () => <Suspense fallback={<PageFallback />}><NotFound /></Suspense>;

function DebugPushNotificationPage() {
  const [status, setStatus] = useState("Ready");

  const sendDebugNotification = async () => {
    if (!("Notification" in window)) {
      setStatus("This browser does not support notifications.");
      return;
    }

    if (Notification.permission === "default") {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setStatus("Notification permission was not granted.");
        return;
      }
    }

    if (Notification.permission !== "granted") {
      setStatus("Notification permission is required to test this flow.");
      return;
    }

    if (!("serviceWorker" in navigator)) {
      setStatus("Service worker support is unavailable in this browser.");
      return;
    }

    try {
      const registration = await navigator.serviceWorker.ready;
      await registration.showNotification("Debug: New Enquiry", {
        body: "Tap this to confirm the popup opens the enquiry page.",
        tag: "debug-enquiry-popup",
        icon: "/icon-192.png",
        badge: "/icon-192.png",
        data: {
          url: "/enquiries",
        },
      });
      setStatus("Debug notification sent. Tap it to confirm the popup opens successfully.");
    } catch (err) {
      console.error("[debug-push] failed to send notification:", err);
      setStatus("Failed to send the debug notification. Check service worker registration and permissions.");
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4 py-12">
      <div className="max-w-lg w-full rounded-xl border border-border bg-card p-6 shadow-sm">
        <p className="text-xs uppercase tracking-[0.18em] text-muted-foreground mb-2">Debug</p>
        <h1 className="text-2xl font-semibold mb-3">Push popup test</h1>
        <p className="text-sm text-muted-foreground mb-5">
          This simulates a new enquiry notification and uses the same service worker click handler used by live alerts.
        </p>

        <button
          type="button"
          onClick={sendDebugNotification}
          className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 transition-opacity"
        >
          Send debug enquiry popup
        </button>

        <p className="mt-4 text-sm text-muted-foreground">Status: {status}</p>
        <p className="mt-2 text-xs text-muted-foreground">
          Target route: /enquiries
        </p>
      </div>
    </div>
  );
}

function PortalRoutes() {
  return (
    <PortalAuthProvider>
      <Suspense fallback={<PageFallback />}>
        <Switch>
          <Route path="/portal/login" component={PortalLoginRoute} />
          <Route path="/portal/register" component={PortalRegisterRoute} />
          <Route path="/portal/jobs/:id" component={PortalJobDetailRoute} />
          <Route path="/portal/jobs" component={PortalJobsRoute} />
          <Route path="/portal/properties/:id" component={PortalPropertyDetailRoute} />
          <Route path="/portal/properties" component={PortalPropertiesRoute} />
          <Route path="/portal/invoices" component={PortalInvoicesRoute} />
          <Route path="/portal" component={PortalDashboardRoute} />
        </Switch>
      </Suspense>
    </PortalAuthProvider>
  );
}

function AppRouter() {
  const { session, mfaPending } = useAuth();
  const isReadOnlySupportMode = !!localStorage.getItem("superadmin_readonly_tenant_id");
  const loginNextPath = getSafeNextPathFromSearch(window.location.search);

  return (
    <Suspense fallback={<PageFallback />}>
      <Switch>
        <Route path="/portal/properties/:id" component={PortalPropertyDetailStandaloneRoute} />
        <Route path="/portal/jobs/:id" component={PortalJobDetailStandaloneRoute} />
        <Route path="/portal/:rest*" component={PortalRoutes} />
        <Route path="/portal" component={PortalRoutes} />

        {isReadOnlySupportMode && <Route path="/platform/:rest*">{() => <Redirect to="/" />}</Route>}

        <Route path="/login">
          {session && !mfaPending ? <Redirect to={loginNextPath || "/"} /> : <Login />}
        </Route>

        <Route path="/reset-password">
          <ResetPassword />
        </Route>

        <Route path="/register" component={RegisterRoute} />

        <Route path="/dashboard">{() => <Redirect to="/" />}</Route>
        <Route path="/debug/push-test" component={DebugPushNotificationPage} />

        <Route path="/" component={RootRoute} />

        <Route path="/features" component={FeaturesRoute} />
        <Route path="/pricing" component={PricingRoute} />
        <Route path="/about" component={AboutRoute} />
        <Route path="/contact" component={ContactRoute} />
        <Route path="/blog" component={BlogRoute} />
        <Route path="/blog/:slug" component={BlogPostRoute} />
        <Route path="/gas-engineer-software" component={GasEngineerRoute} />
        <Route path="/boiler-service-management-software" component={BoilerServiceRoute} />
        <Route path="/job-management-software-heating-engineers" component={JobMgmtHeatingRoute} />
        <Route path="/oil-engineer-software" component={OilEngineerRoute} />
        <Route path="/heat-pump-engineer-software" component={HeatPumpEngineerRoute} />
        <Route path="/plumber-software" component={PlumberRoute} />
        <Route path="/landlord-gas-safety-software" component={LandlordGasRoute} />
        <Route path="/sole-trader-software" component={SoleTraderRoute} />
        <Route path="/heating-company-software" component={HeatingCompanyRoute} />
        <Route path="/invoicing-software" component={InvoicingSoftwareRoute} />
        <Route path="/scheduling-software" component={SchedulingSoftwareRoute} />
        <Route path="/quoting-software" component={QuotingSoftwareRoute} />
        <Route path="/best-job-management-software-for-trades" component={BestJobMgmtRoute} />
        <Route path="/industries" component={IndustriesRoute} />
        <Route path="/alternatives" component={AlternativesRoute} />
        <Route path="/compare/:slug" component={ComparisonRoute} />
        <Route path="/find" component={FindRoute} />
        <Route path="/find/:country/:town" component={LocationRoute} />
        <Route path="/find/:slug" component={FindSlugRoute} />
        <Route path="/privacy-policy" component={PrivacyRoute} />
        <Route path="/terms-of-service" component={TermsRoute} />

        <Route path="/customers" component={CustomersRoute} />
        <Route path="/customers/:id" component={CustomerDetailRoute} />

        <Route path="/properties" component={PropertiesRoute} />
        <Route path="/properties/:id" component={PropertyDetailRoute} />

        <Route path="/appliances" component={AppliancesRoute} />
        <Route path="/appliances/:id" component={ApplianceDetailRoute} />

        <Route path="/jobs" component={JobsRoute} />
        <Route path="/jobs/:id" component={JobDetailRoute} />
        <Route path="/jobs/:jobId/service-record" component={ServiceRecordRoute} />
        <Route path="/jobs/:jobId/oil-service-record" component={OilServiceRecordRoute} />
        <Route path="/jobs/:jobId/breakdown-report" component={BreakdownReportRoute} />
        <Route path="/jobs/:jobId/commissioning" component={CommissioningRoute} />
        <Route path="/jobs/:jobId/oil-tank-inspection" component={OilTankInspectionRoute} />
        <Route path="/jobs/:jobId/oil-tank-risk-assessment" component={OilTankRiskAssessmentRoute} />
        <Route path="/jobs/:jobId/combustion-analysis" component={CombustionAnalysisRoute} />
        <Route path="/jobs/:jobId/burner-setup" component={BurnerSetupRoute} />
        <Route path="/jobs/:jobId/fire-valve-test" component={FireValveTestRoute} />
        <Route path="/jobs/:jobId/oil-line-vacuum-test" component={OilLineVacuumTestRoute} />
        <Route path="/jobs/:jobId/job-completion" component={JobCompletionRoute} />
        <Route path="/jobs/:jobId/heat-pump-service" component={HeatPumpServiceRoute} />
        <Route path="/jobs/:jobId/heat-pump-commissioning" component={HeatPumpCommissioningRoute} />
        <Route path="/jobs/:jobId/dhw-cylinder-commissioning" component={DhwCylinderCommissioningRoute} />
        <Route path="/jobs/:jobId/files" component={JobFilesRoute} />
        <Route path="/jobs/:jobId/signatures" component={JobSignaturesRoute} />

        <Route path="/schedule" component={ScheduleRoute} />
        <Route path="/leave-holidays" component={LeaveHolidaysRoute} />
        <Route path="/follow-ups" component={FollowUpsRoute} />
        <Route path="/enquiries" component={EnquiriesRoute} />
        <Route path="/enquiries/:id" component={EnquiryDetailRoute} />
        <Route path="/quick-record" component={QuickRecordRoute} />
        <Route path="/search" component={SearchRoute} />
        <Route path="/property-lookup" component={PropertyLookupRoute} />
        <Route path="/reporting" component={TenantReportingRoute} />
        <Route path="/reports">{() => <Redirect to="/reporting?tab=reports" />}</Route>

        <Route path="/admin/company-settings" component={AdminCompanySettingsRoute} />
        <Route path="/admin/branding" component={AdminBrandingRoute} />
        <Route path="/admin/users">{() => <Redirect to="/admin/company-settings?tab=team&teamTab=team" />}</Route>
        <Route path="/admin/invite-codes" component={AdminInviteCodesRoute} />
        <Route path="/admin/lookup-options" component={AdminLookupOptionsRoute} />
        <Route path="/admin/social" component={AdminSocialRoute} />
        <Route path="/admin/sms-templates" component={AdminSmsTemplatesRoute} />
        <Route path="/admin/email-templates" component={AdminEmailTemplatesRoute} />
        <Route path="/admin/reassign-jobs" component={AdminReassignJobsRoute} />
        <Route path="/admin/job-types">{() => <Redirect to="/admin/company-settings?tab=catalogue" />}</Route>
        <Route path="/admin/invoice-log" component={AdminInvoiceLogRoute} />
        <Route path="/admin/stripe-connect" component={AdminStripeConnectRoute} />
        <Route path="/admin/payment-providers" component={AdminPaymentProvidersRoute} />
        <Route path="/admin/audit-log">{() => <Redirect to="/reporting?tab=audit" />}</Route>

        <Route path="/billing">{() => <Redirect to="/admin/company-settings?tab=finance&financeTab=plans" />}</Route>
        <Route path="/account" component={AccountRoute} />
        <Route path="/oauth/consent" component={OAuthConsentRoute} />
        <Route path="/todos" component={TodosRoute} />
        <Route path="/shopping-lists" component={ShoppingListsRoute} />
        <Route path="/community" component={CommunityRoute} />
        <Route path="/invoices" component={InvoicesRoute} />
        <Route path="/expenses" component={ExpensesRoute} />
        <Route path="/invoices/:id" component={InvoiceDetailRoute} />
        <Route path="/approvals" component={ApprovalsRoute} />
          <Route path="/getting-started" component={GettingStartedRoute} />
        <Route path="/help" component={HelpRoute} />
  <Route path="/support" component={SupportTicketsRoute} />

        <Route path="/website" component={WebsiteSetupRoute} />
        <Route path="/website/templates">{() => <Redirect to="/website" />}</Route>
        <Route path="/website/preview" component={WebsitePreviewRoute} />
        <Route path="/website/pages" component={WebsitePagesRoute} />
        <Route path="/website/pages/:pageId" component={WebsitePageEditorRoute} />
        <Route path="/website/builder" component={WebsiteBuilderEditorRoute} />
        <Route path="/website/domain" component={WebsiteDomainRoute} />
        <Route path="/website/settings" component={WebsiteSettingsRoute} />
        <Route path="/website/llms" component={WebsiteLlmsRoute} />
        <Route path="/website/gallery" component={WebsiteGalleryRoute} />
        <Route path="/website/analytics">{() => <Redirect to="/reporting?tab=analytics" />}</Route>
        <Route path="/website/forms">{() => { window.location.replace("/website/settings?tab=forms"); return null; }}</Route>
        <Route path="/website/blog" component={WebsiteBlogRoute} />
        <Route path="/website/blog/:id" component={WebsiteBlogEditorRoute} />
        <Route path="/website/indexnow" component={WebsiteIndexNowRoute} />

        <Route path="/booking" component={BookingReviewRoute} />
        <Route path="/booking/review" component={BookingReviewRoute} />
        <Route path="/booking/review/:id/convert" component={BookingConvertRoute} />
        <Route path="/booking/setup" component={BookingSetupRoute} />
        <Route path="/review-requests" component={ReviewRequestsRoute} />

        <Route path="/maintenance" component={MaintenancePlansRoute} />
        <Route path="/campaigns" component={EmailCampaignsRoute} />
        <Route path="/missed-call" component={MissedCallRoute} />

        <Route path="/tools" component={ToolsIndexRoute} />
        <Route path="/tools/radiator-sizing" component={RadiatorSizingRoute} />
        <Route path="/tools/oil-tank-location" component={OilTankLocationRoute} />
        <Route path="/tools/ventilation-calculator" component={VentilationCalculatorRoute} />
        <Route path="/tools/flue-siting" component={FlueSitingRoute} />
        <Route path="/tools/gas-flue-siting" component={GasFlueSitingRoute} />
        <Route path="/tools/condensate-pipe" component={CondensatePipeRoute} />
        <Route path="/tools/expansion-vessel" component={ExpansionVesselRoute} />
        <Route path="/tools/pump-head" component={PumpHeadRoute} />
        <Route path="/tools/hot-water-cost" component={HotWaterCostRoute} />

        <Route path="/admin/platform">{() => <Redirect to="/platform/analytics?tab=marketing-site" />}</Route>
        <Route path="/platform/analytics" component={PlatformAnalyticsRoute} />
        <Route path="/platform/marketing-analytics">{() => <Redirect to="/platform/analytics?tab=marketing" />}</Route>
        <Route path="/platform/website-analytics">{() => <Redirect to="/platform/analytics?tab=websites" />}</Route>
        <Route path="/platform" component={PlatformDashboardRoute} />
        <Route path="/platform/tenants/:id" component={PlatformTenantDetailRoute} />
        <Route path="/platform/tenants" component={PlatformTenantsRoute} />
        <Route path="/platform/companies-house" component={PlatformCompaniesHouseRoute} />
        <Route path="/platform/addons" component={PlatformAddonsRoute} />
        <Route path="/platform/partner-products" component={PlatformPartnerProductsRoute} />
        <Route path="/platform/plans" component={PlatformPlansRoute} />
        <Route path="/platform/community" component={PlatformCommunityRoute} />
        <Route path="/platform/announcements" component={PlatformAnnouncementsRoute} />
        <Route path="/platform/beta-invites" component={PlatformBetaInvitesRoute} />
        <Route path="/platform/audit-log" component={PlatformAuditLogRoute} />
        <Route path="/platform/support-tickets" component={PlatformSupportTicketsRoute} />
        <Route path="/platform/settings" component={PlatformSettingsRoute} />
        <Route path="/platform/templates" component={AdminWebsiteTemplatesRoute} />
        <Route path="/superadmin/templates" component={SuperadminTemplatesRoute} />
        <Route path="/superadmin/templates/conversions/pending" component={SuperadminTemplateConversionsRoute} />
        <Route path="/superadmin/templates/:slug" component={SuperadminTemplateDetailRoute} />
        <Route path="/superadmin/templates/:slug/preview/:pageSlug" component={SuperadminTemplatePreviewRoute} />
        <Route path="/superadmin/db-housekeeping" component={SuperadminDbHousekeepingRoute} />
        <Route path="/admin/website-templates" component={AdminWebsiteTemplatesRoute} />
        <Route path="/admin/website-templates/:id/preview" component={AdminWebsiteTemplatePreviewRoute} />

        <Route component={NotFoundRoute} />
      </Switch>
    </Suspense>
  );
}

function getOrCreateTrackingId(key: string): string {
  const existing = localStorage.getItem(key);
  if (existing) return existing;
  const next = `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  localStorage.setItem(key, next);
  return next;
}

function MarketingSiteTracker() {
  const [location] = useLocation();
  const { session } = useAuth();
  const lastTrackedPath = useRef<string>("");

  useEffect(() => {
    if (session) return;
    if (!isMarketingSitePath(location)) return;
    if (getStoredConsent() !== "granted") return;
    if (lastTrackedPath.current === location) return;
    lastTrackedPath.current = location;

    const payload = {
      event_type: "page_view",
      path: location,
      referrer: document.referrer || null,
      session_id: getOrCreateTrackingId("marketing_site_session_id"),
      visitor_id: getOrCreateTrackingId("marketing_site_visitor_id"),
    };

    fetch("/api/public/marketing-site/analytics/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {});
  }, [location, session]);

  return null;
}

function extractMeasurementId(raw: string): string | null {
  const match = String(raw || "").match(/\b(G-[A-Z0-9]+|AW-[A-Z0-9]+|GT-[A-Z0-9]+|GTM-[A-Z0-9]+|UA-\d+-\d+)\b/i);
  return match ? match[1] : null;
}

function MarketingSiteGoogleAnalytics() {
  const [location] = useLocation();
  const { session } = useAuth();
  const measurementId = useRef<string | null>(null);
  const fetched = useRef(false);
  const injected = useRef(false);
  const [consentTick, setConsentTick] = useState(0);

  useEffect(() => {
    const onConsentChange = () => setConsentTick((t) => t + 1);
    window.addEventListener("twd-consent-change", onConsentChange);
    return () => window.removeEventListener("twd-consent-change", onConsentChange);
  }, []);

  useEffect(() => {
    if (session) return;
    if (!isMarketingSitePath(location)) return;
    if (getStoredConsent() !== "granted") return;

    let cancelled = false;

    (async () => {
      if (!fetched.current) {
        fetched.current = true;
        try {
          const res = await fetch(`${import.meta.env.BASE_URL}api/public/marketing-site/config`);
          const data = res.ok ? await res.json() : null;
          measurementId.current = extractMeasurementId(String(data?.google_analytics_id || ""));
        } catch {
          measurementId.current = null;
        }
      }

      if (cancelled) return;
      const id = measurementId.current;
      if (!id) return;

      const w = window as typeof window & {
        dataLayer?: unknown[];
        gtag?: (...args: unknown[]) => void;
      };

      if (!injected.current) {
        injected.current = true;
        w.dataLayer = w.dataLayer || [];
        w.gtag = function gtag() {
          w.dataLayer!.push(arguments);
        };
        w.gtag("js", new Date());
        w.gtag("config", id, { page_path: location });

        const response = await fetch(`https://www.googletagmanager.com/gtag/js?id=${id}`, {
          credentials: "omit",
        });
        if (!response.ok) {
          console.error("Failed to load Google Analytics script", response.status);
          return;
        }

        const source = await response.arrayBuffer();
        const digest = await crypto.subtle.digest("SHA-384", source);
        const integrity = `sha384-${btoa(
          String.fromCharCode(...new Uint8Array(digest)),
        )}`;
        const objectUrl = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
        const script = document.createElement("script");
        script.async = true;
        script.crossOrigin = "anonymous";
        script.integrity = integrity;
        script.src = objectUrl;
        script.addEventListener("load", () => URL.revokeObjectURL(objectUrl), { once: true });
        script.addEventListener("error", () => URL.revokeObjectURL(objectUrl), { once: true });
        document.head.appendChild(script);
      } else if (typeof w.gtag === "function") {
        w.gtag("config", id, { page_path: location });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [location, session, consentTick]);

  return null;
}

function TwdAnalyticsBridge() {
  useEffect(() => {
    const handleDetail = (detail: Record<string, string | number | boolean | undefined>) => {
      const eventName = String(detail.event || "").trim();
      if (!eventName) return;

      const { event: _event, ts: _ts, ...properties } = detail;

      try {
        const w = window as typeof window & {
          dataLayer?: unknown[];
          gtag?: (...args: unknown[]) => void;
          plausible?: (eventName: string, options?: { props?: Record<string, unknown> }) => void;
          posthog?: { capture?: (eventName: string, properties?: Record<string, unknown>) => void };
        };

        if (typeof w.gtag === "function") {
          w.gtag("event", eventName, properties);
        } else {
          w.dataLayer = w.dataLayer || [];
          w.dataLayer.push(["event", eventName, properties]);
        }

        if (typeof w.plausible === "function") {
          w.plausible(eventName, { props: properties });
        }

        if (w.posthog?.capture) {
          w.posthog.capture(eventName, properties);
        }
      } catch {
        // Best-effort only; never interrupt the user flow.
      }
    };
    const handler = (rawEvent: Event) => {
      const customEvent = rawEvent as CustomEvent<Record<string, string | number | boolean | undefined>>;
      handleDetail(customEvent.detail || {});
    };

    const captureTrialCta = (rawEvent: MouseEvent) => {
      const target = rawEvent.target instanceof Element ? rawEvent.target.closest<HTMLAnchorElement>('a[href="/register"], [data-trial-source]') : null;
      if (!target || rawEvent.defaultPrevented) return;

      trackMarketingEvent("trial_cta_click", {
        source: target.dataset.trialSource || window.location.pathname,
        destination: "/register",
        surface: window.location.pathname.startsWith("/tools") ? "engineering_tool" : "marketing_page",
        cta_label: target.textContent?.replace(/\s+/g, " ").trim().slice(0, 120) || "Start free trial",
      });
    };

    window.addEventListener("twd:analytics", handler as EventListener);
    document.addEventListener("click", captureTrialCta);
    const unsubscribe = subscribeMarketingEvents(handleDetail);
    return () => {
      unsubscribe();
      window.removeEventListener("twd:analytics", handler as EventListener);
      document.removeEventListener("click", captureTrialCta);
    };
  }, []);

  return null;
}

function AccountPageSeo() {
  const [location] = useLocation();
  const isNonIndexable =
    location === "/login" ||
    location === "/register" ||
    location === "/reset-password" ||
    location === "/oauth/consent" ||
    location.startsWith("/portal");

  if (!isNonIndexable) return null;

  return (
    <SEOHead
      title="TradeWorkDesk Account"
      description="Secure account access for TradeWorkDesk."
      canonical={`${window.location.origin}${location}`}
      noindex
    />
  );
}

function AcquisitionLifecycleTracker() {
  const { session } = useAuth();
  const { data } = useInitData();

  useEffect(() => {
    const tenant = data?.tenant;
    if (!session || !tenant) return;

    if (tenant.status === "trial" && tenant.trial_ends_at) {
      const activationKey = `twd_trial_activated:${tenant.id}`;
      if (!localStorage.getItem(activationKey)) {
        trackMarketingEvent("trial_activated", {
          registration_type: "trial",
          tenant_id: tenant.id,
        });
        localStorage.setItem(activationKey, "1");
      }
    }

    if (tenant.status === "active" && tenant.subscription) {
      const purchaseKey = `twd_paid_subscription:${tenant.id}`;
      if (!localStorage.getItem(purchaseKey)) {
        trackMarketingEvent("paid_subscription_activated", { tenant_id: tenant.id });
        trackMarketingEvent("purchase", {
          transaction_id: tenant.id,
          currency: "GBP",
        });
        localStorage.setItem(purchaseKey, "1");
      }
    }
  }, [data?.tenant, session]);

  return null;
}

function ServiceWorkerPushBridge() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    const handleMessage = (event: MessageEvent) => {
      const msg = event.data as {
        type?: string;
        payload?: { title?: string; body?: string; url?: string; data?: { kind?: string } };
      };

      if (msg?.type === "PUSH_IN_APP") {
        toast({
          title: msg.payload?.title || "TradeWorkDesk",
          description: msg.payload?.body || "You have a new notification.",
        });

        const updateKind = String(msg.payload?.data?.kind || "").toLowerCase();
        const title = String(msg.payload?.title || "").toLowerCase();
        const body = String(msg.payload?.body || "").toLowerCase();
        const looksLikeUpdate =
          updateKind === "app_update" ||
          updateKind === "refresh_cache" ||
          /new version|update available|refresh/.test(title) ||
          /new version|update available|refresh/.test(body);

        if (looksLikeUpdate) {
          window.dispatchEvent(new CustomEvent("twd:app-update"));
        }
      }

      if (msg?.type === "PUSH_NAVIGATE" && msg.payload?.url) {
        window.location.assign(msg.payload.url);
      }
    };

    navigator.serviceWorker.addEventListener("message", handleMessage);
    return () => {
      navigator.serviceWorker.removeEventListener("message", handleMessage);
    };
  }, []);

  return null;
}

function AppUpdatePrompt() {
  const SESSION_DISMISS_KEY = "app_update_prompt_dismissed_session";
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [working, setWorking] = useState(false);
  const [dismissed, setDismissed] = useState(() => sessionStorage.getItem(SESSION_DISMISS_KEY) === "1");
  const dismissedRef = useRef(dismissed);

  useEffect(() => {
    dismissedRef.current = dismissed;
  }, [dismissed]);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    let isMounted = true;
    const hadControllerAtMount = Boolean(navigator.serviceWorker.controller);
    const observedRegistrations = new WeakSet<ServiceWorkerRegistration>();
    const currentVersion = localStorage.getItem("sw-version") || "unknown";
    const dismissedKey = `app_update_prompt_dismissed_${currentVersion}`;

    if (sessionStorage.getItem(SESSION_DISMISS_KEY) === "1" || sessionStorage.getItem(dismissedKey) === "1") {
      dismissedRef.current = true;
      setDismissed(true);
      return () => {
        isMounted = false;
      };
    }

    const markUpdateAvailable = () => {
      if (isMounted && !dismissedRef.current) setUpdateAvailable(true);
    };

    const inspectRegistration = (reg: ServiceWorkerRegistration | undefined) => {
      if (!reg) return;

      if (reg.waiting) markUpdateAvailable();

      const activeScript = reg.active?.scriptURL;
      const prevScript = localStorage.getItem(ACTIVE_SW_SCRIPT_KEY);
      if (activeScript) {
        if (prevScript && prevScript !== activeScript) {
          markUpdateAvailable();
        }
        localStorage.setItem(ACTIVE_SW_SCRIPT_KEY, activeScript);
      }

      if (!observedRegistrations.has(reg)) {
        observedRegistrations.add(reg);
        reg.addEventListener("updatefound", () => {
          const installing = reg.installing;
          if (!installing) return;

          installing.addEventListener("statechange", () => {
            // With skipWaiting/autoUpdate, waiting can be skipped entirely.
            // Treat installed+controlled as update-ready even without reg.waiting.
            if (installing.state === "installed" && navigator.serviceWorker.controller) {
              markUpdateAvailable();
            }
          });
        });
      }
    };

    navigator.serviceWorker.getRegistration()
      .then((reg) => inspectRegistration(reg))
      .catch(() => {});

    const onControllerChange = () => {
      if (!isMounted) return;
      // If the app already had a controller, controllerchange indicates an update rollout.
      if (hadControllerAtMount && !dismissedRef.current) {
        setUpdateAvailable(true);
      }
      setWorking(false);
    };

    const refreshRegistration = () => {
      navigator.serviceWorker.getRegistration()
        .then((reg) => {
          if (!reg) return;
          inspectRegistration(reg);
          return reg.update().then(() => navigator.serviceWorker.getRegistration().then((freshReg) => inspectRegistration(freshReg || reg)));
        })
        .catch(() => {});
    };

    const intervalId = window.setInterval(() => {
      refreshRegistration();
    }, 60_000);

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        refreshRegistration();
      }
    };

    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    document.addEventListener("visibilitychange", onVisibilityChange);

    const onAppUpdateSignal = () => {
      markUpdateAvailable();
    };
    window.addEventListener("twd:app-update", onAppUpdateSignal as EventListener);

    return () => {
      isMounted = false;
      window.clearInterval(intervalId);
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("twd:app-update", onAppUpdateSignal as EventListener);
    };
  }, []);

  if (!updateAvailable || dismissed) return null;

  const dismissForSession = () => {
    const currentVersion = localStorage.getItem("sw-version") || "unknown";
    const dismissedKey = `app_update_prompt_dismissed_${currentVersion}`;
    sessionStorage.setItem(SESSION_DISMISS_KEY, "1");
    sessionStorage.setItem(dismissedKey, "1");
    dismissedRef.current = true;
    setUpdateAvailable(false);
    setDismissed(true);
  };

  return (
    <div className="fixed top-3 left-1/2 z-[100] w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 rounded-xl border border-blue-200 bg-white/95 p-3 shadow-lg backdrop-blur">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-slate-700">A new version of TradeWorkDesk is available.</p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="rounded-md border border-transparent px-3 py-1.5 text-xs text-slate-600 hover:border-border disabled:opacity-50"
            disabled={working}
            onClick={dismissForSession}
          >
            Later
          </button>
          <button
            type="button"
            className="rounded-md bg-blue-600 px-3 py-1.5 text-xs text-white disabled:opacity-50"
            disabled={working}
            onClick={() => {
              setWorking(true);
              clearSwAndReload();
            }}
          >
            Update Now
          </button>
        </div>
      </div>
    </div>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <OfflineProvider>
          <TooltipProvider>
            <ChunkErrorBoundary>
              <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
                <MarketingSiteTracker />
                <MarketingSiteGoogleAnalytics />
                <TwdAnalyticsBridge />
                <AccountPageSeo />
                <AcquisitionLifecycleTracker />
                <ServiceWorkerPushBridge />
                <AppUpdatePrompt />
                <CookieConsentBanner />
                <AppRouter />
              </WouterRouter>
            </ChunkErrorBoundary>
            <Toaster />
          </TooltipProvider>
        </OfflineProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
