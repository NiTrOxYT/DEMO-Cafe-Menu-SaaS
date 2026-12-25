import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { pinoHttp } from "pino-http";
import path from "path";
import authRoutes from "./routes/auth.js";
import menuRoutes from "./routes/menu.js";
import ordersRoutes from "./routes/orders.js";
import rewardsRoutes from "./routes/rewards.js";
import analyticsRoutes from "./routes/analytics.js";
import expensesRoutes from "./routes/expenses.js";
import settingsRoutes from "./routes/settings.js";
import storageRoutes from "./routes/storage.js";
import healthRoutes from "./routes/health.js";
import sessionsRoutes from "./routes/sessions.js";
import offersRoutes from "./routes/offers.js";
import inventoryRoutes from "./routes/inventory.js";
import rawMaterialsRoutes from "./routes/rawMaterials.js";
import customerAccessRoutes from "./routes/customerAccess.js";
import printingRoutes from "./routes/printing.js";
import printAgentRoutes from "./routes/printAgent.js";
import backupsRoutes from "./routes/backups.js";
import usersRoutes from "./routes/users.js";
import pushRoutes from "./routes/push.js";
import { UPLOAD_DIR } from "./lib/storage.js";
import { csrfOriginGuard, isAllowedOrigin, sanitizeServerErrors, securityHeaders } from "./lib/security.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(securityHeaders);
  app.use(sanitizeServerErrors);

  // Strict origin reflection check (same-host proxy/LAN or ALLOWED_ORIGINS allowlist)
  app.use((req, res, next) => {
    const hostHeader = (req.get("x-forwarded-host") || req.get("host") || "").split(",")[0].trim();
    return cors({
      origin: (origin, cb) => {
        if (!origin) return cb(null, false);
        return cb(null, isAllowedOrigin(origin, hostHeader));
      },
      credentials: true,
    })(req, res, next);
  });
  app.use(cookieParser());
  app.use(express.json({ limit: "5mb" }));
  app.use(express.urlencoded({ extended: true, limit: "5mb" }));

  // Request logger
  if (process.env.NODE_ENV !== "test") {
    app.use(pinoHttp({
      // Keep request logs useful without recording cookies, authorization headers,
      // client IPs, or one-time scan tokens from query strings.
      serializers: {
        req: (req) => ({
          id: req.id,
          method: req.method,
          url: String(req.url || "/").split("?", 1)[0],
        }),
      },
      autoLogging: {
        ignore: (req) => req.url?.startsWith("/api/health") || req.url?.startsWith("/uploads/"),
      },
    }));
  }

  // Static uploads directory serving with MIME-sniff & script execution guards
  app.use(
    "/uploads",
    express.static(UPLOAD_DIR, {
      setHeaders: (res) => {
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
      },
    }),
  );

  // Prevent stale proxy/browser caching on dynamic API endpoints
  app.use("/api", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.setHeader("Pragma", "no-cache");
    next();
  });

  // CSRF origin check on authenticated mutating requests
  app.use("/api", csrfOriginGuard);

  // Outbound Windows Print Agent API (Bearer-authenticated, no browser cookies)
  app.use("/api/print-agent", printAgentRoutes);

  // Mount API routes
  app.use("/api/auth", authRoutes);
  app.use("/api", customerAccessRoutes);
  app.use("/api", menuRoutes);
  app.use("/api", offersRoutes);
  app.use("/api", inventoryRoutes);
  app.use("/api", rawMaterialsRoutes);
  app.use("/api", ordersRoutes);
  app.use("/api", sessionsRoutes);
  app.use("/api", printingRoutes);
  app.use("/api/rewards", rewardsRoutes);
  app.use("/api", analyticsRoutes);
  app.use("/api", expensesRoutes);
  app.use("/api", settingsRoutes);
  app.use("/api/storage", storageRoutes);
  app.use("/api/backups", backupsRoutes);
  app.use("/api/rbac", usersRoutes);
  app.use("/api", pushRoutes);
  app.use("/api", healthRoutes);

  // 404 handler for API routes
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Endpoint not found" });
  });

  return app;
}

