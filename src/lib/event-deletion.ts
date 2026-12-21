import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppEnv } from "../env";
import { getEventById } from "./events";
import { notFound, readJson } from "./http";
import { deletePrefix } from "./r2";

/**
 * Manual, explicitly confirmed event deletion.
 *  - body.confirmSlug must equal the event slug (typed in the UI).
 *  - v2 events: deletes every object under `events/{id}/` and the D1 rows.
 *  - legacy events (galleries delivered before D1, e.g. xv-aime): only a
 *    sysadmin may purge their R2 folder, and only with purgeLegacyStorage=true;
 *    otherwise the event is just unregistered from D1.
 */
export async function deleteEventWithConfirmation(c: Context<AppEnv>, id: string) {
  const event = (await getEventById(c.env.DB, id)) ?? notFound();
  const body = await readJson(c);

  if (body.confirmSlug !== event.slug) {
    throw new HTTPException(400, { message: "confirmation_required" });
  }

  const purgeLegacy = body.purgeLegacyStorage === true;
  let prefixToDelete: string | null = null;

  if (event.layout === "v2") {
    if (event.storage_prefix !== `events/${event.id}/`) throw new HTTPException(409, { message: "unexpected_storage_prefix" });
    prefixToDelete = event.storage_prefix;
  } else if (purgeLegacy) {
    if (c.get("user").role !== "sysadmin") throw new HTTPException(403, { message: "legacy_purge_requires_sysadmin" });
    if (event.storage_prefix !== `${event.slug}/`) throw new HTTPException(409, { message: "unexpected_storage_prefix" });
    prefixToDelete = event.storage_prefix;
  }

  const removed = prefixToDelete ? await deletePrefix(c.env.BUCKET, prefixToDelete) : { count: 0, bytes: 0 };
  // Documents and contracts always live under events/<id>/docs/ (also for legacy
  // events, whose gallery folder is elsewhere); they go with the event record.
  const docs = event.layout === "v2" ? { count: 0 } : await deletePrefix(c.env.BUCKET, `events/${event.id}/docs/`);

  // Assets, views and downloads go with ON DELETE CASCADE.
  await c.env.DB.prepare("DELETE FROM events WHERE id = ?").bind(event.id).run();
  console.log("[events] deleted", { id: event.id, slug: event.slug, by: c.get("user").email, prefix: prefixToDelete, objects: removed.count, docs: docs.count });

  return c.json({
    ok: true,
    storageDeleted: prefixToDelete !== null,
    removedObjects: removed.count,
    removedBytes: removed.bytes,
  });
}
