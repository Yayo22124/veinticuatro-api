import { Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import type { AppEnv } from "./env";
import { adminAuthRoutes } from "./routes/admin-auth";
import { eventRoutes, publicEventRoutes } from "./routes/events";
import { uploadRoutes } from "./routes/uploads";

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
app.route("/api/admin", adminAuthRoutes);
app.route("/api/admin/events", eventRoutes);
app.route("/api/events", publicEventRoutes);
app.route("/api", uploadRoutes);

app.notFound((c) => c.json({ error: "not_found" }, 404));

app.onError((err, c) => {
  if (err instanceof HTTPException) {
    return c.json({ error: err.message || "error" }, err.status);
  }
  console.error(err);
  return c.json({ error: "internal_error" }, 500);
});

export default app;
