import { Component, lazy, Suspense, useEffect, useRef, useState, type ErrorInfo, type ReactNode } from "react";
import { Switch, Route, Router as WouterRouter, useLocation } from "wouter";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import Menu from "@/pages/menu";
import { AdminRouteGuard } from "@/components/AdminRouteGuard";
import { onSocketConnect } from "@/lib/socket";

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

function isUpdateOrChunkError(error: Error | null): boolean {
  if (!error) return false;
  const msg = `${error.name || ""} ${error.message || ""}`.toLowerCase();
  return (
    msg.includes("dynamically imported module") ||
    msg.includes("importing a module script failed") ||
    msg.includes("chunkloaderror") ||
    msg.includes("loading chunk") ||
    msg.includes("preload") ||
    msg.includes("updating our software")
  );
}

function hasRecentlyReloadedBuild(targetBuild?: string | null): boolean {
  const now = Date.now();
  try {
    const lastSession = Number(sessionStorage.getItem("cafe_last_update_reload") || "0");
    if (now - lastSession < 15000) return true;
    if (targetBuild && sessionStorage.getItem("cafe_reloaded_build") === targetBuild) {
      return true;
    }
  } catch {}
  try {
    const raw = localStorage.getItem("cafe_reloaded_build_meta");
    if (raw) {
      const parsed = JSON.parse(raw) as { build?: string; at?: number };
      if (parsed?.at && now - parsed.at < 15000) return true;
      if (targetBuild && parsed?.build === targetBuild && parsed?.at && now - parsed.at < 180000) {
        return true;
      }
    }
  } catch {}
  return false;
}

function tryGuardedReload(targetBuild?: string | null): boolean {
  if (hasRecentlyReloadedBuild(targetBuild)) return false;
  const now = Date.now();
  try {
    sessionStorage.setItem("cafe_last_update_reload", String(now));
    if (targetBuild) {
      sessionStorage.setItem("cafe_reloaded_build", targetBuild);
    }
  } catch {}
  try {
    localStorage.setItem(
      "cafe_reloaded_build_meta",
      JSON.stringify({ build: targetBuild || null, at: now })
    );
  } catch {}
  try {
    window.location.reload();
    return true;
  } catch {
    return false;
  }
}

function UpdatingSoftwareScreen({ errorDetail }: { errorDetail?: string }) {
  return (
    <main
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-[9999] bg-[#F8F5EF]/98 backdrop-blur-xs text-[#29231F] grid place-items-center p-6"
    >
      <section
        className="max-w-md w-full rounded-2xl border border-[#E5DDD1] bg-[#FFFDF9] p-7 text-center shadow-lg space-y-3"
        data-startup-error={errorDetail || "Updating software"}
      >
        <div className="mx-auto w-9 h-9 rounded-full border-[3px] border-[#E5DDD1] border-t-[#7B4E35] animate-spin" />
        <h1 className="font-serif text-xl sm:text-2xl font-bold text-[#29231F]">
          Please wait, we are updating our software
        </h1>
        <p className="text-sm text-[#5E544B] leading-relaxed">
          Your page will refresh automatically as soon as the update finishes.
        </p>
      </section>
    </main>
  );
}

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
    if (isUpdateOrChunkError(error)) {
      const pollAndReload = () => {
        fetch("/api/health", { cache: "no-store" })
          .then((res) => {
            if (res.ok) {
              if (!tryGuardedReload()) {
                this.setState({ error: null });
              }
            } else {
              window.setTimeout(pollAndReload, 1800);
            }
          })
          .catch(() => window.setTimeout(pollAndReload, 1800));
      };
      window.setTimeout(pollAndReload, 1200);
    }
  }

  render() {
    if (this.state.error) {
      if (isUpdateOrChunkError(this.state.error)) {
        return <UpdatingSoftwareScreen errorDetail={`${this.state.error.name}: ${this.state.error.message}`} />;
      }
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

function getCurrentBuildMarker(): string | null {
  if (typeof document === "undefined") return null;
  const meta = document.querySelector('meta[name="app-build"]')?.getAttribute("content");
  if (meta) return `build:${meta}`;
  const el = document.querySelector('script[type="module"][src*="/assets/index-"]');
  return el ? `script:${el.getAttribute("src")}` : null;
}

function SoftwareUpdatingGuard() {
  const qc = useQueryClient();
  const [updating, setUpdating] = useState(false);
  const needsReloadRef = useRef(false);
  const pollingRef = useRef(false);
  const targetBuildRef = useRef<string | null>(null);

  useEffect(() => {
    const mountedAt = Date.now();

    const startPolling = (mustReload: boolean, targetBuild?: string | null) => {
      if (mustReload) needsReloadRef.current = true;
      if (targetBuild) targetBuildRef.current = targetBuild;
      setUpdating(true);
      if (pollingRef.current) return;
      pollingRef.current = true;
      const startedAt = Date.now();

      const poll = () => {
        fetch("/api/health", { cache: "no-store" })
          .then(async (res) => {
            if (!res.ok) {
              window.setTimeout(poll, 1600);
              return;
            }
            const elapsed = Date.now() - startedAt;
            const finish = () => {
              pollingRef.current = false;
              if (needsReloadRef.current) {
                const reloaded = tryGuardedReload(targetBuildRef.current);
                if (reloaded) return;
              }
              needsReloadRef.current = false;
              targetBuildRef.current = null;
              setUpdating(false);
              void qc.invalidateQueries();
            };
            if (elapsed < 1000) {
              window.setTimeout(finish, 1000 - elapsed);
            } else {
              finish();
            }
          })
          .catch(() => window.setTimeout(poll, 1600));
      };

      window.setTimeout(poll, 900);
    };

    const checkForNewFrontendBuild = async (force = false) => {
      if (!force && Date.now() - mountedAt < 5000) return;
      const currentMarker = getCurrentBuildMarker();
      if (!currentMarker) return;
      try {
        const res = await fetch("/index.html", { cache: "no-store" });
        if (!res.ok) {
          if (res.status === 502 || res.status === 503 || res.status === 504) {
            startPolling(true);
          }
          return;
        }
        const html = await res.text();
        if (currentMarker.startsWith("build:")) {
          const metaMatch = html.match(/<meta\s+name=["']app-build["']\s+content=["']([^"']+)["']/i);
          const remoteBuild = metaMatch?.[1] ? `build:${metaMatch[1]}` : null;
          if (remoteBuild && remoteBuild !== currentMarker) {
            if (hasRecentlyReloadedBuild(remoteBuild)) return;
            startPolling(true, remoteBuild);
          }
          return;
        }
        const scriptMatch = html.match(/src=["'](\/assets\/index-[^"']+\.js)["']/);
        const remoteScript = scriptMatch?.[1] ? `script:${scriptMatch[1]}` : null;
        if (remoteScript && remoteScript !== currentMarker) {
          if (hasRecentlyReloadedBuild(remoteScript)) return;
          startPolling(true, remoteScript);
        }
      } catch {
        // Ignore transient offline hiccups on passive checks
      }
    };

    const onPreloadError = (event: Event) => {
      event.preventDefault();
      // Only reload if a newer build is actually live; ignore transient mobile network hiccups on background prewarms
      void checkForNewFrontendBuild(true);
    };

    const onCustomUpdating = (event: Event) => {
      const detail = (event as CustomEvent<{ needsReload?: boolean }>).detail;
      startPolling(Boolean(detail?.needsReload));
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void checkForNewFrontendBuild();
      }
    };

    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        void checkForNewFrontendBuild(true);
      }
    };

    window.addEventListener("vite:preloadError", onPreloadError);
    window.addEventListener("cafe:software-updating", onCustomUpdating);
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisibilityChange);
    const unsubSocket = onSocketConnect(() => {
      void checkForNewFrontendBuild();
    });
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void checkForNewFrontendBuild();
      }
    }, 45000);

    return () => {
      window.removeEventListener("vite:preloadError", onPreloadError);
      window.removeEventListener("cafe:software-updating", onCustomUpdating);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      unsubSocket();
      window.clearInterval(intervalId);
    };
  }, [qc]);

  if (!updating) return null;
  return <UpdatingSoftwareScreen />;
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
        <SoftwareUpdatingGuard />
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

