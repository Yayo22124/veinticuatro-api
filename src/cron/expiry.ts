import type { Bindings } from "../env";
import { daysLeft, type EventRow, isExpired } from "../lib/events";
import { galleryExpiringEmail, sendEmail, sysadminExpiredEmail } from "../services/email";

export interface ExpiryReport {
  checkedAt: string;
  evaluated: number;
  notified7d: string[];
  notified1d: string[];
  skippedNoClientEmail: string[];
  markedExpired: string[];
  sysadminAlerted: string[];
  errors: { slug: string; error: string }[];
}

/**
 * Daily expiry pass (Cron Trigger):
 *  - 7 days / 1 day before expires_at → email the client (deduped with
 *    last_notified_stage; a failed send is retried the next day).
 *  - past expires_at → status 'expired' (shown as "Vencido - borrar") and a
 *    single digest email to the sysadmin (delete_alert_sent_at).
 * Nothing is ever deleted automatically.
 */
export async function runExpiryCheck(env: Bindings, now = Date.now()): Promise<ExpiryReport> {
  const nowIso = new Date(now).toISOString();
  const report: ExpiryReport = {
    checkedAt: nowIso,
    evaluated: 0,
    notified7d: [],
    notified1d: [],
    skippedNoClientEmail: [],
    markedExpired: [],
    sysadminAlerted: [],
    errors: [],
  };

  const { results: events } = await env.DB.prepare(
    `SELECT * FROM events
     WHERE status = 'active' OR (status = 'expired' AND delete_alert_sent_at IS NULL)
     ORDER BY expires_at`,
  ).all<EventRow>();
  report.evaluated = events.length;

  const pendingAlert: EventRow[] = [];

  for (const event of events) {
    if (event.status === "expired" || isExpired(event, now)) {
      if (event.status !== "expired") {
        await env.DB.prepare(
          "UPDATE events SET status = 'expired', last_notified_stage = 'expired', updated_at = ? WHERE id = ? AND status = 'active'",
        )
          .bind(nowIso, event.id)
          .run();
        report.markedExpired.push(event.slug);
      }
      if (!event.delete_alert_sent_at) pendingAlert.push(event);
      continue;
    }

    const left = daysLeft(event, now);
    const stage = left <= 1 ? "1d" : left <= 7 ? "7d" : null;
    if (!stage || event.last_notified_stage === stage || event.last_notified_stage === "1d") continue;

    if (!event.client_email) {
      report.skippedNoClientEmail.push(event.slug);
      continue;
    }

    const sent = await sendEmail(
      env,
      galleryExpiringEmail(env, {
        to: event.client_email,
        clientName: event.client_name,
        eventTitle: event.title,
        slug: event.slug,
        expiresAt: event.expires_at,
        daysLeft: stage === "1d" ? 1 : 7,
      }),
    );
    if (!sent.ok) {
      report.errors.push({ slug: event.slug, error: sent.error });
      continue;
    }

    await env.DB.prepare("UPDATE events SET last_notified_stage = ?, updated_at = ? WHERE id = ?")
      .bind(stage, nowIso, event.id)
      .run();
    (stage === "1d" ? report.notified1d : report.notified7d).push(event.slug);
  }

  if (pendingAlert.length > 0) {
    if (!env.SYSADMIN_EMAIL) {
      report.errors.push({ slug: "*", error: "SYSADMIN_EMAIL not configured" });
    } else {
      const sent = await sendEmail(
        env,
        sysadminExpiredEmail(env, {
          to: env.SYSADMIN_EMAIL,
          events: pendingAlert.map((e) => ({
            id: e.id,
            title: e.title,
            slug: e.slug,
            expiresAt: e.expires_at,
            totalBytes: e.total_bytes,
            layout: e.layout,
          })),
        }),
      );
      if (sent.ok) {
        await env.DB.batch(
          pendingAlert.map((e) =>
            env.DB.prepare("UPDATE events SET delete_alert_sent_at = ? WHERE id = ?").bind(nowIso, e.id),
          ),
        );
        report.sysadminAlerted.push(...pendingAlert.map((e) => e.slug));
      } else {
        report.errors.push({ slug: "*", error: sent.error });
      }
    }
  }

  console.log("[cron:expiry]", JSON.stringify(report));
  return report;
}
