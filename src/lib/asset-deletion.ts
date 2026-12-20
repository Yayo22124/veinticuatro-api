import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppEnv } from "../env";
import type { AssetRow, EventRow } from "./events";

export const MAX_ASSETS_PER_DELETE = 500;

/**
 * Deletes assets (R2 original + preview, D1 row) of a single event and
 * subtracts their bytes. Files of legacy galleries (delivered before D1,
 * e.g. xv-aime) can only be deleted by the sysadmin. Covers pointing to a
 * deleted asset are cleared by the FK (ON DELETE SET NULL).
 */
export async function deleteEventAssets(c: Context<AppEnv>, event: EventRow, assets: AssetRow[]) {
  if (event.layout === "legacy" && c.get("user").role !== "sysadmin") {
    throw new HTTPException(403, { message: "legacy_delete_requires_sysadmin" });
  }
  if (assets.some((a) => a.event_id !== event.id || !a.original_key.startsWith(event.storage_prefix))) {
    throw new HTTPException(400, { message: "asset_not_in_event" });
  }

  const keys = assets.flatMap((a) => [a.original_key, a.preview_key]).filter((k): k is string => k !== null);
  for (let i = 0; i < keys.length; i += 1000) {
    await c.env.BUCKET.delete(keys.slice(i, i + 1000));
  }

  const bytes = assets.reduce((sum, a) => sum + a.original_bytes + a.preview_bytes, 0);
  const statements = assets.map((a) => c.env.DB.prepare("DELETE FROM assets WHERE id = ?").bind(a.id));
  statements.push(
    c.env.DB.prepare("UPDATE events SET total_bytes = MAX(0, total_bytes - ?), updated_at = ? WHERE id = ?").bind(
      bytes,
      new Date().toISOString(),
      event.id,
    ),
  );
  for (let i = 0; i < statements.length; i += 100) {
    await c.env.DB.batch(statements.slice(i, i + 100));
  }
  console.log("[assets] deleted", { event: event.slug, count: assets.length, bytes, by: c.get("user").email });
  return { deleted: assets.length, removedBytes: bytes };
}
