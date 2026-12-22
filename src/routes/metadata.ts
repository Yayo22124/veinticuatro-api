import { Hono } from "hono";
import type { AppEnv } from "../env";
import { type AssetRow, getEventById } from "../lib/events";
import { badRequest, notFound, readJson } from "../lib/http";
import { presignDownload, presignPut } from "../lib/r2";
import { requireStaff } from "../middleware/auth";

/**
 * Metadata cleanup of photos already uploaded (v2 events only).
 * The browser does the work: it downloads each original with a signed GET,
 * strips metadata losslessly and PUTs it back to the same key, then calls
 * /confirm so the stored sizes and the event's usage stay right. Asset ids,
 * previews, order, cover and counters do not change.
 */

const PAGE_SIZE = 25;
const URL_TTL_SECONDS = 60 * 60;
/** Only JPEG and PNG are cleaned. */
const CLEANABLE_SQL = "(lower(original_key) LIKE '%.jpg' OR lower(original_key) LIKE '%.jpeg' OR lower(original_key) LIKE '%.png')";

async function v2EventOr404(c: { env: AppEnv["Bindings"] }, id: string) {
  const event = (await getEventById(c.env.DB, id)) ?? notFound("event_not_found");
  // Delivered legacy galleries (xv-aime) keep their files untouched.
  if (event.layout !== "v2") badRequest("legacy_not_supported");
  return event;
}

export const metadataRoutes = new Hono<AppEnv>()
  .use("/events/:id/metadata/*", requireStaff)

  /** One page of photos with signed GET/PUT URLs for the same original key. */
  .post("/events/:id/metadata/targets", async (c) => {
    const event = await v2EventOr404(c, c.req.param("id"));
    const body = await readJson(c);
    const offset = Number(body.offset ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0) badRequest("invalid_offset");

    const total = await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM assets WHERE event_id = ? AND kind = 'photo' AND ${CLEANABLE_SQL}`,
    )
      .bind(event.id)
      .first<{ n: number }>();
    const { results } = await c.env.DB.prepare(
      `SELECT * FROM assets WHERE event_id = ? AND kind = 'photo' AND ${CLEANABLE_SQL}
       ORDER BY sort_order, file_name, id LIMIT ? OFFSET ?`,
    )
      .bind(event.id, PAGE_SIZE, offset)
      .all<AssetRow>();

    const items = await Promise.all(
      results.map(async (a) => ({
        id: a.id,
        fileName: a.file_name,
        contentType: a.content_type,
        width: a.width,
        height: a.height,
        getUrl: await presignDownload(c.env, a.original_key, a.file_name, URL_TTL_SECONDS),
        putUrl: await presignPut(c.env, a.original_key, URL_TTL_SECONDS),
      })),
    );
    const next = offset + results.length;
    return c.json({ items, total: total?.n ?? 0, nextOffset: results.length === PAGE_SIZE ? next : null });
  })

  /** Re-reads the sizes of rewritten originals from R2 and updates the usage. */
  .post("/events/:id/metadata/confirm", async (c) => {
    const event = await v2EventOr404(c, c.req.param("id"));
    const body = await readJson(c);
    const ids = body.ids;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > PAGE_SIZE || !ids.every((id) => typeof id === "string")) {
      badRequest("invalid_ids");
    }

    const placeholders = ids.map(() => "?").join(",");
    const { results } = await c.env.DB.prepare(
      `SELECT * FROM assets WHERE event_id = ? AND id IN (${placeholders})`,
    )
      .bind(event.id, ...ids)
      .all<AssetRow>();

    const now = new Date().toISOString();
    const statements: D1PreparedStatement[] = [];
    let delta = 0;
    for (const asset of results) {
      const head = await c.env.BUCKET.head(asset.original_key);
      if (!head || head.size === asset.original_bytes) continue;
      delta += head.size - asset.original_bytes;
      statements.push(
        c.env.DB.prepare("UPDATE assets SET original_bytes = ? WHERE id = ?").bind(head.size, asset.id),
      );
    }
    if (statements.length > 0) {
      statements.push(
        c.env.DB.prepare("UPDATE events SET total_bytes = MAX(0, total_bytes + ?), updated_at = ? WHERE id = ?").bind(
          delta,
          now,
          event.id,
        ),
      );
      await c.env.DB.batch(statements);
    }
    return c.json({ updated: statements.length > 0 ? statements.length - 1 : 0, deltaBytes: delta });
  });
