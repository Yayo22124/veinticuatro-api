import type { Bindings } from "../env";

/**
 * Transactional email through Brevo's REST API.
 * Without BREVO_API_KEY (local dev) the payload is logged instead of sent.
 */

const BREVO_ENDPOINT = "https://api.brevo.com/v3/smtp/email";

export interface EmailMessage {
  to: { email: string; name?: string }[];
  subject: string;
  html: string;
  text: string;
  tags?: string[];
}

export type EmailResult = { ok: true; mode: "brevo" | "console"; messageId?: string } | { ok: false; error: string };

export async function sendEmail(env: Bindings, message: EmailMessage): Promise<EmailResult> {
  const payload = {
    sender: { email: env.EMAIL_FROM, name: env.EMAIL_FROM_NAME || "Veinticuatro Studio" },
    to: message.to,
    subject: message.subject,
    htmlContent: message.html,
    textContent: message.text,
    ...(message.tags ? { tags: message.tags } : {}),
  };

  if (!env.BREVO_API_KEY) {
    console.log("[email:console] BREVO_API_KEY not set, email not sent:", JSON.stringify({ ...payload, htmlContent: "(html omitted)" }, null, 2));
    return { ok: true, mode: "console" };
  }
  if (!env.EMAIL_FROM) {
    return { ok: false, error: "EMAIL_FROM is not configured" };
  }

  try {
    const res = await fetch(BREVO_ENDPOINT, {
      method: "POST",
      headers: { "api-key": env.BREVO_API_KEY, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload),
    });
    const body = (await res.json().catch(() => ({}))) as { messageId?: string; message?: string };
    if (!res.ok) {
      console.error("[email] Brevo error", res.status, body.message);
      return { ok: false, error: `brevo_${res.status}` };
    }
    return { ok: true, mode: "brevo", messageId: body.messageId };
  } catch (err) {
    console.error("[email] Brevo request failed", err);
    return { ok: false, error: "brevo_unreachable" };
  }
}

// ------------------------------------------------------------------ templates

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

const dateFormatter = new Intl.DateTimeFormat("es-MX", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "America/Mexico_City",
});

export const formatDateEs = (iso: string) => dateFormatter.format(new Date(iso));

function appUrl(env: Bindings, path: string): string {
  return `${(env.APP_URL || "https://veinticuatro-landing.vercel.app").replace(/\/+$/, "")}${path}`;
}

// Brand palette (matches the landing and the logo's warm paper background).
const INK = "#121212";
const MUTED = "#6b6b6b";
const PAPER = "#f2f1ee";
const CARD = "#ffffff";
const RULE = "#e7e5e0";
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const WHATSAPP_URL = "https://wa.me/527641151920";
/**
 * Public site used for the logo and the footer link. Always the deployed
 * landing (not APP_URL): email clients download images from the internet,
 * so a localhost logo would show only its alt text in local tests.
 */
const PUBLIC_SITE_URL = "https://veinticuatro-landing.vercel.app";

interface LayoutOptions {
  /** Inbox preview text (hidden in the body). */
  preheader: string;
  /** Small uppercase label above the title. */
  eyebrow: string;
  title: string;
  bodyHtml: string;
  cta?: { href: string; label: string };
  /** Small print under the button (why the person got this email). */
  footnote?: string;
}

/**
 * Branded, table-based layout with inline styles: renders in Gmail, Outlook
 * (desktop and web), Apple Mail and mobile clients. The logo is an opaque PNG
 * served by the landing so it stays legible in dark-mode clients.
 */
function layout(o: LayoutOptions): string {
  const logo = `${PUBLIC_SITE_URL}/brand/email-logo.png`;
  const site = `${PUBLIC_SITE_URL}/`;
  const button = o.cta
    ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" align="center" style="margin:32px auto 8px">
          <tr><td align="center" bgcolor="${INK}" style="border-radius:999px">
            <a href="${escapeHtml(o.cta.href)}" target="_blank" style="display:inline-block;padding:14px 32px;font-family:${FONT};font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:999px">${escapeHtml(o.cta.label)}</a>
          </td></tr>
        </table>
        <p style="margin:16px 0 0;font-family:${FONT};font-size:12px;line-height:1.5;color:${MUTED};text-align:center">Si el botón no funciona, copia este enlace en tu navegador:<br><a href="${escapeHtml(o.cta.href)}" style="color:${MUTED};word-break:break-all">${escapeHtml(o.cta.href)}</a></p>`
    : "";
  const footnote = o.footnote
    ? `<p style="margin:24px 0 0;font-family:${FONT};font-size:12px;line-height:1.5;color:${MUTED};text-align:center">${o.footnote}</p>`
    : "";

  return `<!doctype html>
<html lang="es" xmlns="http://www.w3.org/1999/xhtml">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <title>${escapeHtml(o.title)}</title>
</head>
<body style="margin:0;padding:0;background:${PAPER};-webkit-text-size-adjust:100%">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(o.preheader)}&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="${PAPER}" style="background:${PAPER}">
    <tr><td align="center" style="padding:32px 16px">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px">
        <tr><td bgcolor="${CARD}" style="background:${CARD};border-radius:20px;border:1px solid ${RULE};padding:40px 32px">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr><td align="center" style="padding-bottom:28px;border-bottom:1px solid ${RULE}">
              <a href="${escapeHtml(site)}" target="_blank"><img src="${escapeHtml(logo)}" width="120" height="112" alt="24 studio" style="display:block;border:0;outline:none;width:120px;height:112px;font-family:${FONT};font-size:20px;font-weight:600;color:${INK}"></a>
            </td></tr>
            <tr><td style="padding-top:28px">
              <p style="margin:0 0 10px;font-family:${FONT};font-size:11px;letter-spacing:.24em;text-transform:uppercase;color:${MUTED};text-align:center">${escapeHtml(o.eyebrow)}</p>
              <h1 style="margin:0 0 20px;font-family:${FONT};font-size:26px;line-height:1.25;font-weight:500;color:${INK};text-align:center">${escapeHtml(o.title)}</h1>
              <div style="font-family:${FONT};font-size:15px;line-height:1.7;color:#333333">${o.bodyHtml}</div>
              ${button}
              ${footnote}
            </td></tr>
          </table>
        </td></tr>
        <tr><td align="center" style="padding:24px 16px 0">
          <p style="margin:0 0 6px;font-family:${FONT};font-size:11px;letter-spacing:.24em;text-transform:uppercase;color:${INK}">24 studio</p>
          <p style="margin:0;font-family:${FONT};font-size:12px;line-height:1.6;color:${MUTED}">Fotografía y video · Huauchinango, Necaxa y Xicotepec, Puebla<br>
            <a href="${WHATSAPP_URL}" target="_blank" style="color:${MUTED};text-decoration:underline">WhatsApp</a> &nbsp;·&nbsp; <a href="${escapeHtml(site)}" target="_blank" style="color:${MUTED};text-decoration:underline">Sitio web</a></p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

/** Bordered info box used to highlight dates and prices inside the body. */
function infoBox(innerHtml: string): string {
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:20px 0"><tr><td bgcolor="${PAPER}" style="background:${PAPER};border-radius:12px;padding:16px 20px;font-family:${FONT};font-size:14px;line-height:1.7;color:${INK}">${innerHtml}</td></tr></table>`;
}

export function invitationEmail(env: Bindings, params: { to: string; token: string; expiresAt: string }): EmailMessage {
  const link = appUrl(env, `/dashboard/invite?token=${encodeURIComponent(params.token)}`);
  return {
    to: [{ email: params.to }],
    subject: "Invitación al dashboard de 24 studio",
    tags: ["invitation"],
    html: layout({
      preheader: "Crea tu contraseña para entrar al dashboard de 24 studio.",
      eyebrow: "Invitación",
      title: "Te invitaron al dashboard",
      bodyHtml: `<p style="margin:0 0 12px">Un administrador te invitó a colaborar en el dashboard de 24 studio para gestionar eventos, subir material y revisar métricas.</p>
       ${infoBox(`La invitación vence el <strong>${escapeHtml(formatDateEs(params.expiresAt))}</strong> y solo puede usarse una vez.`)}`,
      cta: { href: link, label: "Aceptar invitación" },
      footnote: "Si no esperabas esta invitación, puedes ignorar este correo.",
    }),
    text: `Un administrador te invitó al dashboard de 24 studio.\n\nCrea tu contraseña aquí (vence el ${formatDateEs(params.expiresAt)}):\n${link}\n`,
  };
}

export function galleryExpiringEmail(
  env: Bindings,
  params: { to: string; clientName?: string | null; eventTitle: string; slug: string; expiresAt: string; daysLeft: 7 | 1 },
): EmailMessage {
  const link = appUrl(env, `/gallery/${encodeURIComponent(params.slug)}`);
  const greeting = params.clientName ? `Hola, ${escapeHtml(params.clientName)}:` : "Hola:";
  const when = params.daysLeft === 1 ? "mañana" : `en ${params.daysLeft}\u00a0días`;
  return {
    to: [{ email: params.to, ...(params.clientName ? { name: params.clientName } : {}) }],
    subject: params.daysLeft === 1 ? `Tu galería "${params.eventTitle}" vence mañana` : `Tu galería "${params.eventTitle}" vence en 7 días`,
    tags: ["gallery-expiring", `stage-${params.daysLeft}d`],
    html: layout({
      preheader: `Tu galería de ${params.eventTitle} estará disponible hasta el ${formatDateEs(params.expiresAt)}.`,
      eyebrow: "Tu galería",
      title: `Tu galería vence ${when}`,
      bodyHtml: `<p style="margin:0 0 12px">${greeting}</p>
       <p style="margin:0 0 12px">La galería privada de <strong>${escapeHtml(params.eventTitle)}</strong> estará disponible hasta el <strong>${escapeHtml(formatDateEs(params.expiresAt))}</strong>. Después de esa fecha se eliminará el material de la nube.</p>
       <p style="margin:0">Te recomendamos descargar tus fotos y videos antes de esa fecha. Si necesitas más tiempo, puedes extender el almacenamiento:</p>
       ${infoBox(`<strong>6 meses adicionales</strong> · $150 MXN<br><strong>1 año adicional</strong> · $250 MXN<br><span style="color:${MUTED}">Para extenderlo escríbenos por <a href="${WHATSAPP_URL}" style="color:${INK}">WhatsApp</a>.</span>`)}`,
      cta: { href: link, label: "Ir a mi galería" },
      footnote: "Recibes este aviso porque tienes una galería privada con 24 studio.",
    }),
    text: `${params.clientName ? `Hola, ${params.clientName}:` : "Hola:"}\n\nTu galería "${params.eventTitle}" vence ${when} (${formatDateEs(params.expiresAt)}). Descarga tu material antes de esa fecha.\n\nExtensiones: 6 meses adicionales $150 MXN, 1 año adicional $250 MXN. Escríbenos por WhatsApp: ${WHATSAPP_URL}\n\nTu galería: ${link}\n`,
  };
}

export function sysadminExpiredEmail(
  env: Bindings,
  params: { to: string; events: { id: string; title: string; slug: string; expiresAt: string; totalBytes: number; layout: string }[] },
): EmailMessage {
  const rows = params.events
    .map(
      (e) =>
        `<li style="margin:0 0 8px"><strong>${escapeHtml(e.title)}</strong> (/${escapeHtml(e.slug)}${e.layout === "legacy" ? ", legacy" : ""})<br><span style="color:${MUTED}">Venció el ${escapeHtml(formatDateEs(e.expiresAt))} · ${(e.totalBytes / 1024 ** 3).toFixed(2)} GB en R2</span></li>`,
    )
    .join("");
  const link = appUrl(env, "/dashboard");
  const plural = params.events.length === 1 ? "1 evento venció" : `${params.events.length} eventos vencieron`;
  return {
    to: [{ email: params.to }],
    subject: `[24 studio] ${plural} y requiere${params.events.length === 1 ? "" : "n"} borrado manual`,
    tags: ["sysadmin-expired"],
    html: layout({
      preheader: "Eventos vencidos esperando borrado manual en el dashboard.",
      eyebrow: "Aviso interno",
      title: plural,
      bodyHtml: `<p style="margin:0 0 12px">Estos eventos ya pasaron su fecha de vencimiento y quedaron marcados como <strong>Vencido - borrar</strong>. No se borró nada automáticamente.</p>
       ${infoBox(`<ul style="margin:0;padding-left:18px">${rows}</ul>`)}
       <p style="margin:0">Revisa si el cliente pidió extensión; si no, elimínalos manualmente desde el dashboard.</p>`,
      cta: { href: link, label: "Abrir dashboard" },
    }),
    text: `${plural} y requieren borrado manual:\n\n${params.events
      .map((e) => `- ${e.title} (/${e.slug}) · venció el ${formatDateEs(e.expiresAt)} · ${(e.totalBytes / 1024 ** 3).toFixed(2)} GB`)
      .join("\n")}\n\nDashboard: ${link}\n`,
  };
}
