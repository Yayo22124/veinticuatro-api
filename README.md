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
pnpm exec wrangler secret put BREVO_API_KEY        # API key de Brevo (sin ella los correos solo se loguean)
pnpm exec wrangler secret put EMAIL_FROM           # remitente verificado en Brevo
pnpm exec wrangler secret put SYSADMIN_EMAIL       # correo del sysadmin (login inicial y alertas)
```

Variables no secretas (en `wrangler.jsonc` → `vars`): `APP_URL` (base de los enlaces en correos)
y `EMAIL_FROM_NAME`.

### Orden de despliegue

1. Cargar los secrets de arriba.
2. `pnpm db:migrate:remote` (aplica `0002_users_invites_notifications.sql`: usuarios, invitaciones y
   columnas de cliente/avisos en `events`; no toca datos existentes).
3. `pnpm deploy` (Worker primero: `POST /api/admin/login` sigue funcionando de forma transitoria
   para el dashboard anterior).
4. Desplegar la landing.
5. Primer acceso: entrar en `/dashboard/login` con `SYSADMIN_EMAIL` + `ADMIN_PASSWORD`.
   Si aún no existe un sysadmin, se crea en ese momento con la contraseña hasheada (PBKDF2).
   Después, invitar admins desde **Usuarios**.

## Cron diario de vencimientos

`triggers.crons = ["0 15 * * *"]` (09:00 en Ciudad de México). Cada ejecución:

- Avisa al cliente (`client_email`) cuando faltan ≤ 7 días y ≤ 1 día; cada aviso se envía una vez
  (`last_notified_stage`). Si falla el envío, se reintenta al día siguiente.
- Marca como `expired` los eventos vencidos y envía al sysadmin un resumen para borrarlos
  manualmente (`delete_alert_sent_at`). **El cron nunca borra archivos.**
- Extender un evento reinicia los avisos y reactiva un evento vencido.

Prueba local: `pnpm exec wrangler dev --test-scheduled` y
`curl "http://localhost:8787/__scheduled?cron=0+15+*+*+*"`, o
`POST /api/admin/cron/expiry-check` como sysadmin.

## Borrado manual de eventos

`DELETE /api/events/:id` con `{ "confirmSlug": "<slug>" }` (obligatorio).
- `v2`: borra `events/{id}/` en R2 y el registro en D1.
- `legacy`: por defecto solo quita el registro de D1. Purgar sus archivos requiere rol sysadmin y
  `"purgeLegacyStorage": true`.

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
| `v2` | Eventos creados desde `/dashboard` | `events/{id}/originals/`, `events/{id}/webp/` |

Borrar un evento `legacy` solo lo quita de D1, salvo purga explícita del sysadmin (ver abajo).
Para registrar una galería existente: crear el evento con `legacy: true` y luego
`POST /api/admin/events/:id/reconcile?apply=1` (importa los archivos y calcula `total_bytes`).

## Endpoints

| Método | Ruta | Acceso |
|---|---|---|
| POST | `/api/auth/login` | público (email + contraseña) → JWT 8 h |
| GET | `/api/auth/me` | sesión |
| GET | `/api/auth/invite?token=` | público: valida invitación |
| POST | `/api/auth/accept-invite` | público: crea el admin (token de un solo uso) |
| GET | `/api/users` | sysadmin: usuarios + invitaciones pendientes |
| POST | `/api/users/invite` | sysadmin: invita por correo (72 h) |
| DELETE | `/api/users/invitations/:id` | sysadmin |
| POST | `/api/admin/login` | transitorio (contraseña) → sesión del sysadmin |
| DELETE | `/api/events/:id` | staff: borrado manual con confirmación |
| POST | `/api/admin/cron/expiry-check` | sysadmin: ejecuta el cron a mano |
| GET/POST | `/api/admin/events` | admin |
| GET/PATCH/DELETE | `/api/admin/events/:id` | admin; GET incluye `previewUrl` firmada por foto; PATCH acepta `slug` (solo v2) y `coverLandscapeAssetId` / `coverPortraitAssetId` |
| POST | `/api/admin/events/:id/reconcile[?apply=1]` | admin |
| POST | `/api/upload-url` | admin: presigned PUT (original + WebP) |
| POST | `/api/assets/confirm` | admin: registra en D1 con tamaños reales de R2 |
| DELETE | `/api/admin/assets/:id` | staff: borra de R2 y resta bytes (legacy: solo sysadmin) |
| POST | `/api/admin/events/:id/assets/delete` | staff: borrado múltiple `{ assetIds }` (legacy: solo sysadmin) |
| GET | `/api/events/:slug` | público: metadatos (sin archivos) |
| POST | `/api/track/view` | público: visita única por día, sin bots |
| GET | `/api/download/:assetId?key&exp&sig` | enlace firmado por Vercel → 302 a R2 |
| GET | `/api/internal/events/:slug` | servidor Vercel (`X-Internal-Secret`) |
| POST | `/api/internal/events/:slug/verify-pin` | servidor Vercel (`X-Internal-Secret`) |
