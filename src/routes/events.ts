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
  PIN_RE,
  serializeAsset,
  serializeEvent,
  SLUG_RE,
} from "../lib/events";
import { badRequest, notFound, readJson } from "../lib/http";
import { EMAIL_RE } from "../lib/users";
import { deletePrefix } from "../lib/r2";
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

function parsePin(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value !== "string" || !PIN_RE.test(value)) badRequest("invalid_pin");
  return value;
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

    const existing = await c.env.DB.prepare("SELECT id FROM events WHERE slug = ?").bind(slug).first();
    if (existing) throw new HTTPException(409, { message: "slug_taken" });

    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    // Legacy galleries keep their current bucket folder untouched.
    const storagePrefix = legacy ? `${slug}/` : `events/${id}/`;

    await c.env.DB.prepare(
      `INSERT INTO events (id, slug, title, event_date, status, pin_hash, storage_prefix, layout,
         expires_at, extension_months, quota_bytes, created_at, updated_at, client_name, client_email)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
    return c.json({ event: serializeEvent(event), assets: results.map(serializeAsset) });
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

    const sets: string[] = [];
    const values: unknown[] = [];
    const set = (column: string, value: unknown) => {
      sets.push(`${column} = ?`);
      values.push(value);
    };

    if (title !== undefined) set("title", title);
    if (eventDate !== undefined) set("event_date", eventDate);
    if (status !== undefined) set("status", status);
    if (pin !== undefined) set("pin_hash", pin ? await hashPin(pin) : null);
    if (clientName !== undefined) set("client_name", clientName);
    if (clientEmail !== undefined) set("client_email", clientEmail);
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

  .delete("/:id", async (c) => {
    const event = (await getEventById(c.env.DB, c.req.param("id"))) ?? notFound();

    // Safety: legacy galleries (already delivered to clients) are only
    // unregistered from D1. Their files in R2 are never touched from here.
    let removed = { count: 0, bytes: 0 };
    if (event.layout === "v2" && event.storage_prefix.startsWith(`events/${event.id}/`)) {
      removed = await deletePrefix(c.env.BUCKET, event.storage_prefix);
    }

    await c.env.DB.prepare("DELETE FROM events WHERE id = ?").bind(event.id).run();
    return c.json({ ok: true, storageDeleted: event.layout === "v2", removedObjects: removed.count, removedBytes: removed.bytes });
  });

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
