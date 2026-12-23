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
pnpm exec wrangler secret put STUDIO_CONTACT_EMAIL # correo del estudio impreso en los contratos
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

**Documentos y contratos** (`0004_event_documents_contracts.sql`): la migración solo agrega tablas
(`event_documents`, `event_contracts`) y columnas opcionales a `events` (`client_phone`, `event_type`,
`event_venue`); los eventos y galerías existentes no cambian. Aplícala **antes** de desplegar el Worker,
porque crear o editar eventos ya escribe esas columnas.

**Fotos de la landing** (`0005_landing_photos.sql`): solo agrega la tabla `landing_photos`. Aplícala
antes de desplegar el Worker; mientras esté vacía, la landing usa sus fotos locales o los marcadores.
La subida usa la misma política CORS del bucket que las galerías (ver abajo).

## Contratos en PDF (Browser Run)

Los PDF del contrato se generan con Cloudflare Browser Run
(binding `BROWSER` en `wrangler.jsonc`; el plan gratuito incluye 10 minutos de navegador al día,
unos segundos por PDF). Se generan al firmar el estudio, al firmar el cliente y, si faltan, al
descargar. Sin el binding, las firmas funcionan igual y la descarga responde `503 pdf_unavailable`.

- El enlace del cliente es `APP_URL/contract/<token>`; el token se deriva con HMAC de
  `INTERNAL_API_SECRET` y en D1 solo se guarda su SHA-256. Regenerarlo invalida el anterior.
- Editar un contrato firmado crea una versión nueva; la anterior conserva su PDF en el historial.
  Descartar esa edición restaura la versión firmada.
- Anticipo y saldo se calculan solo sobre el plan; fotolibros, cuadros y viáticos se cobran aparte.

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
| documentos | Comprobantes, contratos y firmas (cualquier layout) | `events/{id}/docs/files/`, `…/docs/contracts/`, `…/docs/signatures/` |
| landing | Fotos de la página pública, subidas desde `/dashboard/landing` | `site/landing/{espacio}/{token}.webp` |

La carpeta `site/landing/` es la única que la API sirve sin sesión (`GET /api/landing/files/…`).
Cada foto nueva recibe otro nombre, así que se cachea un año (`immutable`): el optimizador de
imágenes de Vercel la pide una vez por tamaño y los visitantes nunca llegan al Worker ni a R2.

La carpeta `docs/` nunca se lista en la galería ni entra en `reconcile`; se borra junto con el evento.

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
| POST | `/api/admin/events/:id/metadata/targets` | staff (solo v2): página de 25 fotos JPG/PNG con GET y PUT firmados al mismo original, para limpiar metadatos en el navegador |
| POST | `/api/admin/events/:id/metadata/confirm` | staff (solo v2): relee en R2 el tamaño de los originales reescritos (`ids`) y corrige el consumo |
| GET | `/api/admin/events/:id/documents` | staff: documentos + resumen del contrato |
| POST | `/api/admin/events/:id/documents/upload-url` | staff: presigned PUT (`fileName`, `size`; PDF o imagen, máx. 25 MB) |
| POST | `/api/admin/events/:id/documents` | staff: registra el archivo subido (`kind`, `paymentType`, `amountCents`, `paidAt`, `note`) |
| PATCH/DELETE | `/api/admin/documents/:docId` | staff: edita metadatos o reemplaza el archivo / borra |
| GET | `/api/admin/documents/:docId/url[?download=1]` | staff: enlace firmado de 5 min |
| GET/PATCH/DELETE | `/api/admin/events/:id/contract` | staff: estado + valores por defecto / crea o edita términos / descarta el borrador |
| POST | `/api/admin/events/:id/contract/preview` | staff: HTML del contrato con términos sin guardar |
| POST | `/api/admin/events/:id/contract/sign` | staff: firma del estudio → `awaiting_client` + enlace |
| POST | `/api/admin/events/:id/contract/link` | staff: regenera el enlace del cliente |
| GET/POST | `/api/admin/events/:id/contract/pdf[?contractId=]` | staff: URL del PDF / forzar regeneración |
| POST | `/api/admin/landing/upload-url` | staff: presigned PUT de una foto WebP de la landing (`slot`, `size`; máx. 20 MB) |
| POST | `/api/admin/landing/photos` | staff: registra la foto subida (`slot`, `key`), valida que sea WebP y borra la anterior |
| DELETE | `/api/admin/landing/photos/:slot` | staff: quita la foto del espacio |
| GET | `/api/landing/photos` | público: fotos de la landing en uso (tamaños y archivo) |
| GET | `/api/landing/files/:slot/:name` | público: el WebP, con caché de un año |
| GET | `/api/events/:slug` | público: metadatos (sin archivos) |
| POST | `/api/track/view` | público: visita única por día, sin bots |
| GET | `/api/download/:assetId?key&exp&sig` | enlace firmado por Vercel → 302 a R2 |
| GET | `/api/internal/events/:slug` | servidor Vercel (`X-Internal-Secret`) |
| POST | `/api/internal/events/:slug/verify-pin` | servidor Vercel (`X-Internal-Secret`) |
| GET | `/api/internal/contracts/:token` | servidor Vercel: contrato para el cliente |
| POST | `/api/internal/contracts/:token/preview` | servidor Vercel: contrato con los datos del cliente |
| POST | `/api/internal/contracts/:token/sign` | servidor Vercel: firma del cliente (guarda sus datos en el evento) |
| GET | `/api/internal/contracts/:token/pdf` | servidor Vercel: URL del PDF |
