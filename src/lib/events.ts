import type { Layout } from "./storage";

export const EVENT_STATUSES = ["draft", "active", "expired", "archived"] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];
export const EXTENSION_MONTHS = [0, 6, 12] as const;
export const BASE_RETENTION_MONTHS = 3;

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const PIN_RE = /^\d{4}$/;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface EventRow {
  id: string;
  slug: string;
  title: string;
  event_date: string | null;
  status: EventStatus;
  pin_hash: string | null;
  storage_prefix: string;
  layout: Layout;
  expires_at: string;
  extension_months: number;
  quota_bytes: number;
  total_bytes: number;
  view_count: number;
  download_count: number;
  created_at: string;
  updated_at: string;
}

export interface AssetRow {
  id: string;
  event_id: string;
  kind: "photo" | "video" | "zip" | "file";
  file_name: string;
  original_key: string;
  original_bytes: number;
  preview_key: string | null;
  preview_bytes: number;
  content_type: string | null;
  width: number | null;
  height: number | null;
  sort_order: number;
  download_count: number;
  created_at: string;
}

/** created_at + 3 months + extension, in UTC. */
export function computeExpiresAt(createdAt: string, extensionMonths: number): string {
  const date = new Date(createdAt);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + BASE_RETENTION_MONTHS + extensionMonths);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.toISOString();
}

export function isExpired(event: Pick<EventRow, "expires_at">, now = Date.now()): boolean {
  return Date.parse(event.expires_at) <= now;
}

/** Status the gallery actually behaves with (expiry wins over 'active'). */
export function effectiveStatus(event: EventRow): EventStatus {
  return event.status === "active" && isExpired(event) ? "expired" : event.status;
}

export function serializeEvent(event: EventRow, extra: Record<string, unknown> = {}) {
  return {
    id: event.id,
    slug: event.slug,
    title: event.title,
    eventDate: event.event_date,
    status: event.status,
    effectiveStatus: effectiveStatus(event),
    hasPin: Boolean(event.pin_hash),
    storagePrefix: event.storage_prefix,
    layout: event.layout,
    expiresAt: event.expires_at,
    extensionMonths: event.extension_months,
    quotaBytes: event.quota_bytes,
    totalBytes: event.total_bytes,
    viewCount: event.view_count,
    downloadCount: event.download_count,
    createdAt: event.created_at,
    updatedAt: event.updated_at,
    ...extra,
  };
}

export function serializeAsset(asset: AssetRow) {
  return {
    id: asset.id,
    kind: asset.kind,
    fileName: asset.file_name,
    originalKey: asset.original_key,
    originalBytes: asset.original_bytes,
    previewKey: asset.preview_key,
    previewBytes: asset.preview_bytes,
    contentType: asset.content_type,
    width: asset.width,
    height: asset.height,
    downloadCount: asset.download_count,
    createdAt: asset.created_at,
  };
}

export function getEventById(db: D1Database, id: string) {
  return db.prepare("SELECT * FROM events WHERE id = ?").bind(id).first<EventRow>();
}

export function getEventBySlug(db: D1Database, slug: string) {
  return db.prepare("SELECT * FROM events WHERE slug = ?").bind(slug).first<EventRow>();
}
