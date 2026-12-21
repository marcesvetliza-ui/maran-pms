import { COSTINGS } from '@shared/costings';
import { XeniaCommercialFollowupPage } from '@/components/xenia-commercial-followup-page';
import { InternalNews } from "@/components/internal-news";
import { NEWS } from "@shared/internalNews";
import { AreaNewsAccess } from "@/components/area-news-access";
import { HospitalityGifts } from "@/components/hospitality-gifts";
import { HOSPITALITY_GIFTS_PERMISSION } from "@shared/hospitalityGifts";
import { isCustomRole, customRoleHome, customRolePageAllowed, type RoleOption } from "@shared/user-roles";
import {isOperationalPropertyRole,xeniaProfileHome,XENIA_PROPERTY_ROLE_CATALOG} from '@shared/xeniaPropertyRoles';
import { HR_ACCESS } from "@shared/hr";
import {useSessionPermissions} from "@/hooks/use-session-permissions";
import { useVerifiedSession } from "@/hooks/use-verified-session";
import { useRadixScrollLockCleanup } from "@/hooks/use-radix-scroll-lock-cleanup";
import { SessionConnectionNotice } from "@/components/session-connection-notice";
import { canViewCash } from "@shared/cash-user-access";
import { useState, useEffect, useRef, createContext, useContext, useCallback, lazy, Suspense } from "react";
import { Switch, Route, Redirect, Link, useRoute, useLocation } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeProvider } from "@/components/theme-provider";
import { ThemeToggle } from "@/components/theme-toggle";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/app-sidebar";
import { isXeniaPmsQa, XeniaPmsBanner } from "@/components/xenia-pms-context";
import { ErrorBoundary } from "@/components/error-boundary";
import NotFound from "@/pages/not-found";
import LoginPage from "@/pages/login";
import { LogOut, User, Monitor } from "lucide-react";
import { Button } from "@/components/ui/button";

const ManualLibraryPage = lazy(() => import("@/pages/manual-library"));
const Dashboard = lazy(() => import("@/pages/dashboard"));
const OperacionesPage = lazy(() => import("@/pages/operaciones"));
const PlanningPage = lazy(() => import("@/pages/planning"));
const RoomsPage = lazy(() => import("@/pages/rooms"));
const RoomTypeIntegrityPage = lazy(() => import("@/pages/room-type-integrity"));
const ReservationsPage = lazy(() => import("@/pages/reservations"));
const GuestsPage = lazy(() => import("@/pages/guests"));
const CheckInPage = lazy(() => import("@/pages/check-in"));
const CheckOutPage = lazy(() => import("@/pages/check-out"));
const RatePlansPage = lazy(() => import("@/pages/rate-plans"));
const OTAChannelsPage = lazy(() => import("@/pages/ota-channels"));
const ChannexPage = lazy(() => import("@/pages/ota-manager"));
const GroupsPage = lazy(() => import("@/pages/groups"));
const GroupDetailPage = lazy(() => import("@/pages/group-detail"));
const ReviewsPage = lazy(() => import("@/pages/reviews"));
const HrPage = lazy(() => import("@/pages/rrhh"));
const HousekeepingPage = lazy(() => import("@/pages/housekeeping"));
const RestaurantPage = lazy(() => import("@/pages/restaurant"));
const InventoryPage = lazy(() => import("@/pages/inventory"));
const EmitirComprobantePage = lazy(() => import("@/pages/emitir-comprobante"));
const SpaPage = lazy(() => import("@/pages/spa"));
const EventsPage = lazy(() => import("@/pages/events"));
const MaintenancePage = lazy(() => import("@/pages/maintenance"));
const AdministrationPage = lazy(() => import("@/pages/administration"));
const AdminPermisosPage = lazy(() => import("@/pages/admin-permisos"));
const PackagesPage = lazy(() => import("@/pages/packages"));
const CompaniesPage = lazy(() => import("@/pages/companies"));
const AgenciesPage = lazy(() => import("@/pages/agencies"));
const WebCheckinPublicPage = lazy(() => import("@/pages/web-checkin-public"));
const PreIngresoPage = lazy(() => import("@/pages/pre-ingreso"));
const ChatbotDashboardPage = lazy(() => import("@/pages/chatbot-dashboard"));
const HospitalityPage = lazy(() => import("@/pages/hospitality"));
const ReportsPage = lazy(() => import("@/pages/reports"));
const RevenueManagementPage = lazy(() => import("@/pages/revenue-management"));
const DashboardExecutivePage = lazy(() => import("@/pages/dashboard-executive"));
const CashRegisterPage = lazy(() => import("@/pages/cash-register"));
const ReceptionSetupPage = lazy(() => import("@/pages/reception-setup"));
const SourceCodePage = lazy(() => import("@/pages/source-code"));
const AdminPage = lazy(() => import("@/pages/admin"));
const PosConfigsPage = lazy(() => import("@/pages/pos-configs"));
const DailyReportPage = lazy(() => import("@/pages/daily-report"));
const HousekeepingDailyReportPage=lazy(()=>import('@/pages/housekeeping-daily-report'));
const SpaClientsPage = lazy(() => import("@/pages/spa-clients"));
const GiftVouchersPage = lazy(() => import("@/pages/gift-vouchers"));
const CostingsPage = lazy(() => import('@/pages/costings'));
const PresupuestosPage = lazy(() => import("@/pages/presupuestos"));
const ConfigPresupuestosPage = lazy(() => import("@/pages/config-presupuestos"));
const AccountingSuppliersPage = lazy(() => import("@/pages/accounting-suppliers"));
const PurchaseInvoicesPage = lazy(() => import("@/pages/purchase-invoices"));
const AdminConsultasPage = lazy(() => import("@/pages/admin-consultas"));
const AdminCajaPage = lazy(() => import("@/pages/admin-caja"));
const AdminCajaConfigPage = lazy(() =>
  import("@/pages/admin-caja").then((m) => ({ default: m.AdminCajaConfigPage }))
);
const BillingPage = lazy(() => import("@/pages/billing"));
const BankReconciliationPage = lazy(() => import("@/pages/bank-reconciliation"));
const OnlinePaymentsPage = lazy(() => import("@/pages/online-payments"));
const AdminReportesPage = lazy(() => import("@/pages/admin-reportes"));
const AdminCuentasPage = lazy(() => import("@/pages/admin-cuentas"));
const CcHuespedesPage = lazy(() => import("@/pages/cc-huespedes"));
const AdminDeudaHuespedesPage = lazy(() => import("@/pages/admin-deuda-huespedes"));
const ReservarPage = lazy(() => import("@/pages/reservar"));
const BookingManagePage = lazy(() => import("@/pages/booking-manage"));
const AdminBookingPage = lazy(() => import("@/pages/admin-booking-engine"));
const AdminFoliosPage = lazy(() => import("@/pages/admin-folios"));
const EmailConfigPage = lazy(() => import("@/pages/email-config"));
const CountriesAbmPage = lazy(() => import("@/pages/countries-abm"));
const AccountingAccountsAbmPage = lazy(() => import("@/pages/accounting-accounts-abm"));
const CostCentersAbmPage = lazy(() => import("@/pages/cost-centers-abm"));
const SeguridadPage = lazy(() => import("@/pages/seguridad"));
const SurveyPage = lazy(() => import("@/pages/survey"));
const XeniaAssistantChat = lazy(() => import("@/components/xenia-assistant-chat"));
const HelpChat = lazy(() => import("@/components/help-chat"));
const GroupFiscalCollectionWatcher = lazy(() => import("@/components/group-fiscal-collection-watcher"));
const MozoPage = lazy(() => import("@/pages/mozo"));
const RecetasCostosPage = lazy(() => import("@/pages/recetas-costos"));
const AdminIndecPage = lazy(() => import("@/pages/admin-indec"));
const SpaFiscalReviewPage = lazy(() => import("@/pages/spa-fiscal-review"));

interface AuthUser {
  id: string;
  username: string;
  email: string;
  fullName: string;
  role: string;
  department: string | null;
}

interface AuthContextType {
  user: AuthUser | null;
  logout: () => void;
  selectedPosId: string | null;
  selectedPosNumero: number | null;
  selectedPosNombre: string | null;
  setSelectedPos: (id: string, numero: number, nombre: string) => void;
  changePosMode: () => void;
  // Etapa 1 del ABM de usuarios: reemplaza los arrays de roles hardcodeados
  // del sidebar y de los guards de ruta — ver server/permissions.ts.
  // permissionsReady distingue "todavía no llegó la respuesta" de
  // "llegó y no tiene ese permiso" — sin esto, un guard de ruta podría
  // rebotar a un usuario válido en el instante entre el login y que
  // resuelva /api/permissions/mine.
  hasPermission: (resourceKey: string) => boolean;
  permissionsReady: boolean;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  logout: () => {},
  selectedPosId: null,
  selectedPosNumero: null,
  selectedPosNombre: null,
  setSelectedPos: () => {},
  changePosMode: () => {},
  hasPermission: () => false,
  permissionsReady: false,
});

export function useAuth() {
  return useContext(AuthContext);
}

function PosSelector({ configs, onSelect }: { configs: any[]; onSelect: (id: string, numero: number, nombre: string) => void }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <div className="max-w-sm w-full">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-primary/10 mb-4">
            <Monitor className="w-7 h-7 text-primary" />
          </div>
          <h1 className="text-xl font-bold">Maran Suites & Towers</h1>
          <p className="text-base font-medium mt-3">Seleccioná tu punto de venta</p>
          <p className="text-sm text-muted-foreground mt-1">Se usará durante toda la sesión para facturación y caja</p>
        </div>
        <div className="space-y-3">
          {configs.map((p: any) => (
            <button
              key={p.id}
              data-testid={`button-select-pos-${p.numero}`}
              onClick={() => onSelect(p.id, p.numero, p.nombre)}
              className="w-full text-left p-4 border-2 rounded-xl hover:border-primary hover:bg-accent transition-all group"
            >
              <div className="font-semibold text-base group-hover:text-primary transition-colors">
                PV {String(p.numero).padStart(4, "0")} — {p.nombre}
              </div>
              {p.descripcion && (
                <div className="text-sm text-muted-foreground mt-0.5">{p.descripcion}</div>
              )}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function PageLoader() {
  return (
    <div className="flex items-center justify-center h-64">
      <div className="w-6 h-6 border-4 border-primary border-t-transparent rounded-full animate-spin" />
    </div>
  );
}

function RouteAwareErrorBoundary() {
  const [location] = useLocation();
  return (
    <ErrorBoundary key={location}>
      <Router />
    </ErrorBoundary>
  );
}

function getRoleHomePage(role: string): string {
  switch (role) {
    case "restaurant": return "/restaurant";
    case "housekeeping": return "/housekeeping";
    case "maintenance": return "/maintenance";
    case "spa": return "/spa";
    case "events": return "/events";
    default: return "/";
  }
}

// Reemplaza a los antiguos AdminRoute/RoleRoute (arrays de roles hardcodeados
// por ruta) — ahora la misma tabla role_permissions que gatea el sidebar
// también gatea estas rutas, con el mismo resourceKey (ver
// server/permissions.ts). Antes AdminRoute usaba una lógica fija (admin o
// manager) para dos rutas que en realidad necesitaban permisos distintos
// entre sí — eso ya no puede pasar: cada ruta declara su propio resourceKey.
function InternalNewsPage() { return <PermissionRoute component={InternalNewsScreen} resourceKey={NEWS.view}/>; }
function InternalNewsScreen() { return <div className="min-w-0 p-4 sm:p-6"><InternalNews/></div>; }
function HospitalityGiftsPage() { return <PermissionRoute component={HospitalityGiftsScreen} resourceKey={HOSPITALITY_GIFTS_PERMISSION}/>; }
function HospitalityGiftsScreen() { return <div className="min-w-0 p-4 sm:p-6"><HospitalityGifts/></div>; }
function PermissionRoute({ component: Component, resourceKey }: { component: React.ComponentType; resourceKey: string }) {
  const { user, hasPermission, permissionsReady } = useAuth();
  const [, navigate] = useLocation();
  const allowed = !!user && permissionsReady && hasPermission(resourceKey);
  useEffect(() => {
    if (user && permissionsReady && !allowed) navigate(getRoleHomePage(user.role));
  }, [user, permissionsReady, allowed, navigate]);
  if (!permissionsReady) return <PageLoader />;
  if (!allowed) return null;
  return <Component />;
}

function CashAccessRoute({ component: Component }: { component: React.ComponentType }) {
  const { user } = useAuth();
  return canViewCash(user?.username) ? <Component /> : <p className="p-6">Tu cuenta no tiene acceso a cajas.</p>;
}

// Compatibility for old bookmarks: the retired form is never loaded.
function RetiredQuickReservationEntry() {
  const { user, hasPermission, permissionsReady } = useAuth();
  if (!permissionsReady) return <PageLoader />;
  return <Redirect to={hasPermission("sidebar:/reservations")
    ? "/reservations?new=1"
    : getRoleHomePage(user?.role || "")} replace />;
}

function CustomRoleBoundary({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  return user && (isCustomRole(user.role)||isXeniaPmsQa&&isOperationalPropertyRole(user.role))
    ? <CustomRoleRoutes>{children}</CustomRoleRoutes>
    : <>{children}</>;
}

function CustomRoleRoutes({ children }: { children: React.ReactNode }) {
  const { user, hasPermission, permissionsReady } = useAuth();
  const [location] = useLocation();
  const permissions = useSessionPermissions(user);
  if (!permissionsReady) return <PageLoader />;
  const keys = permissions.resourceKeys;
  const preferred=isXeniaPmsQa&&user&&isOperationalPropertyRole(user.role)?xeniaProfileHome(user.role,hasPermission('sidebar:/housekeeping')):null;
  const home = preferred&&hasPermission('sidebar:'+preferred)?preferred:customRoleHome(hasPermission, keys);
  if (location === "/" && home && home !== "/") return <Redirect to={home} replace />;
  if (!customRolePageAllowed(location, keys)) {
    return <div className="p-6">
      <h1 className="text-xl font-semibold">Acceso no habilitado</h1>
      <p className="mt-2">Pedile al administrador que configure los permisos de tu rol.</p>
      {home && home !== location &&
        <Link href={home} className="mt-3 inline-block underline">Ir a mi área de trabajo</Link>}
    </div>;
  }
  return <>{children}</>;
}

function Router() {
  return (
    <Suspense fallback={<PageLoader />}>
      <Switch>
        <Route path="/" component={Dashboard} />
        <Route path="/operaciones" component={OperacionesPage} />
        <Route path="/planning" component={PlanningPage} />
        <Route path="/rooms" component={RoomsPage} />
        <Route path="/reception-setup">{() => <PermissionRoute component={ReceptionSetupPage} resourceKey="sidebar:/reception-setup" />}</Route>
        <Route path="/admin/room-types/integrity">{() => <PermissionRoute component={RoomTypeIntegrityPage} resourceKey="sidebar:/admin/room-types/integrity" />}</Route>
        <Route path="/reservations" component={ReservationsPage} />
        <Route path="/new-reservation" component={RetiredQuickReservationEntry} />
        <Route path="/guests" component={GuestsPage} />
        <Route path="/groups" component={GroupsPage} />
        <Route path="/groups/:id" component={GroupDetailPage} />
        <Route path="/daily-report" component={DailyReportPage} />
        <Route path="/housekeeping-daily-report">{()=> <PermissionRoute component={HousekeepingDailyReportPage} resourceKey="sidebar:/housekeeping-daily-report"/>}</Route>
        <Route path="/check-in" component={CheckInPage} />
        <Route path="/check-out" component={CheckOutPage} />
        <Route path="/rate-plans" component={RatePlansPage} />
        <Route path="/ota-channels" component={ChannexPage} />
        <Route path="/channex" component={ChannexPage} />
        <Route path="/reviews" component={ReviewsPage} />
        <Route path="/rrhh">{() => <PermissionRoute component={HrPage} resourceKey={HR_ACCESS.view} />}</Route>
        <Route path="/housekeeping" component={HousekeepingPage} />
        <Route path="/presupuestos/costeos/catalogo">{() => <PermissionRoute component={CostingsPage} resourceKey={COSTINGS.view}/>}</Route>
        <Route path="/presupuestos/costeos">{() => <PermissionRoute component={CostingsPage} resourceKey={COSTINGS.view}/>}</Route>
        <Route path="/presupuestos" component={PresupuestosPage} />
        <Route path="/config/presupuestos" component={ConfigPresupuestosPage} />
        <Route path="/restaurant" component={RestaurantPage} />
        <Route path="/restaurant/recetas" component={RecetasCostosPage} />
        <Route path="/inventory" component={InventoryPage} />
        <Route path="/operaciones/emitir-comprobante">
          {() => <PermissionRoute component={EmitirComprobantePage} resourceKey="sidebar:/operaciones/emitir-comprobante" />}
        </Route>
        <Route path="/spa" component={SpaPage} />
        <Route path="/spa-clients" component={SpaClientsPage} />
        <Route path="/gift-vouchers" component={GiftVouchersPage} />
        <Route path="/events" component={EventsPage} />
        <Route path="/maintenance" component={MaintenancePage} />
        <Route path="/administration">{() => <PermissionRoute component={AdministrationPage} resourceKey="sidebar:/administration" />}</Route>
        <Route path="/admin/permisos">{() => <PermissionRoute component={AdminPermisosPage} resourceKey="sidebar:/admin/permisos" />}</Route>
        <Route path="/packages" component={PackagesPage} />
        <Route path="/companies" component={CompaniesPage} />
        <Route path="/agencies" component={AgenciesPage} />
        <Route path="/chatbot" component={ChatbotDashboardPage} />
        <Route path="/hospitality/presents" component={HospitalityGiftsPage} />
        <Route path="/hospitality/internal-news" component={InternalNewsPage} />
        <Route path="/hospitality" component={HospitalityPage} />
        <Route path="/reports" component={ReportsPage} />
        <Route path="/revenue-management" component={RevenueManagementPage} />
        <Route path="/executive" component={DashboardExecutivePage} />
        <Route path="/xenia/commercial-followup/new">{() => <XeniaCommercialFollowupPage createOnly />}</Route>
        <Route path="/xenia/commercial-followup">{() => <XeniaCommercialFollowupPage />}</Route>
        <Route path="/cash-register">{() => <CashAccessRoute component={CashRegisterPage} />}</Route>
        <Route path="/admin" component={AdminPage} />
        <Route path="/pos-configs" component={PosConfigsPage} />
        <Route path="/source-code">{() => <PermissionRoute component={SourceCodePage} resourceKey="sidebar:/source-code" />}</Route>
        <Route path="/accounting-suppliers" component={AccountingSuppliersPage} />
        <Route path="/purchase-invoices" component={PurchaseInvoicesPage} />
        <Route path="/admin/consultas" component={AdminConsultasPage} />
        <Route path="/admin/caja">{() => <CashAccessRoute component={AdminCajaPage} />}</Route>
        <Route path="/admin/caja/configuracion">{() => <CashAccessRoute component={AdminCajaConfigPage} />}</Route>
        <Route path="/billing" component={BillingPage} />
        <Route path="/admin/reconciliation">{() => <PermissionRoute component={BankReconciliationPage} resourceKey="sidebar:/admin/reconciliation" />}</Route>
        <Route path="/admin/online-payments">{() => <PermissionRoute component={OnlinePaymentsPage} resourceKey="sidebar:/admin/online-payments" />}</Route>
        <Route path="/admin/reportes" component={AdminReportesPage} />
        <Route path="/admin/cuentas" component={AdminCuentasPage} />
        <Route path="/admin/cc-huespedes" component={CcHuespedesPage} />
        <Route path="/admin/deuda-huespedes" component={AdminDeudaHuespedesPage} />
        <Route path="/admin/folios" component={AdminFoliosPage} />
        <Route path="/admin/booking-engine" component={AdminBookingPage} />
        <Route path="/email-config" component={EmailConfigPage} />
        <Route path="/admin/countries" component={CountriesAbmPage} />
        <Route path="/admin/accounting-accounts" component={AccountingAccountsAbmPage} />
        <Route path="/admin/cost-centers" component={CostCentersAbmPage} />
        <Route path="/admin/indec" component={AdminIndecPage} />
        <Route path="/admin/spa-fiscal-review">
          {() => <PermissionRoute component={SpaFiscalReviewPage} resourceKey="sidebar:/admin/spa-fiscal-review" />}
        </Route>
        <Route path="/seguridad" component={SeguridadPage} />
        <Route path="/encuesta/general/:sector" component={SurveyPage} />
        <Route path="/encuesta/:token" component={SurveyPage} />
        <Route path="/manuales" component={ManualLibraryPage} />
        <Route path="/mozo" component={MozoPage} />
        <Route component={NotFound} />
      </Switch>
    </Suspense>
  );
}


function AppLayout() {
  const { user, logout, selectedPosNumero, selectedPosNombre, changePosMode } = useAuth();
  useRadixScrollLockCleanup();
  const [location] = useLocation();

  const roleCatalog = useQuery<RoleOption[]>({
    queryKey: ["/api/roles"], enabled: !!user && isCustomRole(user.role),
  });
  const displayRole = user && isCustomRole(user.role)
    ? roleCatalog.data?.find(r => r.id === user.role)?.name ?? user.role
    : isXeniaPmsQa?XENIA_PROPERTY_ROLE_CATALOG.find(profile=>profile.id===user?.role)?.name??user?.role:user?.role;
  const isStandalone = location === "/mozo";

  if (isStandalone) {
    return (
      <div className="min-h-screen bg-background">
        <Suspense fallback={<PageLoader />}>
          <Router />
        </Suspense>
      </div>
    );
  }

  const sidebarStyle = {
    "--sidebar-width": "16rem",
    "--sidebar-width-icon": "3rem",
  };

  return (
    <SidebarProvider style={sidebarStyle as React.CSSProperties}>
      <div className="flex h-screen w-full">
        <AppSidebar />
        <div className="flex flex-col flex-1 min-h-0 min-w-0">
          <header className="flex items-center justify-between gap-2 sm:gap-4 px-2 sm:px-4 py-2 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60 sticky top-0 z-50 shrink-0 min-w-0">
            <SidebarTrigger data-testid="button-sidebar-toggle" className="shrink-0" />
            <div className="flex items-center gap-1.5 sm:gap-3 min-w-0 overflow-hidden">
              <AreaNewsAccess area="reception" compact />
              {selectedPosNumero && (
                <button
                  onClick={changePosMode}
                  title="Cambiar punto de venta"
                  data-testid="button-change-pos"
                  className="flex items-center gap-1.5 text-xs bg-primary/10 text-primary px-2.5 py-1 rounded-full hover:bg-primary/20 transition-colors cursor-pointer min-w-0 max-w-[120px] sm:max-w-none"
                >
                  <Monitor className="w-3 h-3 shrink-0" />
                  <span className="truncate">PV {String(selectedPosNumero).padStart(4, "0")}{selectedPosNombre ? ` — ${selectedPosNombre}` : ""}</span>
                </button>
              )}
              {user && (
                <div className="hidden sm:flex items-center gap-2 text-sm text-muted-foreground min-w-0" data-testid="text-current-user">
                  <User className="w-4 h-4 shrink-0" />
                  <span className="truncate max-w-[140px]">{user.fullName}</span>
                  <span className="text-xs bg-primary/10 text-primary px-2 py-0.5 rounded-full shrink-0 max-w-40 truncate" title={displayRole}>{displayRole}</span>
                </div>
              )}
              <Button
                variant="ghost"
                size="icon"
                onClick={logout}
                title="Cerrar sesión"
                data-testid="button-logout"
                className="shrink-0"
              >
                <LogOut className="w-4 h-4" />
              </Button>
              <div className="shrink-0">
                <ThemeToggle />
              </div>
            </div>
          </header>
          <XeniaPmsBanner />
            {import.meta.env.VITE_ENVIRONMENT === "staging" && (
            <div className="bg-amber-400 text-amber-950 text-xs font-semibold text-center py-1 px-4 shrink-0 flex items-center justify-center gap-2">
              <span>⚠ ENTORNO STAGING — los cambios aquí NO afectan producción</span>
            </div>
          )}
          <main className="flex-1 overflow-y-auto">
            <CustomRoleBoundary><RouteAwareErrorBoundary /></CustomRoleBoundary>
          </main>
        </div>
      </div>
      {isXeniaPmsQa && user?.role!=="xenia_viewer" && <Suspense fallback={null}><XeniaAssistantChat /></Suspense>}
      {!isXeniaPmsQa && <Suspense fallback={null}>
        <HelpChat />
      </Suspense>}
      {!isXeniaPmsQa && <Suspense fallback={null}>
        <GroupFiscalCollectionWatcher />
      </Suspense>}
    </SidebarProvider>
  );
}

function AuthenticatedApp() {
  const session = useVerifiedSession<AuthUser>({ onInvalidated: () => queryClient.clear(), onIdentityChange: () => queryClient.clear(), onExternalLogout: () => clearPosState() });
  const { user, checkAuth } = session;
  const [signingOut, setSigningOut] = useState(false);
  const signingOutRef = useRef(false);
  const [, navigate] = useLocation();

  const [selectedPosId, setSelectedPosId] = useState<string | null>(() => localStorage.getItem("maranPosId"));
  const [selectedPosNumero, setSelectedPosNumero] = useState<number | null>(() => {
    const n = localStorage.getItem("maranPosNumero");
    return n ? parseInt(n) : null;
  });
  const [selectedPosNombre, setSelectedPosNombre] = useState<string | null>(() => localStorage.getItem("maranPosNombre"));
  const [showPosSelector, setShowPosSelector] = useState(false);
  const [posConfigs, setPosConfigs] = useState<any[]>([]);
  const [posChecking, setPosChecking] = useState(false);

  const clearPosState = useCallback(() => {
    localStorage.removeItem("maranPosId");
    localStorage.removeItem("maranPosNumero");
    localStorage.removeItem("maranPosNombre");
    setSelectedPosId(null);
    setSelectedPosNumero(null);
    setSelectedPosNombre(null);
    setShowPosSelector(false);
    setPosConfigs([]);
  }, []);

  // Etapa 1 del ABM de usuarios: el conjunto de resourceKey habilitados
  // para el rol de este usuario, servido por role_permissions (ver
  // server/permissions.ts) en vez de los arrays de roles hardcodeados que
  // tenía cada pantalla.
  const permissions=useSessionPermissions(user);
  const permissionsReady=permissions.ready;
  const resourceKeySet = new Set(permissions.resourceKeys);
  const hasPermission = (resourceKey: string) => resourceKeySet.has(resourceKey);

  const fetchAndSelectPos = useCallback(async () => {
    if (localStorage.getItem("maranPosId")) return;
    setPosChecking(true);
    try {
      const res = await fetch("/api/pos-configs", { credentials: "include" });
      if (!res.ok) return;
      const data: any[] = await res.json();
      const electronic = data.filter((p: any) => p.activo && p.tipo === "electronico");
      if (electronic.length === 0) return;
      if (electronic.length === 1) {
        const p = electronic[0];
        applyPos(p.id, p.numero, p.nombre);
      } else {
        setPosConfigs(electronic);
        setShowPosSelector(true);
      }
    } catch {
    } finally {
      setPosChecking(false);
    }
  }, []);

  useEffect(() => {
    if (user?.id) fetchAndSelectPos();
  }, [user?.id, fetchAndSelectPos]);

  const applyPos = (id: string, numero: number, nombre: string) => {
    setSelectedPosId(id);
    setSelectedPosNumero(numero);
    setSelectedPosNombre(nombre);
    localStorage.setItem("maranPosId", id);
    localStorage.setItem("maranPosNumero", String(numero));
    localStorage.setItem("maranPosNombre", nombre);
    setShowPosSelector(false);
  };

  const setSelectedPos = (id: string, numero: number, nombre: string) => {
    applyPos(id, numero, nombre);
  };

  const changePosMode = () => {
    if (posConfigs.length > 0) {
      setShowPosSelector(true);
    } else {
      fetch("/api/pos-configs", { credentials: "include" })
        .then(r => r.json())
        .then((data: any[]) => {
          const electronic = data.filter((p: any) => p.activo && p.tipo === "electronico");
          setPosConfigs(electronic);
          setShowPosSelector(true);
        })
        .catch(() => {});
    }
  };

  const handleLogin = (userData: AuthUser) => {
    // Marcar esta pestaña como activa — el flag vive solo mientras la pestaña esté abierta
    sessionStorage.setItem("maranTabActive", "1");
    session.acceptLogin(userData);
    navigate(getRoleHomePage(userData.role));
    // Notificar a otros tabs que hubo un nuevo login
    try {
      const ch = new BroadcastChannel("maran-auth");
      ch.postMessage({ type: "login", userId: userData.id });
      ch.close();
    } catch {}
  };

  const handleLogout = async () => {
    if (signingOutRef.current) return;
    signingOutRef.current = true;
    setSigningOut(true);
    sessionStorage.removeItem("maranTabActive");
    session.clearSession();
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    try { await fetch("/api/auth/logout", { method: "POST", credentials: "include", signal: controller.signal }); } catch {}
    finally { window.clearTimeout(timeout); }
    // Complete (or time out) the logout request before another tab can log in.
    try {
      const ch = new BroadcastChannel("maran-auth");
      ch.postMessage({ type: "logout" });
      ch.close();
    } catch {}
    clearPosState();
    signingOutRef.current = false;
    setSigningOut(false);
  };

  if (signingOut) return <main role="status" className="min-h-screen flex items-center justify-center bg-background">Cerrando sesión…</main>;

  const connectionNotice = <SessionConnectionNotice blocked={session.blocked} busy={session.busy} error={session.error} retryAt={session.retryAt}
    automaticRetry={session.automaticRetry} modal={!!user} onRetry={() => void checkAuth()} onLogout={() => void handleLogout()} />;
  if (!user && session.blocked) return connectionNotice;

  if(user && !posChecking && !permissionsReady && permissions.isError){
    return <><div role="alert" className="min-h-screen flex flex-col items-center justify-center gap-4 p-6">
      <p>No se pudieron cargar tus permisos. Tu sesión sigue abierta; podés reintentar.</p>
      {permissions.retryAt > Date.now() && <p className="text-sm text-muted-foreground">El servidor pidió esperar un momento. La carga se reintentará automáticamente.</p>}
      <Button disabled={permissions.isFetching || permissions.retryAt > Date.now()} onClick={()=>permissions.refetch()}>{permissions.isFetching ? "Reintentando…" : "Reintentar carga"}</Button>
    </div>{connectionNotice}</>;
  }

  // user && !permissionsReady: recién logueado, todavía no llegó
  // /api/permissions/mine — sin esto, el sidebar se armaría un instante con
  // hasPermission() devolviendo false para todo (pantalla vacía).
  if (user && (posChecking || !permissionsReady)) {
    return (
      <><div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center space-y-4">
          <div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-muted-foreground">Cargando...</p>
        </div>
      </div>{connectionNotice}</>
    );
  }

  if (!user) {
    return <LoginPage onLogin={handleLogin} />;
  }

  if (showPosSelector && posConfigs.length > 0) {
    return <><PosSelector configs={posConfigs} onSelect={setSelectedPos} />{connectionNotice}</>;
  }

  return (
    <AuthContext.Provider value={{ user, logout: handleLogout, selectedPosId, selectedPosNumero, selectedPosNombre, setSelectedPos, changePosMode, hasPermission, permissionsReady }}>
      <AppLayout key={`${user.id}:${user.role}`} />
      {connectionNotice}
    </AuthContext.Provider>
  );
}

function App() {
  const [isWebCheckin] = useRoute("/web-checkin/:token");
  const [isPreIngreso] = useRoute("/pre-ingreso");
  const [isReservar] = useRoute("/reservar");
  const [isBookingManage] = useRoute("/reservar/gestionar/:token");
  const [isSurvey] = useRoute("/encuesta/:token");
  const [isSectorSurvey] = useRoute("/encuesta/general/:sector");

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider defaultTheme="light" storageKey="hotel-ui-theme">
        <TooltipProvider>
          {isWebCheckin ? (
            <Suspense fallback={<PageLoader />}>
              <WebCheckinPublicPage />
            </Suspense>
          ) : isPreIngreso ? (
            <Suspense fallback={<PageLoader />}>
              <PreIngresoPage />
            </Suspense>
          ) : isBookingManage ? (
            <Suspense fallback={<PageLoader />}><BookingManagePage /></Suspense>
          ) : isReservar ? (
            <Suspense fallback={<PageLoader />}>
              <ReservarPage />
            </Suspense>
          ) : (isSurvey || isSectorSurvey) ? (
            <Suspense fallback={<PageLoader />}>
              <SurveyPage />
            </Suspense>
          ) : (
            <AuthenticatedApp />
          )}
          <Toaster />
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;
