import { Hono } from "hono";
import type { AppEnv } from "../env";
import { verifyPin } from "../lib/crypto";
import { effectiveStatus, getEventBySlug, PIN_RE } from "../lib/events";
import { notFound, readJson } from "../lib/http";
import { requireInternal } from "../middleware/auth";

/** Server-to-server endpoints used by the Vercel gallery (X-Internal-Secret). */
export const internalRoutes = new Hono<AppEnv>()
  .use("*", requireInternal)

  .get("/events/:slug", async (c) => {
    const event = (await getEventBySlug(c.env.DB, c.req.param("slug"))) ?? notFound();
    return c.json({
      id: event.id,
      slug: event.slug,
      title: event.title,
      eventDate: event.event_date,
      status: effectiveStatus(event),
      storagePrefix: event.storage_prefix,
      layout: event.layout,
      expiresAt: event.expires_at,
      hasPin: Boolean(event.pin_hash),
    });
  })

  .post("/events/:slug/verify-pin", async (c) => {
    const event = await getEventBySlug(c.env.DB, c.req.param("slug"));
    const body = await readJson(c);
    const pin = typeof body.pin === "string" ? body.pin : "";
    const ok =
      Boolean(event?.pin_hash) && PIN_RE.test(pin) && (await verifyPin(pin, event!.pin_hash!));
    return c.json({ ok });
  });
