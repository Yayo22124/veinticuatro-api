-- veinticuatro studio — usuarios del dashboard, invitaciones y control de
-- notificaciones de vencimiento. Solo agrega tablas/columnas: no reconstruye
-- `events` (eso dispararía ON DELETE CASCADE sobre assets y métricas).

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT,
  password_hash TEXT,
  role          TEXT NOT NULL CHECK (role IN ('sysadmin', 'admin')),
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  last_login_at TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Solo se guarda el hash del token; el token viaja únicamente en el correo.
CREATE TABLE invitations (
  id         TEXT PRIMARY KEY,
  email      TEXT NOT NULL COLLATE NOCASE,
  role       TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin')),
  token_hash TEXT NOT NULL UNIQUE,
  invited_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  expires_at TEXT NOT NULL,
  used_at    TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_invitations_email ON invitations(email);

ALTER TABLE events ADD COLUMN client_name TEXT;
ALTER TABLE events ADD COLUMN client_email TEXT;
ALTER TABLE events ADD COLUMN last_notified_stage TEXT
  CHECK (last_notified_stage IS NULL OR last_notified_stage IN ('7d', '1d', 'expired'));
ALTER TABLE events ADD COLUMN delete_alert_sent_at TEXT;

CREATE INDEX idx_events_expiry ON events(status, expires_at);
