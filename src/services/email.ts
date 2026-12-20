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
    sender: { email: env.EMAIL_FROM, name: env.EMAIL_FROM_NAME || "veinticuatro studio" },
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

/** Minimal, inline-styled layout that renders well in Gmail/Outlook/mobile. */
function layout(title: string, bodyHtml: string, cta?: { href: string; label: string }): string {
  const button = cta
    ? `<p style="margin:32px 0"><a href="${escapeHtml(cta.href)}" style="display:inline-block;background:#121212;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:999px;font-weight:500">${escapeHtml(cta.label)}</a></p>
       <p style="font-size:12px;color:#7a7a7a;word-break:break-all">Si el botón no funciona, copia este enlace: ${escapeHtml(cta.href)}</p>`
    : "";
  return `<!doctype html><html lang="es"><body style="margin:0;background:#fafafa;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#121212">
  <div style="max-width:560px;margin:0 auto;padding:40px 24px">
    <p style="font-size:11px;letter-spacing:.24em;text-transform:uppercase;color:#525252;margin:0 0 24px">veinticuatro studio</p>
    <h1 style="font-size:24px;font-weight:500;line-height:1.25;margin:0 0 16px">${escapeHtml(title)}</h1>
    <div style="font-size:15px;line-height:1.65;color:#333">${bodyHtml}</div>
    ${button}
    <hr style="border:none;border-top:1px solid #e6e6e6;margin:32px 0 16px">
    <p style="font-size:12px;color:#7a7a7a;margin:0">veinticuatro studio · Fotografía y video · Huauchinango y Necaxa, Puebla</p>
  </div></body></html>`;
}

export function invitationEmail(env: Bindings, params: { to: string; token: string; invitedBy?: string | null; expiresAt: string }): EmailMessage {
  const link = appUrl(env, `/dashboard/invite?token=${encodeURIComponent(params.token)}`);
  const who = params.invitedBy ? ` ${escapeHtml(params.invitedBy)} te` : " Te";
  return {
    to: [{ email: params.to }],
    subject: "Invitación al dashboard de veinticuatro studio",
    tags: ["invitation"],
    html: layout(
      "Te invitaron al dashboard",
      `<p>${who} invitó a colaborar en el dashboard de veinticuatro studio para gestionar eventos, subir material y revisar métricas.</p>
       <p>Crea tu contraseña desde el siguiente enlace. Vence el <strong>${escapeHtml(formatDateEs(params.expiresAt))}</strong>.</p>`,
      { href: link, label: "Aceptar invitación" },
    ),
    text: `Te invitaron al dashboard de veinticuatro studio.\n\nCrea tu contraseña aquí (vence el ${formatDateEs(params.expiresAt)}):\n${link}\n`,
  };
}

export function galleryExpiringEmail(
  env: Bindings,
  params: { to: string; clientName?: string | null; eventTitle: string; slug: string; expiresAt: string; daysLeft: 7 | 1 },
): EmailMessage {
  const link = appUrl(env, `/gallery/${encodeURIComponent(params.slug)}`);
  const greeting = params.clientName ? `Hola, ${escapeHtml(params.clientName)}:` : "Hola:";
  const when = params.daysLeft === 1 ? "mañana" : `en ${params.daysLeft} días`;
  const whatsapp = "https://wa.me/527641151920";
  return {
    to: [{ email: params.to, ...(params.clientName ? { name: params.clientName } : {}) }],
    subject: params.daysLeft === 1 ? `Tu galería "${params.eventTitle}" vence mañana` : `Tu galería "${params.eventTitle}" vence en 7 días`,
    tags: ["gallery-expiring", `stage-${params.daysLeft}d`],
    html: layout(
      `Tu galería vence ${when}`,
      `<p>${greeting}</p>
       <p>La galería privada de <strong>${escapeHtml(params.eventTitle)}</strong> estará disponible hasta el <strong>${escapeHtml(formatDateEs(params.expiresAt))}</strong>. Después de esa fecha se eliminará el material de la nube.</p>
       <p>Te recomendamos descargar tus fotos y videos antes de esa fecha. Si necesitas más tiempo, puedes extender el almacenamiento:</p>
       <ul style="padding-left:20px"><li><strong>6 meses adicionales:</strong> $150 MXN</li><li><strong>1 año adicional:</strong> $250 MXN</li></ul>
       <p>Para extenderlo escríbenos por <a href="${whatsapp}" style="color:#121212">WhatsApp</a>.</p>`,
      { href: link, label: "Ir a mi galería" },
    ),
    text: `${params.clientName ? `Hola, ${params.clientName}:` : "Hola:"}\n\nTu galería "${params.eventTitle}" vence ${when} (${formatDateEs(params.expiresAt)}). Descarga tu material antes de esa fecha.\n\nExtensiones: 6 meses adicionales $150 MXN, 1 año adicional $250 MXN. Escríbenos por WhatsApp: ${whatsapp}\n\nTu galería: ${link}\n`,
  };
}

export function sysadminExpiredEmail(
  env: Bindings,
  params: { to: string; events: { id: string; title: string; slug: string; expiresAt: string; totalBytes: number; layout: string }[] },
): EmailMessage {
  const rows = params.events
    .map(
      (e) =>
        `<li style="margin-bottom:8px"><strong>${escapeHtml(e.title)}</strong> (/${escapeHtml(e.slug)}${e.layout === "legacy" ? ", legacy" : ""})<br><span style="color:#7a7a7a">Venció el ${escapeHtml(formatDateEs(e.expiresAt))} · ${(e.totalBytes / 1024 ** 3).toFixed(2)} GB en R2</span></li>`,
    )
    .join("");
  const link = appUrl(env, "/dashboard");
  const plural = params.events.length === 1 ? "1 evento venció" : `${params.events.length} eventos vencieron`;
  return {
    to: [{ email: params.to }],
    subject: `[veinticuatro] ${plural} y requiere${params.events.length === 1 ? "" : "n"} borrado manual`,
    tags: ["sysadmin-expired"],
    html: layout(
      `${plural}`,
      `<p>Estos eventos ya pasaron su fecha de vencimiento y quedaron marcados como <strong>Vencido - borrar</strong>. No se borró nada automáticamente.</p>
       <ul style="padding-left:20px">${rows}</ul>
       <p>Revisa si el cliente pidió extensión; si no, elimínalos manualmente desde el dashboard.</p>`,
      { href: link, label: "Abrir dashboard" },
    ),
    text: `${plural} y requieren borrado manual:\n\n${params.events
      .map((e) => `- ${e.title} (/${e.slug}) · venció el ${formatDateEs(e.expiresAt)} · ${(e.totalBytes / 1024 ** 3).toFixed(2)} GB`)
      .join("\n")}\n\nDashboard: ${link}\n`,
  };
}
