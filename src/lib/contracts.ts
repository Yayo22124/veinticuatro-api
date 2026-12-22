import { HTTPException } from "hono/http-exception";
import { renderPdf, sha256Bytes } from "../contract/pdf";
import { type ContractView, renderContractHtml } from "../contract/template";
import { type ContractClient, type ContractTerms, computeAmounts, parseTerms } from "../contract/terms";
import type { Bindings } from "../env";
import { base64UrlEncode, hmacSha256, sha256Hex } from "./crypto";
import { docsPrefix } from "./documents";
import { badRequest } from "./http";

export type StoredContractStatus = "draft" | "awaiting_client" | "signed";
/** What the dashboard shows; 'none' and 'uploaded_physical' are derived. */
export type ContractStatus = "none" | StoredContractStatus | "uploaded_physical";

export interface ContractRow {
  id: string;
  event_id: string;
  version: number;
  status: StoredContractStatus;
  terms_json: string;
  client_json: string | null;
  token_nonce: string | null;
  token_hash: string | null;
  provider_signature_key: string | null;
  provider_signed_at: string | null;
  provider_signed_by: string | null;
  client_signature_key: string | null;
  client_signed_at: string | null;
  client_ip: string | null;
  client_user_agent: string | null;
  pdf_key: string | null;
  pdf_sha256: string | null;
  superseded_at: string | null;
  created_at: string;
  updated_at: string;
}

export const MAX_SIGNATURE_BYTES = 300 * 1024;

export function termsOf(row: ContractRow): ContractTerms {
  // Re-parse so rows written by older code still get every field (defaults fill gaps).
  const legacyChoice = row.client_json ? (JSON.parse(row.client_json) as { packageId?: unknown }).packageId : undefined;
  return parseTerms(JSON.parse(row.terms_json), legacyChoice);
}

export function clientOf(row: ContractRow): ContractClient | null {
  return row.client_json ? (JSON.parse(row.client_json) as ContractClient) : null;
}

export function getCurrentContract(db: D1Database, eventId: string) {
  return db
    .prepare("SELECT * FROM event_contracts WHERE event_id = ? AND superseded_at IS NULL ORDER BY version DESC LIMIT 1")
    .bind(eventId)
    .first<ContractRow>();
}

export function getContract(db: D1Database, eventId: string, id: string) {
  return db.prepare("SELECT * FROM event_contracts WHERE id = ? AND event_id = ?").bind(id, eventId).first<ContractRow>();
}

// ------------------------------------------------------------------ tokens

/**
 * The client link token is derived (HMAC of id + nonce) so the dashboard can
 * show the link again at any time; only its sha256 is stored for lookups.
 * Rotating the nonce invalidates the previous link.
 */
export function contractToken(env: Bindings, row: Pick<ContractRow, "id" | "token_nonce">): Promise<string> | null {
  return row.token_nonce ? hmacSha256(env.INTERNAL_API_SECRET, `contract:${row.id}:${row.token_nonce}`) : null;
}

export async function newTokenFields(env: Bindings, id: string) {
  const nonce = base64UrlEncode(crypto.getRandomValues(new Uint8Array(12)));
  const token = await hmacSha256(env.INTERNAL_API_SECRET, `contract:${id}:${nonce}`);
  return { nonce, hash: await sha256Hex(token) };
}

export async function findContractByToken(env: Bindings, token: string) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  return env.DB.prepare("SELECT * FROM event_contracts WHERE token_hash = ? AND superseded_at IS NULL")
    .bind(await sha256Hex(token))
    .first<ContractRow>();
}

export async function contractLink(env: Bindings, row: ContractRow): Promise<string | null> {
  const token = await contractToken(env, row);
  return token ? `${env.APP_URL.replace(/\/+$/, "")}/contract/${token}` : null;
}

// --------------------------------------------------------------- signatures

/** Validates a PNG data URL from the signature pad and returns its bytes. */
export function parseSignature(value: unknown): Uint8Array {
  if (typeof value !== "string" || !value.startsWith("data:image/png;base64,")) badRequest("invalid_signature");
  const base64 = value.slice("data:image/png;base64,".length);
  if (base64.length > Math.ceil((MAX_SIGNATURE_BYTES * 4) / 3) + 4) badRequest("signature_too_large");
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
  } catch {
    badRequest("invalid_signature");
  }
  const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 100 || !PNG.every((b, i) => bytes[i] === b)) badRequest("invalid_signature");
  return bytes;
}

export function signatureKey(row: Pick<ContractRow, "event_id" | "id">, who: "provider" | "client") {
  return `${docsPrefix(row.event_id)}signatures/${row.id}-${who}.png`;
}

async function signatureDataUrl(env: Bindings, key: string | null): Promise<string | null> {
  if (!key) return null;
  const object = await env.BUCKET.get(key);
  if (!object) return null;
  const bytes = new Uint8Array(await object.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/png;base64,${btoa(binary)}`;
}

// ------------------------------------------------------------- rendering

export async function buildView(
  env: Bindings,
  row: ContractRow,
  overrides: { terms?: ContractTerms; client?: ContractClient | null; withClientSignature?: boolean } = {},
): Promise<ContractView> {
  const terms = overrides.terms ?? termsOf(row);
  const client = overrides.client === undefined ? clientOf(row) : overrides.client;
  const withClient = overrides.withClientSignature ?? true;
  return {
    terms,
    client,
    amounts: computeAmounts(terms, client),
    providerEmail: env.STUDIO_CONTACT_EMAIL ?? "",
    providerSignature: await signatureDataUrl(env, row.provider_signature_key),
    clientSignature: withClient ? await signatureDataUrl(env, row.client_signature_key) : null,
    providerSignedAt: row.provider_signed_at,
    clientSignedAt: withClient ? row.client_signed_at : null,
    clientIp: withClient ? row.client_ip : null,
    version: row.version,
    contractId: row.id,
  };
}

export async function renderContract(env: Bindings, row: ContractRow, overrides?: Parameters<typeof buildView>[2]) {
  return renderContractHtml(await buildView(env, row, overrides));
}

export function pdfFileName(row: ContractRow, eventSlug: string): string {
  const suffix = row.status === "signed" ? "firmado" : "borrador";
  return `contrato-${eventSlug}-v${row.version}-${suffix}.pdf`;
}

/** Generates (and stores) the PDF of the contract in its current state. */
export async function generatePdf(env: Bindings, row: ContractRow): Promise<ContractRow> {
  const bytes = await renderPdf(env, await renderContract(env, row));
  const key = `${docsPrefix(row.event_id)}contracts/${row.id}-v${row.version}-${row.status}.pdf`;
  const hash = await sha256Bytes(bytes);
  await env.BUCKET.put(key, bytes, { httpMetadata: { contentType: "application/pdf" } });
  if (row.pdf_key && row.pdf_key !== key) await env.BUCKET.delete(row.pdf_key);
  const now = new Date().toISOString();
  await env.DB.prepare("UPDATE event_contracts SET pdf_key = ?, pdf_sha256 = ?, updated_at = ? WHERE id = ?")
    .bind(key, hash, now, row.id)
    .run();
  return { ...row, pdf_key: key, pdf_sha256: hash, updated_at: now };
}

/** PDF of a signed contract: generated once and kept; drafts are rendered on demand. */
export async function ensurePdf(env: Bindings, row: ContractRow): Promise<ContractRow> {
  if (row.pdf_key && (await env.BUCKET.head(row.pdf_key))) return row;
  try {
    return await generatePdf(env, row);
  } catch (err) {
    if (err instanceof HTTPException) throw err;
    console.error("[contracts] pdf generation failed", { id: row.id, err: String(err) });
    throw new HTTPException(502, { message: "pdf_generation_failed" });
  }
}

// --------------------------------------------------------------- overview

export function serializeContract(row: ContractRow, link: string | null) {
  const terms = termsOf(row);
  const client = clientOf(row);
  return {
    id: row.id,
    version: row.version,
    status: row.status,
    terms,
    client,
    amounts: computeAmounts(terms, client),
    providerSignedAt: row.provider_signed_at,
    clientSignedAt: row.client_signed_at,
    clientIp: row.client_ip,
    hasPdf: Boolean(row.pdf_key),
    pdfSha256: row.pdf_sha256,
    link,
    supersededAt: row.superseded_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Contract state of an event for the dashboard. Clean empty state when nothing exists. */
export async function getContractOverview(env: Bindings, eventId: string) {
  const [{ results: rows }, physical] = await Promise.all([
    env.DB.prepare("SELECT * FROM event_contracts WHERE event_id = ? ORDER BY version DESC").bind(eventId).all<ContractRow>(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM event_documents WHERE event_id = ? AND kind = 'physical_contract'")
      .bind(eventId)
      .first<{ n: number }>(),
  ]);
  const current = rows.find((r) => !r.superseded_at) ?? null;
  const hasPhysical = (physical?.n ?? 0) > 0;
  const status: ContractStatus =
    current?.status === "signed" ? "signed" : hasPhysical ? "uploaded_physical" : (current?.status ?? "none");

  return {
    status,
    hasPhysicalCopy: hasPhysical,
    current: current ? serializeContract(current, await contractLink(env, current)) : null,
    history: rows.filter((r) => r.superseded_at).map((r) => serializeContract(r, null)),
  };
}
