import { badRequest } from "./http";
import { DATE_RE } from "./events";
import { extname, sanitizeFileName } from "./storage";

/**
 * Internal event documents (payment receipts, scanned paper contract, other).
 * Stored in R2 under events/<eventId>/docs/ — outside the gallery folders, so
 * the gallery never lists them and they never count against the event quota.
 */
export const DOCUMENT_KINDS = ["payment_receipt", "physical_contract", "other"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
export const PAYMENT_TYPES = ["deposit", "balance", "products", "other"] as const;
export type PaymentType = (typeof PAYMENT_TYPES)[number];

export const MAX_DOCUMENT_BYTES = 25 * 1024 ** 2;
export const DOCUMENT_EXTENSIONS = new Set([".pdf", ".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif"]);

export interface DocumentRow {
  id: string;
  event_id: string;
  kind: DocumentKind;
  payment_type: PaymentType | null;
  amount_cents: number | null;
  paid_at: string | null;
  note: string | null;
  file_name: string;
  r2_key: string;
  content_type: string | null;
  size_bytes: number;
  uploaded_by: string | null;
  created_at: string;
  updated_at: string;
}

export function docsPrefix(eventId: string): string {
  return `events/${eventId}/docs/`;
}

export function documentFilesPrefix(eventId: string): string {
  return `${docsPrefix(eventId)}files/`;
}

export function newDocumentKey(eventId: string, fileName: string): string {
  const ext = extname(fileName);
  const stem = sanitizeFileName(ext ? fileName.slice(0, -ext.length) : fileName).slice(0, 80);
  return `${documentFilesPrefix(eventId)}${crypto.randomUUID()}-${stem}${ext}`;
}

export function serializeDocument(row: DocumentRow) {
  return {
    id: row.id,
    kind: row.kind,
    paymentType: row.payment_type,
    amountCents: row.amount_cents,
    paidAt: row.paid_at,
    note: row.note,
    fileName: row.file_name,
    contentType: row.content_type,
    sizeBytes: row.size_bytes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listDocuments(db: D1Database, eventId: string) {
  return db
    .prepare("SELECT * FROM event_documents WHERE event_id = ? ORDER BY kind, COALESCE(paid_at, created_at), created_at")
    .bind(eventId)
    .all<DocumentRow>()
    .then((r) => r.results);
}

export function parseDocumentKind(value: unknown): DocumentKind {
  if (!DOCUMENT_KINDS.includes(value as DocumentKind)) badRequest("invalid_document_kind");
  return value as DocumentKind;
}

/** Metadata fields: `undefined` = untouched, `null` = cleared. */
export function parseDocumentMeta(body: Record<string, unknown>) {
  const paymentType =
    body.paymentType === undefined
      ? undefined
      : body.paymentType === null || body.paymentType === ""
        ? null
        : PAYMENT_TYPES.includes(body.paymentType as PaymentType)
          ? (body.paymentType as PaymentType)
          : badRequest("invalid_payment_type");

  const amountCents =
    body.amountCents === undefined
      ? undefined
      : body.amountCents === null || body.amountCents === ""
        ? null
        : Number.isSafeInteger(body.amountCents) && (body.amountCents as number) >= 0 && (body.amountCents as number) <= 100_000_000
          ? (body.amountCents as number)
          : badRequest("invalid_amount");

  const paidAt =
    body.paidAt === undefined
      ? undefined
      : body.paidAt === null || body.paidAt === ""
        ? null
        : typeof body.paidAt === "string" && DATE_RE.test(body.paidAt) && !Number.isNaN(Date.parse(body.paidAt))
          ? body.paidAt
          : badRequest("invalid_paid_at");

  const note =
    body.note === undefined
      ? undefined
      : body.note === null || (typeof body.note === "string" && body.note.trim() === "")
        ? null
        : typeof body.note === "string" && body.note.length <= 500
          ? body.note.trim()
          : badRequest("invalid_note");

  return { paymentType, amountCents, paidAt, note };
}

export function parseDocumentFile(body: Record<string, unknown>) {
  const fileName = typeof body.fileName === "string" ? body.fileName.trim() : "";
  const size = Number(body.size);
  if (!fileName || fileName.length > 200 || !DOCUMENT_EXTENSIONS.has(extname(fileName))) badRequest("invalid_document_file");
  if (!Number.isSafeInteger(size) || size <= 0) badRequest("invalid_document_size");
  if (size > MAX_DOCUMENT_BYTES) badRequest("document_too_large");
  const contentType = typeof body.contentType === "string" && body.contentType ? body.contentType : "application/octet-stream";
  return { fileName, size, contentType };
}
