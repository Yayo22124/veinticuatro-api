import { Hono } from "hono";
import type { AppEnv } from "../env";
import { assetIdFromKey, sha256Hex } from "../lib/crypto";
import { type AssetRow, type EventRow, getEventById, getEventBySlug } from "../lib/events";
import { notFound, readJson } from "../lib/http";
import { listAll } from "../lib/r2";
import { assetKindFor, baseName, classify, fileNameOf } from "../lib/storage";
import { requireStaff } from "../middleware/auth";

const BOT_UA_RE =
  /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|discord|slack|embedly|curl|wget|python|httpclient|axios|node-fetch|headless|lighthouse|pingdom|uptime|monitor/i;

export const metricRoutes = new Hono<AppEnv>()
  /**
   * Public beacon from the gallery page. Counts one view per visitor per day
   * (hash of salt + IP + UA + day: no raw IP is stored) and skips bots.
   */
  .post("/track/view", async (c) => {
    const ua = c.req.header("User-Agent") ?? "";
    const origin = c.req.header("Origin") ?? "";
    const allowed = c.env.ALLOWED_ORIGINS.split(",").map((o) => o.trim());
    if (!ua || BOT_UA_RE.test(ua) || !allowed.includes(origin)) return c.body(null, 204);

    const body = await readJson(c);
    const slug = typeof body.slug === "string" ? body.slug : "";
    const event = slug ? await getEventBySlug(c.env.DB, slug) : null;
    if (!event || event.status === "draft") return c.body(null, 204);

    const day = new Date().toISOString().slice(0, 10);
    const ip = c.req.header("CF-Connecting-IP") ?? "";
    const visitor = await sha256Hex(`${c.env.VIEW_HASH_SALT}|${ip}|${ua}|${day}`);

    const inserted = await c.env.DB.prepare(
      "INSERT OR IGNORE INTO event_views (event_id, day, visitor_hash) VALUES (?, ?, ?)",
    )
      .bind(event.id, day, visitor)
      .run();
    if (inserted.meta.changes > 0) {
      await c.env.DB.prepare("UPDATE events SET view_count = view_count + 1 WHERE id = ?").bind(event.id).run();
    }
    return c.body(null, 204);
  })

  /**
   * Compares D1 against the real bucket contents (ListObjectsV2).
   * With ?apply=1: imports files missing in D1 (e.g. legacy galleries) and
   * sets total_bytes to the real size. Never deletes anything.
   */
  .post("/admin/events/:id/reconcile", requireStaff, async (c) => {
    const event = (await getEventById(c.env.DB, c.req.param("id"))) ?? notFound();
    const apply = c.req.query("apply") === "1";
    return c.json(await reconcile(c.env.DB, c.env.BUCKET, event, apply));
  });

async function reconcile(db: D1Database, bucket: R2Bucket, event: EventRow, apply: boolean) {
  // events/<id>/docs/ holds contracts and receipts: never gallery files, never quota.
  const docsPrefix = `${event.storage_prefix}docs/`;
  const objects = (await listAll(bucket, event.storage_prefix)).filter((o) => !o.key.startsWith(docsPrefix));
  const r2TotalBytes = objects.reduce((sum, o) => sum + o.size, 0);

  const previews = new Map<string, R2Object>();
  const mains: R2Object[] = [];
  for (const object of objects) {
    const kind = classify(object.key.slice(event.storage_prefix.length), event.layout);
    if (kind === "preview") previews.set(baseName(fileNameOf(object.key)).toLowerCase(), object);
    else if (kind) mains.push(object);
  }

  const { results: assets } = await db
    .prepare("SELECT * FROM assets WHERE event_id = ?")
    .bind(event.id)
    .all<AssetRow>();
  const knownKeys = new Set(assets.map((a) => a.original_key));
  const objectKeys = new Set(objects.map((o) => o.key));
  const missingInR2 = assets.filter((a) => !objectKeys.has(a.original_key)).map((a) => a.original_key);
  const missingInD1 = mains.filter((o) => !knownKeys.has(o.key));

  let imported = 0;
  if (apply) {
    const now = new Date().toISOString();
    const statements: D1PreparedStatement[] = [];
    let order = assets.reduce((max, a) => Math.max(max, a.sort_order), 0);
    const sorted = [...missingInD1].sort((a, b) =>
      a.key.localeCompare(b.key, undefined, { numeric: true, sensitivity: "base" }),
    );

    for (const object of sorted) {
      const fileName = fileNameOf(object.key);
      const kind = assetKindFor(fileName);
      const preview = kind === "photo" ? previews.get(baseName(fileName).toLowerCase()) : undefined;
      statements.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO assets (id, event_id, kind, file_name, original_key, original_bytes,
               preview_key, preview_bytes, content_type, sort_order, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            await assetIdFromKey(object.key),
            event.id,
            kind,
            fileName,
            object.key,
            object.size,
            preview?.key ?? null,
            preview?.size ?? 0,
            object.httpMetadata?.contentType ?? null,
            ++order,
            now,
          ),
      );
    }
    statements.push(
      db.prepare("UPDATE events SET total_bytes = ?, updated_at = ? WHERE id = ?").bind(r2TotalBytes, now, event.id),
    );
    for (let i = 0; i < statements.length; i += 50) {
      await db.batch(statements.slice(i, i + 50));
    }
    imported = missingInD1.length;
  }

  return {
    eventId: event.id,
    storagePrefix: event.storage_prefix,
    applied: apply,
    d1TotalBytes: event.total_bytes,
    r2TotalBytes,
    r2ObjectCount: objects.length,
    d1AssetCount: assets.length,
    missingInD1: missingInD1.length,
    missingInR2,
    imported,
  };
}
