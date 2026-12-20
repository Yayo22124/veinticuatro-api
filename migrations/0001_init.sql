-- veinticuatro studio — esquema inicial de eventos, assets y métricas.

CREATE TABLE events (
  id               TEXT PRIMARY KEY,
  slug             TEXT NOT NULL UNIQUE,
  title            TEXT NOT NULL,
  event_date       TEXT,
  status           TEXT NOT NULL DEFAULT 'draft'
                   CHECK (status IN ('draft', 'active', 'expired', 'archived')),
  pin_hash         TEXT,
  storage_prefix   TEXT NOT NULL UNIQUE,
  layout           TEXT NOT NULL DEFAULT 'v2' CHECK (layout IN ('legacy', 'v2')),
  expires_at       TEXT NOT NULL,
  extension_months INTEGER NOT NULL DEFAULT 0 CHECK (extension_months IN (0, 6, 12)),
  quota_bytes      INTEGER NOT NULL DEFAULT 26843545600,
  total_bytes      INTEGER NOT NULL DEFAULT 0 CHECK (total_bytes >= 0),
  view_count       INTEGER NOT NULL DEFAULT 0,
  download_count   INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE assets (
  id             TEXT PRIMARY KEY,
  event_id       TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL CHECK (kind IN ('photo', 'video', 'zip', 'file')),
  file_name      TEXT NOT NULL,
  original_key   TEXT NOT NULL UNIQUE,
  original_bytes INTEGER NOT NULL DEFAULT 0,
  preview_key    TEXT UNIQUE,
  preview_bytes  INTEGER NOT NULL DEFAULT 0,
  content_type   TEXT,
  width          INTEGER,
  height         INTEGER,
  sort_order     INTEGER NOT NULL DEFAULT 0,
  download_count INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_assets_event ON assets(event_id, sort_order, file_name);

-- Una visita por visitante y día; visitor_hash = sha256(sal|ip|ua|día), sin PII.
CREATE TABLE event_views (
  event_id     TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  day          TEXT NOT NULL,
  visitor_hash TEXT NOT NULL,
  PRIMARY KEY (event_id, day, visitor_hash)
);

CREATE TABLE downloads (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id   TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  asset_id   TEXT REFERENCES assets(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_downloads_event ON downloads(event_id, created_at);
