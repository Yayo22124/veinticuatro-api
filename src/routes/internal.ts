import { Hono } from "hono";
import type { AppEnv } from "../env";
import { verifyPin } from "../lib/crypto";
import { effectiveStatus, type EventRow, getEventBySlug, PIN_RE } from "../lib/events";
import { notFound, readJson } from "../lib/http";
import { requireInternal } from "../middleware/auth";

/** R2 keys of the chosen cover images (WebP preview when available). */
async function coverKeys(db: D1Database, event: EventRow) {
  const keyOf = async (id: string | null) => {
    if (!id) return null;
    const asset = await db
      .prepare("SELECT preview_key, original_key FROM assets WHERE id = ? AND event_id = ? AND kind = 'photo'")
      .bind(id, event.id)
      .first<{ preview_key: string | null; original_key: string }>();
    return asset ? (asset.preview_key ?? asset.original_key) : null;
  };
  return { landscapeKey: await keyOf(event.cover_landscape_asset_id), portraitKey: await keyOf(event.cover_portrait_asset_id) };
}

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
      covers: await coverKeys(c.env.DB, event),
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
