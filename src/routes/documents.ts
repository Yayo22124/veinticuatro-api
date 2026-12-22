import { Hono } from "hono";
import type { AppEnv } from "../env";
import {
  documentFilesPrefix,
  type DocumentRow,
  listDocuments,
  newDocumentKey,
  parseDocumentFile,
  parseDocumentKind,
  parseDocumentMeta,
  serializeDocument,
} from "../lib/documents";
import { getEventById } from "../lib/events";
import { badRequest, notFound, readJson } from "../lib/http";
import { presignDownload, presignPreview, presignPut } from "../lib/r2";
import { isSafeKey } from "../lib/storage";
import { getContractOverview } from "../lib/contracts";
import { requireStaff } from "../middleware/auth";

const PUT_URL_TTL_SECONDS = 15 * 60;

/** Checks that `key` is a freshly uploaded object of this event's docs folder. */
async function verifyUploadedKey(c: { env: AppEnv["Bindings"] }, eventId: string, key: unknown) {
  if (typeof key !== "string" || !isSafeKey(key) || !key.startsWith(documentFilesPrefix(eventId))) badRequest("invalid_document_key");
  const taken = await c.env.DB.prepare("SELECT id FROM event_documents WHERE r2_key = ?").bind(key).first();
  if (taken) badRequest("document_already_registered");
  const object = await c.env.BUCKET.head(key);
  if (!object) badRequest("document_not_uploaded");
  return { key, object };
}

function getDocument(db: D1Database, id: string) {
  return db.prepare("SELECT * FROM event_documents WHERE id = ?").bind(id).first<DocumentRow>();
}

/** Mounted at /api/admin (staff only). */
export const documentRoutes = new Hono<AppEnv>()
  .use("/events/:id/documents/*", requireStaff)
  .use("/events/:id/documents", requireStaff)
  .use("/documents/*", requireStaff)

  /** Documents + contract overview of one event. Empty state for events without any. */
  .get("/events/:id/documents", async (c) => {
    const event = (await getEventById(c.env.DB, c.req.param("id"))) ?? notFound();
    const [documents, contract] = await Promise.all([listDocuments(c.env.DB, event.id), getContractOverview(c.env, event.id)]);
    return c.json({ documents: documents.map(serializeDocument), contract });
  })

  /** Presigned PUT for a new (or replacement) document file. */
  .post("/events/:id/documents/upload-url", async (c) => {
    const event = (await getEventById(c.env.DB, c.req.param("id"))) ?? notFound();
    const file = parseDocumentFile(await readJson(c));
    const key = newDocumentKey(event.id, file.fileName);
    return c.json({ key, url: await presignPut(c.env, key, PUT_URL_TTL_SECONDS), expiresIn: PUT_URL_TTL_SECONDS });
  })

  /** Registers an uploaded document with its metadata. */
  .post("/events/:id/documents", async (c) => {
    const event = (await getEventById(c.env.DB, c.req.param("id"))) ?? notFound();
    const body = await readJson(c);
    const kind = parseDocumentKind(body.kind);
    const meta = parseDocumentMeta(body);
    const { key, object } = await verifyUploadedKey(c, event.id, body.key);
    const fileName = typeof body.fileName === "string" && body.fileName.trim() ? body.fileName.trim().slice(0, 200) : key.slice(key.lastIndexOf("/") + 1);

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await c.env.DB.prepare(
      `INSERT INTO event_documents (id, event_id, kind, payment_type, amount_cents, paid_at, note, file_name,
         r2_key, content_type, size_bytes, uploaded_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        id,
        event.id,
        kind,
        kind === "payment_receipt" ? (meta.paymentType ?? "other") : null,
        kind === "payment_receipt" ? (meta.amountCents ?? null) : null,
        meta.paidAt ?? null,
        meta.note ?? null,
        fileName,
        key,
        object.httpMetadata?.contentType ?? null,
        object.size,
        c.get("user").id,
        now,
        now,
      )
      .run();
    return c.json({ document: serializeDocument((await getDocument(c.env.DB, id))!) }, 201);
  })

  /** Edits metadata and/or swaps the file (body.key = a new uploaded key). */
  .patch("/documents/:docId", async (c) => {
    const doc = (await getDocument(c.env.DB, c.req.param("docId"))) ?? notFound();
    const body = await readJson(c);
    const meta = parseDocumentMeta(body);

    const sets: string[] = [];
    const values: unknown[] = [];
    const set = (column: string, value: unknown) => {
      sets.push(`${column} = ?`);
      values.push(value);
    };
    if (doc.kind === "payment_receipt") {
      if (meta.paymentType !== undefined) set("payment_type", meta.paymentType ?? "other");
      if (meta.amountCents !== undefined) set("amount_cents", meta.amountCents);
    }
    if (meta.paidAt !== undefined) set("paid_at", meta.paidAt);
    if (meta.note !== undefined) set("note", meta.note);

    let replacedKey: string | null = null;
    if (body.key !== undefined) {
      const { key, object } = await verifyUploadedKey(c, doc.event_id, body.key);
      set("r2_key", key);
      set("size_bytes", object.size);
      set("content_type", object.httpMetadata?.contentType ?? null);
      if (typeof body.fileName === "string" && body.fileName.trim()) set("file_name", body.fileName.trim().slice(0, 200));
      replacedKey = doc.r2_key;
    }
    if (sets.length === 0) badRequest("nothing_to_update");
    set("updated_at", new Date().toISOString());

    await c.env.DB.prepare(`UPDATE event_documents SET ${sets.join(", ")} WHERE id = ?`).bind(...values, doc.id).run();
    if (replacedKey) await c.env.BUCKET.delete(replacedKey);
    return c.json({ document: serializeDocument((await getDocument(c.env.DB, doc.id))!) });
  })

  .delete("/documents/:docId", async (c) => {
    const doc = (await getDocument(c.env.DB, c.req.param("docId"))) ?? notFound();
    await c.env.DB.prepare("DELETE FROM event_documents WHERE id = ?").bind(doc.id).run();
    await c.env.BUCKET.delete(doc.r2_key);
    return c.json({ ok: true });
  })

  /** Short-lived link: inline preview by default, ?download=1 forces a download. */
  .get("/documents/:docId/url", async (c) => {
    const doc = (await getDocument(c.env.DB, c.req.param("docId"))) ?? notFound();
    const url =
      c.req.query("download") === "1"
        ? await presignDownload(c.env, doc.r2_key, doc.file_name, 300)
        : await presignPreview(c.env, doc.r2_key, 300);
    return c.json({ url });
  });
