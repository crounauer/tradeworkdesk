import express, { type Express, type Request, type Response, type NextFunction } from "express";
import compression from "compression";
import cors from "cors";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import path from "path";
import { existsSync } from "fs";
import router from "./routes";
import { mcpMetadataRouter } from "./routes/mcp";
import { assistantOAuthMetadataRouter } from "./routes/assistant-oauth";
import { startServiceReminderScheduler } from "./lib/service-reminders";
import { getSentry } from "./lib/sentry";
import { withRequestContext } from "./lib/request-context";
import { serveDatabaseReadiness } from "./lib/database-readiness";
import { varyByAccount } from "./middlewares/vary-by-account";

const app: Express = express();
app.set("trust proxy", 1);

app.use(helmet({
  // API is consumed by a SPA on a separate domain; relax CSP and frame options
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
}));
app.use(compression());
const configuredCustomCorsOrigins = new Set(
  (process.env.CUSTOM_CORS_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
);
const allowAnyHttpsOriginInNonProduction = process.env.NODE_ENV !== "production";

// CORS: allow trusted first-party origins and explicitly configured custom domains.
const corsOptions: cors.CorsOptions = {
  origin(origin, callback) {
    // Allow requests with no origin (server-to-server, curl, mobile apps)
    if (!origin) return callback(null, true);
    const allowed =
      origin === (process.env.APP_URL || "http://localhost:3000") ||
      origin === "http://localhost:3000" ||
      origin === "http://localhost:3002" ||
      origin === "http://localhost:3003" ||
      origin === "http://localhost:5173" ||
      /^https?:\/\/([a-z0-9-]+\.)*tradeworkdesk\.co\.uk$/.test(origin) ||
      /^https?:\/\/([a-z0-9-]+\.)*vercel\.app$/.test(origin);

    const isConfiguredCustomOrigin = configuredCustomCorsOrigins.has(origin);
    const isHttpsOrigin = origin.startsWith("https://");
    const allowCustomOrigin = isConfiguredCustomOrigin || (allowAnyHttpsOriginInNonProduction && isHttpsOrigin);

    callback(null, allowed || allowCustomOrigin);
  },
  credentials: true,
};

// Public website endpoints are consumed from many tenant custom domains.
// Allow browser CORS for all origins here (no credentials required).
const publicCors: cors.CorsOptions = {
  origin: true,
  credentials: false,
};
app.use("/api/public", cors(publicCors));

// Keep stricter CORS policy for authenticated/private API routes.
app.use((req: Request, res: Response, next: NextFunction) => {
  if (req.path.startsWith("/api/public/")) {
    next();
    return;
  }
  cors(corsOptions)(req, res, next);
});

const registrationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many registration attempts. Please try again in 15 minutes." },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests. Please try again in 15 minutes." },
});

const portalAuthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests. Please try again in 15 minutes." },
});

// Public warmup endpoint — no auth, used by frontend to wake Railway on load
app.get("/api/ping", (_req: Request, res: Response) => { res.json({ ok: true }); });

// Public no-op endpoint used by some third-party scripts/extensions.
// Keep unauthenticated to avoid noisy 401 errors in local and marketing pages.
app.get("/api/mc/init", (_req: Request, res: Response) => {
  res.status(204).send();
});
app.post("/api/mc/init", (_req: Request, res: Response) => {
  res.status(204).send();
});

app.use("/api/auth/register", registrationLimiter);
app.use("/api/auth/validate-invite", authLimiter);
app.use("/api/auth/use-invite", authLimiter);
app.use("/api/portal/register", portalAuthLimiter);
app.use("/api/portal/login", portalAuthLimiter);

app.use(
  "/api/webhooks/stripe",
  express.raw({ type: "application/json" }),
  (req: Request & { rawBody?: Buffer }, _res: Response, next: NextFunction) => {
    req.rawBody = req.body as Buffer;
    next();
  }
);

app.use(express.json({
  limit: "10mb",
  verify: (req: Request & { rawBody?: Buffer }, _res, buffer) => {
    if (req.originalUrl.split("?")[0] === "/api/webhooks/resend-inbound") {
      req.rawBody = Buffer.from(buffer);
    }
  },
}));
app.use(express.urlencoded({ extended: true }));

app.get("/health", (_req: Request, res: Response) => {
  res.json({ status: "ok", v: 2 });
});

app.get("/health/ready", serveDatabaseReadiness);

// Monitoring helper endpoint: confirms if Sentry SDK is initialised.
app.get("/health/sentry", (_req: Request, res: Response) => {
  res.json({
    sentryEnabled: Boolean(process.env.SENTRY_DSN),
    sentryInitialized: Boolean(getSentry()),
    environment: process.env.SENTRY_ENV || "production",
  });
});

// Test endpoint for monitoring verification. Disabled in production unless explicitly enabled.
app.get("/api/test-error", (_req: Request, res: Response, next: NextFunction) => {
  if (process.env.NODE_ENV === "production" && process.env.ENABLE_TEST_ERROR_ENDPOINT !== "true") {
    res.status(404).json({ error: "Not found" });
    return;
  }

  next(new Error("This is a test error for Sentry verification"));
});

app.use(mcpMetadataRouter, assistantOAuthMetadataRouter);

app.use("/api", varyByAccount);

app.use("/api", withRequestContext, (req: Request, res: Response, next: NextFunction) => {
  const start = Date.now();
  res.on("finish", () => {
    const duration = Date.now() - start;
    if (duration > 500) {
      // Query strings can hold one-time sign-in codes, so log the path only.
      console.log(`[SLOW] ${req.method} ${req.originalUrl.split("?")[0]} ${res.statusCode} ${duration}ms`);
    }
  });
  next();
}, router);

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error("Unhandled error:", err.stack || err.message);
  if (err.name === "ZodError") {
    res.status(422).json({ error: "Response validation failed", details: err.message });
    return;
  }
  // Multer errors (file size, wrong type, etc.)
  if (err.name === "MulterError" || (err as { code?: string }).code === "LIMIT_FILE_SIZE") {
    const isTooLarge = (err as { code?: string }).code === "LIMIT_FILE_SIZE";
    res.status(isTooLarge ? 413 : 400).json({
      error: isTooLarge ? "File is too large. Expense statement imports support files up to 15 MB." : err.message,
    });
    return;
  }
  // Report only unexpected server errors to Sentry.
  import("./lib/sentry").then(({ captureException }) => captureException(err)).catch(() => {});
  res.status(500).json({ error: err.message || "Internal server error" });
});

export default app;

startServiceReminderScheduler();
