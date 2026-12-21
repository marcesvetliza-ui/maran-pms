import type { NotificationConfig } from "./notify";
import { ChatStore } from "./chat-store";
import { createHash } from 'node:crypto';

/** A new owner channel starts with future alerts. Old cases stay in the inbox.
 * Restarting or rotating the API key does not reopen the delivery window. */
export async function prepareOwnerNotificationTarget(store: ChatStore, config?: NotificationConfig) {
  const target = config ? createHash('sha256').update(config.to.trim().toLowerCase()).digest('hex') : 'disabled';
  await store.transaction(db => db.query(
    `INSERT INTO support_notification_target(id,target_hash) VALUES(true,$1)
     ON CONFLICT(id) DO UPDATE SET target_hash=EXCLUDED.target_hash,active_from=clock_timestamp()
     WHERE support_notification_target.target_hash<>EXCLUDED.target_hash`, [target]));
  return target;
}

/** Durable bounded outbox. Does not use model tokens or the inference budget. */
export function chatNotifications(
  store: ChatStore,
  config?: NotificationConfig,
  send: typeof fetch = fetch,
  ownerTarget?: string,
) {
  let active = false;
  return async function deliver() {
    if (active) return;
    active = true;
    try {
      const event = await store.transaction(async (db) => {
        await db.query(
          "UPDATE support_alerts SET delivery=CASE WHEN attempts>=3 THEN 'failed' ELSE 'pending' END,lease_until=NULL WHERE delivery='sending' AND lease_until<now()",
        );
        const window = (await db.query('SELECT target_hash,active_from FROM support_notification_target WHERE id=true')).rows[0];
        // A previous worker or runtime may not drain the new owner's outbox.
        if (window && window.target_hash !== ownerTarget) return null;
        if (ownerTarget) await db.query(
          "UPDATE support_alerts SET delivery='retained',lease_until=NULL WHERE created_at<$1 AND delivery IN ('pending','failed','disabled')", [window.active_from]);
        const row = await db.query(
          "SELECT * FROM support_alerts WHERE delivery IN ('pending','failed','disabled') AND attempts<3 AND next_attempt_at<=now() ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1",
        );
        const value = row.rows[0];
        if (!value) return null;
        if (value.event_key.startsWith('case-review/')) {
          const ticket = (await db.query('SELECT data FROM support_cases WHERE id=$1', [value.case_id])).rows[0]?.data;
          if (ticket && ['queued','investigating'].includes(ticket.status)) {
            await db.query("UPDATE support_alerts SET next_attempt_at=now()+interval '1 minute' WHERE id=$1", [value.id]);
            return null;
          }
          if (!ticket?.humanReviewReason || ticket.status === 'closed' ||
              ticket.humanReviewReason === 'code_change' && ticket.changeCandidate?.status !== 'awaiting_review') {
            await db.query("UPDATE support_alerts SET delivery='obsolete' WHERE id=$1", [value.id]);
            return null;
          }
        }
        if (value.candidate_id) {
          const ticket = await db.query(
            "SELECT data FROM support_cases WHERE id=$1",
            [value.case_id],
          );
          const candidate = ticket.rows[0]?.data.changeCandidate;
          if (
            ticket.rows[0]?.data.status !== "proposal_ready" ||
            candidate?.id !== value.candidate_id ||
            candidate?.status !== "awaiting_review"
          ) {
            await db.query(
              "UPDATE support_alerts SET delivery='obsolete' WHERE id=$1",
              [value.id],
            );
            return null;
          }
        }
        if (!config) {
          await db.query(
            "UPDATE support_alerts SET delivery='disabled',next_attempt_at=now()+interval '1 minute' WHERE id=$1",
            [value.id],
          );
          return null;
        }
        const base = 'https://demo.maranpms.com.ar/programming-support';
        const url = value.case_id ? `${base}?case=${encodeURIComponent(value.case_id)}` : base;
        const payload = { from: config.from, to: [config.to], subject: `Xenia · ${value.title}`,
          text: `${value.kind === 'owner_review' && !config.includeSummary ? 'Hay un caso de soporte pendiente de tu revisión. Ingresá para ver el problema y la propuesta.' : value.body}\n\nAbrí el sistema con tu usuario: ${url}\n\nEste aviso no ejecuta cambios. Las decisiones se registran dentro del PMS.` };
        // Preserve the exact payload for provider idempotency, even if a follow-up
        // refreshes the inbox summary after an ambiguous or failed delivery.
        const claimed = await db.query(
          "UPDATE support_alerts SET delivery='sending',attempts=attempts+1,lease_until=now()+interval '30 seconds',mail_payload=coalesce(mail_payload,$2::jsonb) WHERE id=$1 RETURNING *",
          [value.id, JSON.stringify(payload)],
        );
        return claimed.rows[0];
      });
      if (!event || !config) return;
      try {
        const response = await send("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${config.apiKey}`,
            "Content-Type": "application/json",
            "Idempotency-Key": `xenia-support/${event.id}`,
          },
          body: JSON.stringify(event.mail_payload),
          signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) throw Error("Correo no aceptado");
        await store.pool.query(
          "UPDATE support_alerts SET delivery='sent',lease_until=NULL WHERE id=$1 AND delivery='sending'",
          [event.id],
        );
      } catch {
        await store.pool.query(
          "UPDATE support_alerts SET delivery='failed',lease_until=NULL,next_attempt_at=now()+interval '1 minute' WHERE id=$1 AND delivery='sending'",
          [event.id],
        );
      }
    } finally {
      active = false;
    }
  };
}
