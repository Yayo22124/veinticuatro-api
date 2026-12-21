-- 0004: documentos, comprobantes y contrato digital por evento.
--
-- Retrocompatible y no destructiva:
--  * Solo crea tablas nuevas y agrega columnas NULL a `events`; no modifica
--    ni borra filas existentes (eventos ya creados y galerías legacy como
--    xv-aime quedan igual).
--  * Un evento sin filas en estas tablas = sin documentos y contrato 'none'.
--  * Los archivos viven en R2 bajo events/<eventId>/docs/ y NO cuentan contra
--    la cuota de la galería (events.total_bytes).

-- Datos del cliente/evento que también llena el contrato (todos opcionales).
ALTER TABLE events ADD COLUMN client_phone TEXT;
ALTER TABLE events ADD COLUMN event_type TEXT;
ALTER TABLE events ADD COLUMN event_venue TEXT;

-- Comprobantes de pago, contrato físico escaneado y otros archivos internos.
CREATE TABLE event_documents (
  id            TEXT PRIMARY KEY,
  event_id      TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('payment_receipt', 'physical_contract', 'other')),
  payment_type  TEXT CHECK (payment_type IS NULL OR payment_type IN ('deposit', 'balance', 'products', 'other')),
  amount_cents  INTEGER CHECK (amount_cents IS NULL OR amount_cents >= 0),
  paid_at       TEXT,
  note          TEXT,
  file_name     TEXT NOT NULL,
  r2_key        TEXT NOT NULL UNIQUE,
  content_type  TEXT,
  size_bytes    INTEGER NOT NULL DEFAULT 0,
  uploaded_by   TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_event_documents_event ON event_documents(event_id, kind, created_at);

-- Contrato digital. Una fila por versión; editar un contrato ya firmado crea
-- una versión nueva y marca la anterior con superseded_at (se conserva su PDF).
-- 'none' y 'uploaded_physical' no se guardan: se derivan en la API.
CREATE TABLE event_contracts (
  id                      TEXT PRIMARY KEY,
  event_id                TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  version                 INTEGER NOT NULL DEFAULT 1,
  status                  TEXT NOT NULL DEFAULT 'draft'
                          CHECK (status IN ('draft', 'awaiting_client', 'signed')),
  terms_json              TEXT NOT NULL,
  client_json             TEXT,
  -- Enlace /contract/<token>: token = HMAC(secreto, id:nonce); solo se guarda su sha256.
  token_nonce             TEXT,
  token_hash              TEXT UNIQUE,
  provider_signature_key  TEXT,
  provider_signed_at      TEXT,
  provider_signed_by      TEXT REFERENCES users(id) ON DELETE SET NULL,
  client_signature_key    TEXT,
  client_signed_at        TEXT,
  client_ip               TEXT,
  client_user_agent       TEXT,
  pdf_key                 TEXT,
  pdf_sha256              TEXT,
  superseded_at           TEXT,
  created_at              TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at              TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (event_id, version)
);
CREATE INDEX idx_event_contracts_event ON event_contracts(event_id, version DESC);
