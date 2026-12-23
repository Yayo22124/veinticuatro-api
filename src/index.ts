import { Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { runExpiryCheck } from "./cron/expiry";
import type { AppEnv, Bindings } from "./env";
import { requireRole, requireStaff } from "./middleware/auth";
import { authRoutes, legacyAdminAuthRoutes } from "./routes/auth";
import { contractRoutes, publicContractRoutes } from "./routes/contracts";
import { documentRoutes } from "./routes/documents";
import { downloadRoutes } from "./routes/download";
import { eventDeletionRoutes, eventRoutes, publicEventRoutes } from "./routes/events";
import { internalRoutes } from "./routes/internal";
import { landingRoutes, publicLandingRoutes } from "./routes/landing";
import { metadataRoutes } from "./routes/metadata";
import { metricRoutes } from "./routes/metrics";
import { uploadRoutes } from "./routes/uploads";
import { invitationAuthRoutes, userRoutes } from "./routes/users";

const app = new Hono<AppEnv>();

app.use("/api/*", (c, next) => {
  const allowed = c.env.ALLOWED_ORIGINS.split(",").map((o) => o.trim());
  return cors({
    origin: (origin) => (allowed.includes(origin) ? origin : null),
    allowMethods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization"],
    maxAge: 600,
  })(c, next);
});

app.get("/api/health", (c) => c.json({ ok: true }));

// Auth
app.route("/api/auth", authRoutes);
app.route("/api/auth", invitationAuthRoutes); // /invite, /accept-invite
app.route("/api/users", userRoutes); // sysadmin only
app.route("/api/admin", legacyAdminAuthRoutes); // transitional POST /api/admin/login

// Admin + sysadmin (Bearer JWT)
app.route("/api/admin/events", eventRoutes);
app.route("/api", uploadRoutes); // /upload-url, /assets/confirm, /admin/assets/:id
app.route("/api/admin", documentRoutes); // /events/:id/documents, /documents/:docId
app.route("/api/admin", contractRoutes); // /events/:id/contract[/sign|/link|/pdf|/preview]
app.route("/api/admin", metadataRoutes); // /events/:id/metadata/targets|confirm
app.route("/api/admin", landingRoutes); // /landing/upload-url, /landing/photos[/:slot]

// Public
app.route("/api/events", publicEventRoutes);
app.route("/api/events", eventDeletionRoutes); // DELETE /:id (staff, confirmed)
app.route("/api", metricRoutes); // /track/view, /admin/events/:id/reconcile (admin)
app.route("/api", downloadRoutes); // /download/:assetId (signed link)
app.route("/api/landing", publicLandingRoutes); // /photos, /files/:slot/:name (landing page)

// Manual run of the daily expiry check (sysadmin), handy for testing
app.post("/api/admin/cron/expiry-check", requireStaff, requireRole("sysadmin"), async (c) =>
  c.json(await runExpiryCheck(c.env)),
);

// Server-to-server (Vercel)
app.route("/api/internal/contracts", publicContractRoutes); // /contract/<token> page
app.route("/api/internal", internalRoutes);

app.notFound((c) => c.json({ error: "not_found" }, 404));

app.onError((err, c) => {
  if (err instanceof HTTPException) {
    return c.json({ error: err.message || "error" }, err.status);
  }
  console.error(err);
  return c.json({ error: "internal_error" }, 500);
});

export default {
  fetch: app.fetch,
  /** Daily Cron Trigger (see `triggers.crons` in wrangler.jsonc). */
  scheduled(_controller: ScheduledController, env: Bindings, ctx: ExecutionContext) {
    ctx.waitUntil(runExpiryCheck(env));
  },
} satisfies ExportedHandler<Bindings>;
