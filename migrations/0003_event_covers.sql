-- Portada de la galería elegida desde el dashboard: una foto horizontal
-- (escritorio) y una vertical (celular). Si se borra la foto, la portada
-- vuelve a NULL y la galería usa su respaldo (primera foto).
ALTER TABLE events ADD COLUMN cover_landscape_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL;
ALTER TABLE events ADD COLUMN cover_portrait_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL;
