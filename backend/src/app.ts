import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import path from "path";
import rateLimit from "express-rate-limit";

import authRouter from "./routes/auth.routes.js";
import menuRoutes from "./routes/menu.routes.js";
import restaurantRouter from "./routes/restaurant.routes.js";
import subscriptionRouter from "./routes/subscription.routes.js";
import tablesRouter from "./routes/tables.routes.js";
import ordersRouter from "./routes/orders.routes.js";
import staffRouter from "./routes/staff.routes.js";
import reportsRouter from "./routes/reports.routes.js";
import dashboardRouter from "./routes/dashboard.routes.js";
import publicRouter from "./routes/public.routes.js";
import adminRouter from "./routes/admin.routes.js";
import notificationsRouter from "./routes/notifications.routes.js";
import { errorHandler } from "./middlewares/error.middleware.js";
import { corsOrigin } from "./config/cors.js";

const app = express();

// Do not advertise the framework/version in responses.
app.disable("x-powered-by");

// Trust-proxy is opt-in via the TRUST_PROXY env var (hop count like "1",
// or a comma-separated proxy IP list). Behind the deployment's nginx /
// reverse proxy this makes express-rate-limit key on the real client IP
// from X-Forwarded-For instead of the shared proxy address. Unset means
// Express's safe default (trust no proxy), so direct clients cannot spoof
// their IP with a forged X-Forwarded-For header.
const trustProxy = process.env.TRUST_PROXY?.trim();
if (trustProxy) {
  const hops = Number(trustProxy);
  app.set("trust proxy", Number.isInteger(hops) ? hops : trustProxy);
}

// Minimal security headers (no new dependency). These cover the API JSON
// surface and the statically served /uploads images: content sniffing and
// clickjacking/framing are disabled, referrers are not leaked, and HSTS is
// only emitted in production (where TLS termination is expected).
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "no-referrer");
  if (process.env.NODE_ENV === "production") {
    res.setHeader(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains",
    );
  }
  next();
});

// Fail-closed CORS allowlist (see config/cors.ts). The previous
// `CORS_ORIGIN?.split(",") ?? true` reflected ANY origin with credentials
// when the variable was unset.
app.use(
  cors({
    origin: corsOrigin,
    credentials: true,
  }),
);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

app.use("/uploads", express.static(path.join(process.cwd(), "uploads")));

app.use("/api/menu", menuRoutes);

app.get("/health", (_request, response) => {
  response.status(200).json({
    status: "ok",
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  });
});

// Throttle the whole /api/auth group (100 req / 15 min per IP) to slow
// down OTP-flooding / password-reset abuse, but never the /me endpoint —
// it is how the frontend hydrates its session on every protected page and
// must stay fast.
app.use(
  "/api/auth",
  rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    limit: 100,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skip: (req) => req.path.endsWith("/me"),
  }),
);
app.use("/api/auth", authRouter);
app.use("/api/restaurants", restaurantRouter);
app.use("/api", subscriptionRouter);
app.use("/api/tables", tablesRouter);
app.use("/api/orders", ordersRouter);
app.use("/api/staff", staffRouter);
app.use("/api/reports", reportsRouter);
app.use("/api/dashboard", dashboardRouter);
app.use("/api/notifications", notificationsRouter);
// Super-admin panel (restaurants + subscriptions + platform activity).
// Requires the ADMIN_EMAIL env var to identify the operator; see
// `middlewares/requireSuperAdmin.ts`. Without it, every admin endpoint
// returns 503 so a misconfigured deployment cannot be operated.
app.use("/api/admin", adminRouter);
// Throttle public order placement per table (QR token) so rapid repeated
// taps on "Place Order" cannot flood the endpoint with duplicate orders.
// Keyed on the token so each table gets its own small budget; the read-only
// menu fetches are left fast. When the limit is hit, respond with the
// project's standard error envelope so the customer UI shows a clear
// message instead of a raw 429. This must be registered before the public
// router so it intercepts the order requests.
app.use(
  "/api/public/qr/:qrToken/orders",
  rateLimit({
    windowMs: 60 * 1000, // 1 minute
    limit: 5, // at most 5 order attempts per table per minute
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: (req) =>
      typeof req.params.qrToken === "string" ? req.params.qrToken : "anon",
    message: {
      success: false,
      message: "Too many order attempts. Please try again shortly.",
    },
  }),
);
// Dedicated limiter for login-free order tracking. The endpoint is a
// bearer-token lookup, so throttle per IP to stop scripts from brute-forcing
// tokens or hammering the database. Registered before the public router.
app.use(
  "/api/public/orders/track",
  rateLimit({
    windowMs: 60 * 1000, // 1 minute
    limit: 30, // 30 tracking lookups per IP per minute
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: {
      success: false,
      message: "Too many tracking requests. Please try again shortly.",
    },
  }),
);
// Public (unauthenticated) customer-facing surface.
//
// Throttle the menu-fetch endpoints (a QR scan or a curious user with a
// token should be able to load the menu a handful of times, not hammer
// them at 100 req/s). The order-placement limiter (above) covers the
// POST /orders endpoint; this one covers the GETs.
app.use(
  "/api/public",
  rateLimit({
    windowMs: 60 * 1000, // 1 minute
    limit: 30, // 30 menu fetches per IP per minute — generous for real
               // customers, still stops a script that loops through tokens
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: {
      success: false,
      message: "Too many requests. Please try again shortly.",
    },
  }),
);
// Public (unauthenticated) customer-facing surface
app.use("/api/public", publicRouter);

// 404 catch-all — must come after all route definitions.
app.use((_req, res) => {
  res.status(404).json({
    success: false,
    message: "Route not found",
  });
});

// Global error handler — must be registered last.
app.use(errorHandler);

export default app;
