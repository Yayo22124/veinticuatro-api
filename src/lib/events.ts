import type { Layout } from "./storage";

export const EVENT_STATUSES = ["draft", "active", "expired", "archived"] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];
export const EXTENSION_MONTHS = [0, 6, 12] as const;
export const BASE_RETENTION_MONTHS = 6;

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
  client_name: string | null;
  client_email: string | null;
  last_notified_stage: "7d" | "1d" | "expired" | null;
  delete_alert_sent_at: string | null;
  cover_landscape_asset_id: string | null;
  cover_portrait_asset_id: string | null;
  /** 0004: optional, also filled from a signed contract. */
  client_phone: string | null;
  event_type: string | null;
  event_venue: string | null;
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

/** created_at + 6 months + extension, in UTC. */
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

export const EXPIRING_SOON_DAYS = 7;
const DAY_MS = 86_400_000;

export function daysLeft(event: Pick<EventRow, "expires_at">, now = Date.now()): number {
  return Math.ceil((Date.parse(event.expires_at) - now) / DAY_MS);
}

/**
 * Dashboard lifecycle. `expired_pending_delete` is derived (status 'expired'
 * or past expires_at) instead of stored, so the `events` CHECK constraint did
 * not need a table rebuild.
 */
export type Lifecycle = "draft" | "archived" | "active" | "expiring" | "expired_pending_delete";

export function lifecycle(event: EventRow, now = Date.now()): Lifecycle {
  if (event.status === "draft" || event.status === "archived") return event.status;
  if (event.status === "expired" || isExpired(event, now)) return "expired_pending_delete";
  return daysLeft(event, now) <= EXPIRING_SOON_DAYS ? "expiring" : "active";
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
    lifecycle: lifecycle(event),
    daysLeft: daysLeft(event),
    clientName: event.client_name,
    clientEmail: event.client_email,
    clientPhone: event.client_phone ?? null,
    eventType: event.event_type ?? null,
    eventVenue: event.event_venue ?? null,
    lastNotifiedStage: event.last_notified_stage,
    deleteAlertSentAt: event.delete_alert_sent_at,
    coverLandscapeAssetId: event.cover_landscape_asset_id,
    coverPortraitAssetId: event.cover_portrait_asset_id,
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

/** "landscape" | "portrait" | null when dimensions are unknown or square. */
export function orientationOf(asset: Pick<AssetRow, "width" | "height">): "landscape" | "portrait" | null {
  if (!asset.width || !asset.height || asset.width === asset.height) return null;
  return asset.width > asset.height ? "landscape" : "portrait";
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
