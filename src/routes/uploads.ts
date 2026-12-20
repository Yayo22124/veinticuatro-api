import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppEnv } from "../env";
import { assetIdFromKey } from "../lib/crypto";
import { type AssetRow, getEventById, serializeAsset } from "../lib/events";
import { badRequest, notFound, readJson } from "../lib/http";
import { presignPut } from "../lib/r2";
import {
  assetKindFor,
  baseName,
  classify,
  extname,
  fileNameOf,
  folders,
  isSafeKey,
  sanitizeFileName,
} from "../lib/storage";
import { requireAdmin } from "../middleware/auth";

const MAX_FILES_PER_REQUEST = 50;
const MAX_FILE_BYTES = 5 * 1024 ** 3; // single-PUT limit in R2
const PUT_URL_TTL_SECONDS = 60 * 60;

interface UploadFileRequest {
  name: string;
  size: number;
  contentType: string;
  previewSize: number | null;
}

function parseFiles(value: unknown): UploadFileRequest[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_FILES_PER_REQUEST) badRequest("invalid_files");
  return value.map((raw) => {
    const f = (raw ?? {}) as Record<string, unknown>;
    const size = Number(f.size);
    const previewSize = f.previewSize === undefined || f.previewSize === null ? null : Number(f.previewSize);
    if (typeof f.name !== "string" || !f.name || !Number.isSafeInteger(size) || size <= 0 || size > MAX_FILE_BYTES) {
      badRequest("invalid_file");
    }
    if (previewSize !== null && (!Number.isSafeInteger(previewSize) || previewSize <= 0)) badRequest("invalid_preview");
    return {
      name: f.name,
      size,
      contentType: typeof f.contentType === "string" && f.contentType ? f.contentType : "application/octet-stream",
      previewSize,
    };
  });
}

export const uploadRoutes = new Hono<AppEnv>()
  /** Presigned PUT URLs for originals (+ optional WebP preview) of one event. */
  .post("/upload-url", requireAdmin, async (c) => {
    const body = await readJson(c);
    const event = (await getEventById(c.env.DB, String(body.eventId ?? ""))) ?? notFound("event_not_found");
    const files = parseFiles(body.files);

    const incoming = files.reduce((sum, f) => sum + f.size + (f.previewSize ?? 0), 0);
    if (event.total_bytes + incoming > event.quota_bytes) {
      throw new HTTPException(413, { message: "quota_exceeded" });
    }

    const dirs = folders(event.layout);
    const reserved = new Set<string>();
    const uploads = [];

    for (const file of files) {
      const kind = assetKindFor(file.name);
      const ext = extname(file.name);
      const stem = sanitizeFileName(baseName(file.name));
      const folder = kind === "video" ? dirs.videos : kind === "zip" ? dirs.zips : dirs.originals;
      const wantsPreview = kind === "photo" && file.previewSize !== null;

      // Never overwrite: originals and previews are matched by base name, so
      // the suffix must keep both keys free (and also avoid clashes in batch).
      let suffix = 0;
      let originalKey = "";
      let previewKey: string | null = null;
      for (;;) {
        const candidate = suffix === 0 ? stem : `${stem}-${suffix + 1}`;
        originalKey = `${event.storage_prefix}${folder}${candidate}${ext}`;
        previewKey = wantsPreview ? `${event.storage_prefix}${dirs.previews}${candidate}.webp` : null;
        const keys = [originalKey, previewKey].filter((k): k is string => k !== null);
        const taken =
          keys.some((k) => reserved.has(k)) ||
          (await Promise.all(keys.map((k) => c.env.BUCKET.head(k)))).some((obj) => obj !== null);
        if (!taken) break;
        suffix++;
        if (suffix > 500) badRequest("too_many_name_collisions");
      }
      reserved.add(originalKey);
      if (previewKey) reserved.add(previewKey);

      uploads.push({
        name: file.name,
        kind,
        originalKey,
        originalUrl: await presignPut(c.env, originalKey, PUT_URL_TTL_SECONDS),
        previewKey,
        previewUrl: previewKey ? await presignPut(c.env, previewKey, PUT_URL_TTL_SECONDS) : null,
      });
    }

    return c.json({ uploads, expiresIn: PUT_URL_TTL_SECONDS });
  })

  /** Registers uploaded files in D1 using the real sizes stored in R2. */
  .post("/assets/confirm", requireAdmin, async (c) => {
    const body = await readJson(c);
    const event = (await getEventById(c.env.DB, String(body.eventId ?? ""))) ?? notFound("event_not_found");
    if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > MAX_FILES_PER_REQUEST) {
      badRequest("invalid_items");
    }

    const confirmed: ReturnType<typeof serializeAsset>[] = [];
    const failed: { originalKey: string; error: string }[] = [];
    let addedBytes = 0;
    const statements: D1PreparedStatement[] = [];

    const maxOrder = await c.env.DB.prepare("SELECT COALESCE(MAX(sort_order), 0) AS m FROM assets WHERE event_id = ?")
      .bind(event.id)
      .first<{ m: number }>();
    let order = maxOrder?.m ?? 0;

    for (const raw of body.items as unknown[]) {
      const item = (raw ?? {}) as Record<string, unknown>;
      const originalKey = typeof item.originalKey === "string" ? item.originalKey : "";
      const previewKey = typeof item.previewKey === "string" && item.previewKey ? item.previewKey : null;
      const fail = (error: string) => failed.push({ originalKey, error });

      const inEvent = (key: string) => isSafeKey(key) && key.startsWith(event.storage_prefix);
      const rel = (key: string) => key.slice(event.storage_prefix.length);
      const originalKind = inEvent(originalKey) ? classify(rel(originalKey), event.layout) : null;
      if (!originalKind || originalKind === "preview") { fail("invalid_key"); continue; }
      if (previewKey && (!inEvent(previewKey) || classify(rel(previewKey), event.layout) !== "preview")) {
        fail("invalid_preview_key");
        continue;
      }

      const id = await assetIdFromKey(originalKey);
      const existing = await c.env.DB.prepare("SELECT id FROM assets WHERE id = ?").bind(id).first();
      if (existing) { fail("already_confirmed"); continue; }

      const [original, preview] = await Promise.all([
        c.env.BUCKET.head(originalKey),
        previewKey ? c.env.BUCKET.head(previewKey) : Promise.resolve(null),
      ]);
      if (!original) { fail("original_not_uploaded"); continue; }
      if (previewKey && !preview) { fail("preview_not_uploaded"); continue; }

      const width = Number.isSafeInteger(item.width) ? (item.width as number) : null;
      const height = Number.isSafeInteger(item.height) ? (item.height as number) : null;
      const fileName = fileNameOf(originalKey);
      const row: AssetRow = {
        id,
        event_id: event.id,
        kind: assetKindFor(fileName),
        file_name: fileName,
        original_key: originalKey,
        original_bytes: original.size,
        preview_key: previewKey,
        preview_bytes: preview?.size ?? 0,
        content_type: original.httpMetadata?.contentType ?? null,
        width,
        height,
        sort_order: ++order,
        download_count: 0,
        created_at: new Date().toISOString(),
      };

      statements.push(
        c.env.DB.prepare(
          `INSERT INTO assets (id, event_id, kind, file_name, original_key, original_bytes, preview_key,
             preview_bytes, content_type, width, height, sort_order, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          row.id, row.event_id, row.kind, row.file_name, row.original_key, row.original_bytes, row.preview_key,
          row.preview_bytes, row.content_type, row.width, row.height, row.sort_order, row.created_at,
        ),
      );
      addedBytes += row.original_bytes + row.preview_bytes;
      confirmed.push(serializeAsset(row));
    }

    if (statements.length > 0) {
      statements.push(
        c.env.DB.prepare("UPDATE events SET total_bytes = total_bytes + ?, updated_at = ? WHERE id = ?").bind(
          addedBytes,
          new Date().toISOString(),
          event.id,
        ),
      );
      await c.env.DB.batch(statements);
    }

    return c.json({ confirmed, failed, addedBytes });
  })

  /** Deletes one asset (original + preview) from R2 and subtracts its bytes. */
  .delete("/admin/assets/:id", requireAdmin, async (c) => {
    const asset =
      (await c.env.DB.prepare("SELECT * FROM assets WHERE id = ?").bind(c.req.param("id")).first<AssetRow>()) ??
      notFound();

    const keys = [asset.original_key, asset.preview_key].filter((k): k is string => k !== null);
    await c.env.BUCKET.delete(keys);

    const bytes = asset.original_bytes + asset.preview_bytes;
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM assets WHERE id = ?").bind(asset.id),
      c.env.DB.prepare(
        "UPDATE events SET total_bytes = MAX(0, total_bytes - ?), updated_at = ? WHERE id = ?",
      ).bind(bytes, new Date().toISOString(), asset.event_id),
    ]);
    return c.json({ ok: true, removedBytes: bytes });
  });
