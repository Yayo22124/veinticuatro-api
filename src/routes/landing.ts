import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppEnv } from "../env";
import { randomToken } from "../lib/crypto";
import { badRequest, notFound, readJson } from "../lib/http";
import { deletePrefix, listAll, presignPut } from "../lib/r2";
import { requireStaff } from "../middleware/auth";

/**
 * Photos of the public landing page, managed from the dashboard.
 *
 * The browser crops and encodes each photo as WebP, PUTs it to R2 with a
 * presigned URL and then confirms it here. Files live in
 * site/landing/{slot}/{token}.webp: a replaced photo gets a new name, so the
 * public file route can be cached forever (Vercel's image optimizer fetches
 * each size once; visitors never reach the Worker or R2).
 *
 * Only that folder is ever served publicly: client galleries stay private.
 */

const PREFIX = "site/landing/";
const SLOT_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{12}$/;
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_EDGE = 8000;
const MAX_SLOTS = 200;
const PUT_URL_TTL_SECONDS = 15 * 60;

interface LandingPhotoRow {
  slot: string;
  object_key: string;
  width: number;
  height: number;
  bytes: number;
  updated_at: string;
}

const slotPrefix = (slot: string) => `${PREFIX}${slot}/`;

function parseSlot(value: unknown): string {
  if (typeof value !== "string" || !SLOT_RE.test(value)) badRequest("invalid_slot");
  return value;
}

/** Path served by GET /api/landing/files/* (relative to the folder). */
const fileName = (key: string) => key.slice(PREFIX.length);

function serialize(row: LandingPhotoRow) {
  return {
    slot: row.slot,
    file: fileName(row.object_key),
    width: row.width,
    height: row.height,
    bytes: row.bytes,
    updatedAt: row.updated_at,
  };
}

/** Width and height from the first 30 bytes of a WebP file, or null. */
function webpSize(b: Uint8Array): { width: number; height: number } | null {
  const tag = (o: number) => String.fromCharCode(...b.subarray(o, o + 4));
  if (b.length < 30 || tag(0) !== "RIFF" || tag(8) !== "WEBP") return null;
  const u16 = (o: number) => b[o]! | (b[o + 1]! << 8);
  const u24 = (o: number) => b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16);
  const chunk = tag(12);
  if (chunk === "VP8 ") return { width: u16(26) & 0x3fff, height: u16(28) & 0x3fff };
  if (chunk === "VP8L") {
    const bits = (b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24)) >>> 0;
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8X") return { width: u24(24) + 1, height: u24(27) + 1 };
  return null;
}

export const publicLandingRoutes = new Hono<AppEnv>()
  /** Every photo in use: { photos: { [slot]: { file, width, height, … } } }. */
  .get("/photos", async (c) => {
    const { results } = await c.env.DB.prepare("SELECT * FROM landing_photos ORDER BY slot").all<LandingPhotoRow>();
    c.header("Cache-Control", "public, max-age=60");
    return c.json({ photos: Object.fromEntries(results.map((row) => [row.slot, serialize(row)])) });
  })

  /** The WebP itself; names never change content, so it is cached for a year. */
  .get("/files/:slot/:name", async (c) => {
    const slot = c.req.param("slot");
    const match = /^(.+)\.webp$/.exec(c.req.param("name"));
    if (!SLOT_RE.test(slot) || !match || !TOKEN_RE.test(match[1]!)) notFound();

    const object = await c.env.BUCKET.get(`${slotPrefix(slot)}${match[1]}.webp`, { onlyIf: c.req.raw.headers });
    if (!object) notFound();

    const headers = new Headers({
      "Content-Type": "image/webp",
      "Cache-Control": "public, max-age=31536000, immutable",
      ETag: object.httpEtag,
      "X-Content-Type-Options": "nosniff",
    });
    if (!("body" in object)) return new Response(null, { status: 304, headers });
    headers.set("Content-Length", String(object.size));
    return new Response(object.body, { headers });
  });

export const landingRoutes = new Hono<AppEnv>()
  .use("/landing/*", requireStaff)

  /** Presigned PUT for a new photo of `slot` (WebP, at most 20 MB). */
  .post("/landing/upload-url", async (c) => {
    const body = await readJson(c);
    const slot = parseSlot(body.slot);
    const size = Number(body.size);
    if (!Number.isSafeInteger(size) || size <= 0) badRequest("invalid_size");
    if (size > MAX_BYTES) throw new HTTPException(413, { message: "too_large" });

    const used = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM landing_photos WHERE slot <> ?")
      .bind(slot)
      .first<{ n: number }>();
    if ((used?.n ?? 0) >= MAX_SLOTS) badRequest("too_many_photos");

    const key = `${slotPrefix(slot)}${randomToken(9)}.webp`;
    return c.json({ key, putUrl: await presignPut(c.env, key, PUT_URL_TTL_SECONDS) });
  })

  /**
   * Registers an uploaded photo after checking it really is a WebP of a sane
   * size, then removes the slot's previous file (and any unconfirmed upload).
   */
  .post("/landing/photos", async (c) => {
    const body = await readJson(c);
    const slot = parseSlot(body.slot);
    const key = typeof body.key === "string" ? body.key : "";
    const token = key.startsWith(slotPrefix(slot)) ? key.slice(slotPrefix(slot).length).replace(/\.webp$/, "") : "";
    if (!TOKEN_RE.test(token) || key !== `${slotPrefix(slot)}${token}.webp`) badRequest("invalid_key");

    const head = await c.env.BUCKET.get(key, { range: { offset: 0, length: 32 } });
    if (!head) notFound("upload_not_found");
    const size = webpSize(new Uint8Array(await head.arrayBuffer()));
    const valid =
      size !== null &&
      head.size <= MAX_BYTES &&
      size.width >= 16 &&
      size.height >= 16 &&
      size.width <= MAX_EDGE &&
      size.height <= MAX_EDGE;
    if (!valid) {
      await c.env.BUCKET.delete(key);
      throw new HTTPException(422, { message: "invalid_file" });
    }

    const row = await c.env.DB.prepare(
      `INSERT INTO landing_photos (slot, object_key, width, height, bytes, updated_by)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(slot) DO UPDATE SET object_key = excluded.object_key, width = excluded.width,
         height = excluded.height, bytes = excluded.bytes, updated_by = excluded.updated_by,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       RETURNING *`,
    )
      .bind(slot, key, size.width, size.height, head.size, c.get("user").id)
      .first<LandingPhotoRow>();

    const stale = (await listAll(c.env.BUCKET, slotPrefix(slot))).map((o) => o.key).filter((k) => k !== key);
    if (stale.length) await c.env.BUCKET.delete(stale);

    return c.json({ photo: serialize(row!) });
  })

  /** Removes the slot's photo; the landing falls back to its placeholder. */
  .delete("/landing/photos/:slot", async (c) => {
    const slot = parseSlot(c.req.param("slot"));
    await c.env.DB.prepare("DELETE FROM landing_photos WHERE slot = ?").bind(slot).run();
    await deletePrefix(c.env.BUCKET, slotPrefix(slot));
    return c.json({ ok: true });
  });
