import { Hono } from "hono";
import type { AppEnv } from "../env";
import { assetIdFromKey, downloadSignatureMessage, hmacSha256, safeEqual } from "../lib/crypto";
import type { AssetRow, EventRow } from "../lib/events";
import { presignDownload } from "../lib/r2";
import { fileNameOf, isSafeKey } from "../lib/storage";

const MAX_LINK_TTL_SECONDS = 15 * 60;

/**
 * GET /api/download/:assetId?key=&exp=&sig=
 * The link is signed by the Vercel server once the visitor passed the PIN.
 * Records the download in D1 and redirects to a short-lived R2 URL.
 * Works for legacy files not yet imported in D1 (asset_id stays NULL).
 */
export const downloadRoutes = new Hono<AppEnv>().get("/download/:assetId", async (c) => {
  const assetId = c.req.param("assetId");
  const key = c.req.query("key") ?? "";
  const exp = Number(c.req.query("exp"));
  const sig = c.req.query("sig") ?? "";
  const now = Math.floor(Date.now() / 1000);

  const valid =
    isSafeKey(key) &&
    Number.isSafeInteger(exp) &&
    exp > now &&
    exp <= now + MAX_LINK_TTL_SECONDS &&
    sig.length > 0 &&
    (await assetIdFromKey(key)) === assetId &&
    (await safeEqual(sig, await hmacSha256(c.env.INTERNAL_API_SECRET, downloadSignatureMessage(assetId, key, exp))));
  if (!valid) return c.json({ error: "invalid_or_expired_link" }, 403);

  const asset = await c.env.DB.prepare("SELECT * FROM assets WHERE id = ?").bind(assetId).first<AssetRow>();
  const event = asset
    ? await c.env.DB.prepare("SELECT * FROM events WHERE id = ?").bind(asset.event_id).first<EventRow>()
    : await c.env.DB.prepare(
        "SELECT * FROM events WHERE substr(?, 1, length(storage_prefix)) = storage_prefix LIMIT 1",
      )
        .bind(key)
        .first<EventRow>();

  if (event) {
    const statements = [
      c.env.DB.prepare("INSERT INTO downloads (event_id, asset_id) VALUES (?, ?)").bind(event.id, asset?.id ?? null),
      c.env.DB.prepare("UPDATE events SET download_count = download_count + 1 WHERE id = ?").bind(event.id),
    ];
    if (asset) {
      statements.push(
        c.env.DB.prepare("UPDATE assets SET download_count = download_count + 1 WHERE id = ?").bind(asset.id),
      );
    }
    // Recording must never block or break the download itself.
    c.executionCtx.waitUntil(c.env.DB.batch(statements).catch((err) => console.error("download log failed", err)));
  }

  const url = await presignDownload(c.env, key, asset?.file_name ?? fileNameOf(key));
  c.header("Cache-Control", "no-store");
  return c.redirect(url, 302);
});
