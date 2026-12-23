-- Fotos de la landing pública subidas desde el dashboard (una por espacio).
-- El archivo vive en R2 en site/landing/{slot}/{token}.webp: cada foto nueva
-- tiene otro nombre, así las cachés (Vercel, navegador) nunca sirven la vieja.
CREATE TABLE landing_photos (
  slot       TEXT PRIMARY KEY,
  object_key TEXT NOT NULL,
  width      INTEGER NOT NULL,
  height     INTEGER NOT NULL,
  bytes      INTEGER NOT NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
