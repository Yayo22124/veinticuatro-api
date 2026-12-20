# veinticuatro-api

API serverless de **veinticuatro studio** (Cloudflare Workers + Hono + D1 + R2).
La consume la landing en Vercel (`veinticuatro-landing`).

## Puesta en marcha

```bash
pnpm install
pnpm db:migrate:local      # D1 local
cp .dev.vars.example .dev.vars   # valores de desarrollo (git-ignored)
pnpm dev                   # http://localhost:8787
```

## Secrets de producción

Nunca se commitean. Cárgalos una vez con Wrangler (te pedirá el valor):

```bash
pnpm exec wrangler secret put R2_ACCESS_KEY_ID
pnpm exec wrangler secret put R2_SECRET_ACCESS_KEY
pnpm exec wrangler secret put R2_ENDPOINT          # https://<account-id>.r2.cloudflarestorage.com
pnpm exec wrangler secret put ADMIN_PASSWORD
pnpm exec wrangler secret put JWT_SECRET           # openssl rand -base64 32
pnpm exec wrangler secret put INTERNAL_API_SECRET  # openssl rand -base64 32 (mismo valor en Vercel)
pnpm exec wrangler secret put VIEW_HASH_SALT       # openssl rand -base64 32
```

Después:

```bash
pnpm db:migrate:remote
pnpm deploy
```

## CORS del bucket R2 (subida directa desde el navegador)

En Cloudflare → R2 → `veinticuatro-storage` → Settings → CORS policy:

```json
[
  {
    "AllowedOrigins": ["https://veinticuatro-landing.vercel.app", "http://localhost:3000"],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedHeaders": ["content-type"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

## Layout del bucket

| layout | Uso | Estructura |
|---|---|---|
| `legacy` | Galerías ya entregadas (p. ej. `xv-aime`) | `{slug}/thumbnails/`, `{slug}/originals/`, `{slug}/videos/`, `{slug}/*.zip` |
| `v2` | Eventos creados desde `/admin` | `events/{id}/originals/`, `events/{id}/webp/` |

Borrar un evento `legacy` **solo** lo quita de D1; sus archivos en R2 nunca se tocan desde la API.
Para registrar una galería existente: crear el evento con `legacy: true` y luego
`POST /api/admin/events/:id/reconcile?apply=1` (importa los archivos y calcula `total_bytes`).

## Endpoints

| Método | Ruta | Acceso |
|---|---|---|
| POST | `/api/admin/login` | público (contraseña) → JWT 8 h |
| GET | `/api/admin/me` | admin |
| GET/POST | `/api/admin/events` | admin |
| GET/PATCH/DELETE | `/api/admin/events/:id` | admin |
| POST | `/api/admin/events/:id/reconcile[?apply=1]` | admin |
| POST | `/api/upload-url` | admin: presigned PUT (original + WebP) |
| POST | `/api/assets/confirm` | admin: registra en D1 con tamaños reales de R2 |
| DELETE | `/api/admin/assets/:id` | admin: borra de R2 y resta bytes |
| GET | `/api/events/:slug` | público: metadatos (sin archivos) |
| POST | `/api/track/view` | público: visita única por día, sin bots |
| GET | `/api/download/:assetId?key&exp&sig` | enlace firmado por Vercel → 302 a R2 |
| GET | `/api/internal/events/:slug` | servidor Vercel (`X-Internal-Secret`) |
| POST | `/api/internal/events/:slug/verify-pin` | servidor Vercel (`X-Internal-Secret`) |
