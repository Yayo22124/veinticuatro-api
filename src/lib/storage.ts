/**
 * Bucket layouts:
 *  legacy (galerías ya entregadas, p. ej. xv-aime):
 *    {slug}/thumbnails/*  {slug}/originals/*  {slug}/videos/*  {slug}/*.zip
 *  v2 (eventos creados desde /admin):
 *    events/{id}/webp/*   events/{id}/originals/*  (fotos, videos y zip)
 */
export type Layout = "legacy" | "v2";
export type EntryKind = "preview" | "original" | "video" | "zip";
export type AssetKind = "photo" | "video" | "zip" | "file";

export const IMAGE_EXTENSIONS = new Set([".webp", ".jpg", ".jpeg", ".png", ".avif", ".heic", ".heif", ".tif", ".tiff"]);
export const PREVIEW_EXTENSIONS = new Set([".webp", ".jpg", ".jpeg", ".png", ".avif"]);
export const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".m4v", ".webm"]);

export function extname(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot > 0 ? fileName.slice(dot).toLowerCase() : "";
}

export function baseName(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

export function fileNameOf(key: string): string {
  return key.slice(key.lastIndexOf("/") + 1);
}

export function folders(layout: Layout) {
  return layout === "legacy"
    ? { originals: "originals/", previews: "thumbnails/", videos: "videos/", zips: "" }
    : { originals: "originals/", previews: "webp/", videos: "originals/", zips: "originals/" };
}

export function classify(relativePath: string, layout: Layout): EntryKind | null {
  const segments = relativePath.split("/");
  const fileName = segments.at(-1);
  if (!fileName || fileName.startsWith(".")) return null;
  const ext = extname(fileName);

  if (segments.length === 1) return ext === ".zip" ? "zip" : null;

  const folder = segments[0];
  if (layout === "legacy") {
    if (folder === "thumbnails") return PREVIEW_EXTENSIONS.has(ext) ? "preview" : null;
    if (folder === "originals") return "original";
    if (folder === "videos") return VIDEO_EXTENSIONS.has(ext) ? "video" : null;
    return null;
  }

  if (folder === "webp") return PREVIEW_EXTENSIONS.has(ext) ? "preview" : null;
  if (folder === "originals") {
    if (VIDEO_EXTENSIONS.has(ext)) return "video";
    if (ext === ".zip") return "zip";
    return "original";
  }
  return null;
}

export function assetKindFor(fileName: string): AssetKind {
  const ext = extname(fileName);
  if (VIDEO_EXTENSIONS.has(ext)) return "video";
  if (ext === ".zip") return "zip";
  if (IMAGE_EXTENSIONS.has(ext)) return "photo";
  return "file";
}

/** Keeps letters, digits, dot, dash and underscore; collapses the rest. */
export function sanitizeFileName(name: string): string {
  const cleaned = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  return cleaned.slice(0, 180) || "archivo";
}

export function isSafeKey(key: string): boolean {
  return key.length > 0 && key.length <= 1024 && !key.includes("..") && !key.startsWith("/") && !/[\\\r\n\0]/.test(key);
}
