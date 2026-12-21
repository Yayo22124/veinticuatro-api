import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppEnv } from "../env";
import { hashPin } from "../lib/crypto";
import {
  type AssetRow,
  computeExpiresAt,
  DATE_RE,
  effectiveStatus,
  EVENT_STATUSES,
  type EventRow,
  type EventStatus,
  EXTENSION_MONTHS,
  getEventById,
  orientationOf,
  PIN_RE,
  serializeAsset,
  serializeEvent,
  SLUG_RE,
} from "../lib/events";
import { deleteEventAssets, MAX_ASSETS_PER_DELETE } from "../lib/asset-deletion";
import { deleteEventWithConfirmation } from "../lib/event-deletion";
import { badRequest, notFound, readJson } from "../lib/http";
import { presignPreview } from "../lib/r2";
import { EMAIL_RE } from "../lib/users";
import { requireStaff } from "../middleware/auth";

function optionalString(value: unknown, field: string, max = 200): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.trim().length === 0 || value.length > max) badRequest(`invalid_${field}`);
  return value.trim();
}

function parseStatus(value: unknown): EventStatus | undefined {
  if (value === undefined) return undefined;
  if (!EVENT_STATUSES.includes(value as EventStatus)) badRequest("invalid_status");
  return value as EventStatus;
}

function parseExtension(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (!EXTENSION_MONTHS.includes(value as 0 | 6 | 12)) badRequest("invalid_extension_months");
  return value as number;
}

function parseEventDate(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value !== "string" || !DATE_RE.test(value) || Number.isNaN(Date.parse(value))) badRequest("invalid_event_date");
  return value;
}

function parseClientEmail(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value !== "string" || value.length > 254 || !EMAIL_RE.test(value.trim())) badRequest("invalid_client_email");
  return value.trim().toLowerCase();
}

function parseClientName(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || (typeof value === "string" && value.trim() === "")) return null;
  return optionalString(value, "client_name", 120);
}

/** Optional free text: undefined = untouched, "" / null = cleared. */
function parseOptionalText(value: unknown, field: string, max: number): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || (typeof value === "string" && value.trim() === "")) return null;
  return optionalString(value, field, max);
}

function parsePin(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value !== "string" || !PIN_RE.test(value)) badRequest("invalid_pin");
  return value;
}

/** Validates a cover choice: a photo of this event with the right orientation. */
async function parseCover(
  db: D1Database,
  event: EventRow,
  value: unknown,
  orientation: "landscape" | "portrait",
): Promise<string | null | undefined> {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") badRequest("invalid_cover");
  const asset = await db
    .prepare("SELECT * FROM assets WHERE id = ? AND event_id = ?")
    .bind(value, event.id)
    .first<AssetRow>();
  if (!asset || asset.kind !== "photo") badRequest("invalid_cover");
  // Legacy imports have no stored dimensions; the dashboard checks those.
  const actual = orientationOf(asset);
  if (actual && actual !== orientation) badRequest(`cover_must_be_${orientation}`);
  return asset.id;
}

export const eventRoutes = new Hono<AppEnv>()
  .use("*", requireStaff)

  .get("/", async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT e.*, (SELECT COUNT(*) FROM assets a WHERE a.event_id = e.id) AS asset_count
       FROM events e ORDER BY COALESCE(e.event_date, e.created_at) DESC`,
    ).all<EventRow & { asset_count: number }>();
    return c.json({ events: results.map((e) => serializeEvent(e, { assetCount: e.asset_count })) });
  })

  .post("/", async (c) => {
    const body = await readJson(c);
    const title = optionalString(body.title, "title") ?? badRequest("invalid_title");
    const slug = optionalString(body.slug, "slug", 120) ?? badRequest("invalid_slug");
    if (!SLUG_RE.test(slug) || slug === "events") badRequest("invalid_slug");

    const legacy = body.legacy === true;
    const eventDate = parseEventDate(body.eventDate) ?? null;
    const pin = parsePin(body.pin) ?? null;
    const status = parseStatus(body.status) ?? (legacy ? "active" : "draft");
    const extensionMonths = parseExtension(body.extensionMonths) ?? 0;
    const clientName = parseClientName(body.clientName) ?? null;
    const clientEmail = parseClientEmail(body.clientEmail) ?? null;
    const clientPhone = parseOptionalText(body.clientPhone, "client_phone", 40) ?? null;
    const eventType = parseOptionalText(body.eventType, "event_type", 80) ?? null;
    const eventVenue = parseOptionalText(body.eventVenue, "event_venue", 300) ?? null;

    const existing = await c.env.DB.prepare("SELECT id FROM events WHERE slug = ?").bind(slug).first();
    if (existing) throw new HTTPException(409, { message: "slug_taken" });

    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    // Legacy galleries keep their current bucket folder untouched.
    const storagePrefix = legacy ? `${slug}/` : `events/${id}/`;

    await c.env.DB.prepare(
      `INSERT INTO events (id, slug, title, event_date, status, pin_hash, storage_prefix, layout,
         expires_at, extension_months, quota_bytes, created_at, updated_at, client_name, client_email,
         client_phone, event_type, event_venue)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        id,
        slug,
        title,
        eventDate,
        status,
        pin ? await hashPin(pin) : null,
        storagePrefix,
        legacy ? "legacy" : "v2",
        computeExpiresAt(createdAt, extensionMonths),
        extensionMonths,
        Number(c.env.DEFAULT_QUOTA_BYTES) || 26843545600,
        createdAt,
        createdAt,
        clientName,
        clientEmail,
        clientPhone,
        eventType,
        eventVenue,
      )
      .run();

    const created = await getEventById(c.env.DB, id);
    return c.json({ event: serializeEvent(created!) }, 201);
  })

  .get("/:id", async (c) => {
    const event = (await getEventById(c.env.DB, c.req.param("id"))) ?? notFound();
    const { results } = await c.env.DB.prepare(
      "SELECT * FROM assets WHERE event_id = ? ORDER BY sort_order, file_name",
    )
      .bind(event.id)
      .all<AssetRow>();
    // Inline thumbnails for the dashboard grid (presigning is local HMAC, no network).
    const assets = await Promise.all(
      results.map(async (asset) => {
        const key = asset.kind === "photo" ? (asset.preview_key ?? asset.original_key) : null;
        return { ...serializeAsset(asset), previewUrl: key ? await presignPreview(c.env, key) : null };
      }),
    );
    return c.json({ event: serializeEvent(event), assets });
  })

  .patch("/:id", async (c) => {
    const event = (await getEventById(c.env.DB, c.req.param("id"))) ?? notFound();
    const body = await readJson(c);

    const title = optionalString(body.title, "title");
    const eventDate = parseEventDate(body.eventDate);
    const status = parseStatus(body.status);
    const extensionMonths = parseExtension(body.extensionMonths);
    const pin = parsePin(body.pin);
    const clientName = parseClientName(body.clientName);
    const clientEmail = parseClientEmail(body.clientEmail);
    const clientPhone = parseOptionalText(body.clientPhone, "client_phone", 40);
    const eventType = parseOptionalText(body.eventType, "event_type", 80);
    const eventVenue = parseOptionalText(body.eventVenue, "event_venue", 300);
    const coverLandscape = await parseCover(c.env.DB, event, body.coverLandscapeAssetId, "landscape");
    const coverPortrait = await parseCover(c.env.DB, event, body.coverPortraitAssetId, "portrait");
    const finalLandscape = coverLandscape === undefined ? event.cover_landscape_asset_id : coverLandscape;
    const finalPortrait = coverPortrait === undefined ? event.cover_portrait_asset_id : coverPortrait;
    if (finalLandscape && finalLandscape === finalPortrait) badRequest("covers_must_differ");

    let slug: string | undefined;
    if (body.slug !== undefined && body.slug !== event.slug) {
      // Legacy galleries read the R2 folder named after their slug: renaming would break them.
      if (event.layout === "legacy") badRequest("legacy_slug_locked");
      slug = optionalString(body.slug, "slug", 120) ?? badRequest("invalid_slug");
      if (!SLUG_RE.test(slug) || slug === "events") badRequest("invalid_slug");
      const taken = await c.env.DB.prepare("SELECT id FROM events WHERE slug = ? AND id <> ?").bind(slug, event.id).first();
      if (taken) throw new HTTPException(409, { message: "slug_taken" });
    }

    const sets: string[] = [];
    const values: unknown[] = [];
    const set = (column: string, value: unknown) => {
      sets.push(`${column} = ?`);
      values.push(value);
    };

    if (title !== undefined) set("title", title);
    if (slug !== undefined) set("slug", slug);
    if (coverLandscape !== undefined) set("cover_landscape_asset_id", coverLandscape);
    if (coverPortrait !== undefined) set("cover_portrait_asset_id", coverPortrait);
    if (eventDate !== undefined) set("event_date", eventDate);
    if (status !== undefined) set("status", status);
    if (pin !== undefined) set("pin_hash", pin ? await hashPin(pin) : null);
    if (clientName !== undefined) set("client_name", clientName);
    if (clientEmail !== undefined) set("client_email", clientEmail);
    if (clientPhone !== undefined) set("client_phone", clientPhone);
    if (eventType !== undefined) set("event_type", eventType);
    if (eventVenue !== undefined) set("event_venue", eventVenue);
    if (extensionMonths !== undefined) {
      const expiresAt = computeExpiresAt(event.created_at, extensionMonths);
      set("extension_months", extensionMonths);
      set("expires_at", expiresAt);
      // An extension restarts the notification cycle (and revives an expired event).
      if (expiresAt !== event.expires_at) {
        set("last_notified_stage", null);
        set("delete_alert_sent_at", null);
        if (event.status === "expired" && status === undefined && Date.parse(expiresAt) > Date.now()) set("status", "active");
      }
    }
    if (sets.length === 0) badRequest("nothing_to_update");
    set("updated_at", new Date().toISOString());

    await c.env.DB.prepare(`UPDATE events SET ${sets.join(", ")} WHERE id = ?`)
      .bind(...values, event.id)
      .run();
    return c.json({ event: serializeEvent((await getEventById(c.env.DB, event.id))!) });
  })

  /** POST /api/admin/events/:id/assets/delete { assetIds: string[] } — bulk delete. */
  .post("/:id/assets/delete", async (c) => {
    const event = (await getEventById(c.env.DB, c.req.param("id"))) ?? notFound();
    const body = await readJson(c);
    const ids = Array.isArray(body.assetIds) ? [...new Set(body.assetIds.filter((v): v is string => typeof v === "string"))] : [];
    if (ids.length === 0 || ids.length > MAX_ASSETS_PER_DELETE) badRequest("invalid_asset_ids");

    const { results } = await c.env.DB.prepare(
      `SELECT * FROM assets WHERE event_id = ? AND id IN (SELECT value FROM json_each(?))`,
    )
      .bind(event.id, JSON.stringify(ids))
      .all<AssetRow>();
    if (results.length !== ids.length) badRequest("asset_not_in_event");

    return c.json({ ok: true, ...(await deleteEventAssets(c, event, results)) });
  })

  .delete("/:id", (c) => deleteEventWithConfirmation(c, c.req.param("id")));

/** Public, unauthenticated metadata (no assets, no keys). */
export const publicEventRoutes = new Hono<AppEnv>().get("/:slug", async (c) => {
  const event = await c.env.DB.prepare("SELECT * FROM events WHERE slug = ?")
    .bind(c.req.param("slug"))
    .first<EventRow>();
  if (!event || event.status === "draft" || event.status === "archived") notFound();
  return c.json({
    slug: event.slug,
    title: event.title,
    eventDate: event.event_date,
    status: effectiveStatus(event),
    expiresAt: event.expires_at,
  });
});

/** DELETE /api/events/:id — manual deletion with explicit confirmation. */
export const eventDeletionRoutes = new Hono<AppEnv>().delete("/:id", requireStaff, (c) =>
  deleteEventWithConfirmation(c, c.req.param("id")),
);
