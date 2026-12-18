import { Component, lazy, Suspense, useEffect, type ErrorInfo, type ReactNode } from "react";
import { Switch, Route, Router as WouterRouter, useLocation } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import Menu from "@/pages/menu";
import { AdminRouteGuard } from "@/components/AdminRouteGuard";

const NotFound = lazy(() => import("@/pages/not-found"));
const AnalyticsPage = lazy(() => import("./pages/admin/analytics"));
const ExpensesPage = lazy(() => import("./pages/admin/expenses"));
const AdminLogin = lazy(() => import("@/pages/admin/login"));
const AdminDashboard = lazy(() => import("@/pages/admin/dashboard"));
const OrdersPage = lazy(() => import("@/pages/admin/orders"));
const SettingsPage = lazy(() => import("@/pages/admin/settings"));
const QRPage = lazy(() => import("@/pages/admin/qr"));
const InventoryPage = lazy(() => import("@/pages/admin/inventory"));
const RawMaterialsDashboard = lazy(() => import("@/pages/admin/raw-materials"));
const RewardsPage = lazy(() => import("@/pages/rewards"));
const CurrentOrder = lazy(() => import("@/pages/current-order"));
const RewardsDashboard = lazy(() => import("@/pages/rewards-dashboard"));
const BillPage = lazy(() => import("@/pages/bill"));

function RouteLoadingFallback() {
  return (
    <div className="min-h-[100dvh] bg-[#F8F5EF] text-[#29231F] flex items-center justify-center p-6">
      <div className="w-7 h-7 rounded-full border-2 border-[#7B4E35] border-t-transparent animate-spin" />
    </div>
  );
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // 5 minutes
      gcTime: 1000 * 60 * 15,
      refetchOnWindowFocus: false,
    },
  },
});

class AppErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Café app failed to render", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <main className="min-h-[100dvh] bg-[#F8F5EF] text-[#29231F] grid place-items-center p-6">
          <section
            className="max-w-md rounded-2xl border border-[#E5DDD1] bg-[#FFFDF9] p-6 text-center shadow-sm"
            data-startup-error={`${this.state.error.name}: ${this.state.error.message}`}
          >
            <h1 className="font-serif text-2xl font-bold">The menu couldn’t load</h1>
            <p className="mt-2 text-sm text-[#766B61]">
              Please refresh the page. If the problem continues, ask the café staff for help.
            </p>
          </section>
        </main>
      );
    }
    return this.props.children;
  }
}

function RoutePwaMetaSync() {
  const [location] = useLocation();

  useEffect(() => {
    const isOrders = location === "/admin/orders" || location.startsWith("/admin/orders/");
    const manifestLink = document.getElementById("app-manifest") as HTMLLinkElement | null;
    const desiredHref = isOrders ? "/admin-orders.webmanifest" : "/manifest.webmanifest";
    if (manifestLink && manifestLink.getAttribute("href") !== desiredHref) {
      manifestLink.setAttribute("href", desiredHref);
    }

    document.title = isOrders ? "Orders — Kusum Kunja Café" : "Kusum Kunja Café";
    const appleTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]');
    if (appleTitle) {
      appleTitle.setAttribute("content", isOrders ? "Orders" : "Café Menu");
    }
  }, [location]);

  return null;
}

function Router() {
  return (
    <>
      <RoutePwaMetaSync />
      <Suspense fallback={<RouteLoadingFallback />}>
      <Switch>
      <Route path="/" component={Menu} />
      <Route path="/pickup" component={Menu} />
      <Route path="/order-pickup" component={Menu} />
      <Route path="/qr-menu" component={Menu} />
      <Route path="/offers" component={Menu} />
      <Route path="/locations" component={Menu} />
      <Route path="/admin/login" component={AdminLogin} />
      <Route path="/admin" component={AdminDashboard} />
      <Route path="/admin/orders">
        {() => (
          <AdminRouteGuard permission="orders">
            <main className="min-h-[100dvh] bg-background text-foreground max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-5 sm:py-7">
              <OrdersPage />
            </main>
          </AdminRouteGuard>
        )}
      </Route>
      <Route path="/admin/settings">
        {() => (
          <AdminRouteGuard permission="settings">
            <SettingsPage />
          </AdminRouteGuard>
        )}
      </Route>
      <Route path="/admin/inventory">
        {() => (
          <AdminRouteGuard permission="menu">
            <InventoryPage />
          </AdminRouteGuard>
        )}
      </Route>
      <Route path="/inventory">
        {() => (
          <AdminRouteGuard permission="raw_materials">
            <RawMaterialsDashboard />
          </AdminRouteGuard>
        )}
      </Route>
      <Route path="/admin/raw-materials">
        {() => (
          <AdminRouteGuard permission="raw_materials">
            <RawMaterialsDashboard />
          </AdminRouteGuard>
        )}
      </Route>
      <Route path="/admin/qr">
        {() => (
          <AdminRouteGuard permission="qr">
            <QRPage />
          </AdminRouteGuard>
        )}
      </Route>
      <Route path="/admin/analytics">
        {() => (
          <AdminRouteGuard permission="analytics">
            <AnalyticsPage />
          </AdminRouteGuard>
        )}
      </Route>
      <Route path="/admin/expenses">
        {() => (
          <AdminRouteGuard permission="expenses">
            <main className="min-h-[100dvh] bg-background text-foreground max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-5 sm:py-7">
              <ExpensesPage />
            </main>
          </AdminRouteGuard>
        )}
      </Route>
      <Route path="/current-order" component={CurrentOrder} />
      <Route path="/rewards" component={RewardsPage} />
      <Route path="/rewards-dashboard" component={RewardsDashboard} />
      <Route path="/bill" component={BillPage} />
      <Route component={NotFound} />
    </Switch>
    </Suspense>
    </>
  );
}

function App() {
  return (
    <AppErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <WouterRouter>
            <Router />
          </WouterRouter>
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </AppErrorBoundary>
  );
}

export default App;

