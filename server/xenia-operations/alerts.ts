import { createHash } from "node:crypto";
import type { OperationSignal } from "../../shared/xeniaOperations";

type Observation = Omit<OperationSignal, "centralRuntimeId" | "observedAt">;
export type NoticeConfig = { from: string; to: string; key: string; start: string };
const email = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,63}$/;
const slotPattern = /^\d{4}-\d{2}-\d{2}T(?:06|18)$/;

export function noticeConfig(env: NodeJS.ProcessEnv): NoticeConfig | undefined {
  if (env.XENIA_OPERATIONS_ALERTS_ENABLED !== "true") return;
  const from = env.XENIA_OPERATIONS_ALERT_FROM ?? "", to = env.XENIA_OPERATIONS_ALERT_TO ?? "";
  const key = env.XENIA_OPERATIONS_ALERT_API_KEY ?? "", start = env.XENIA_OPERATIONS_ALERTS_START ?? "";
  const match = from.match(/^[^<>\r\n,;]{1,80}\s<([^<>]+)>$/);
  if (/[\r\n]/.test(from + to + key) || from.length > 254 || to.length > 254 || !(email.test(from) || match && email.test(match[1])) || !email.test(to) ||
      !/^re_[A-Za-z0-9_-]{16,250}$/.test(key) || !slotPattern.test(start) ||
      new Date(start + ":00:00Z").toISOString().slice(0,13) !== start)
    throw Error("operations_alert_configuration");
  return {from,to,key,start};
}

export function expectedAssistantSlot(now: Date) {
  const hour = now.getUTCHours(), date = new Date(now);
  if (hour < 6) date.setUTCDate(date.getUTCDate()-1);
  return date.toISOString().slice(0,10) + "T" + (hour >= 6 && hour < 18 ? "06" : "18");
}

/** A 30-minute completion grace avoids treating a running scheduled copy as missing. */
export function backupNeedsNotice(now: Date, start: string, observation?: Observation) {
  const slot = expectedAssistantSlot(now), at = Date.parse(slot + ":00:00Z");
  if (slot < start || now.getTime() - at < 30*60_000) return false;
  const backup = observation?.backup;
  return !backup || backup.state !== "current" || !backup.lastVerifiedAt || Date.parse(backup.lastVerifiedAt) < at;
}

/** Notification to the existing operator only, with a stable payload and one
 * provider idempotency key per 12-hour slot. Never includes raw errors or data.
 * No requests are made when disabled, healthy, or inside the completion grace.
 */
export async function notifyAssistantBackup(options: {
  config?: NoticeConfig; observation?: Observation; now: Date; fetchImpl?: typeof fetch;
}) {
  if (!options.config) return {status:"disabled" as const};
  if (!backupNeedsNotice(options.now,options.config.start,options.observation)) return {status:"not_needed" as const};
  const slot = expectedAssistantSlot(options.now), config = options.config;
  const local = slot.slice(0,10) + " " + (slot.endsWith("06") ? "03:00" : "15:00") + " (Argentina)";
  const body = {from:config.from,to:[config.to],subject:"[Xenia] Revisar respaldo del asistente — " + local,
    text:"El control no pudo confirmar una copia válida del asistente para la última ventana programada. Revisá el último intento antes de ejecutar otra copia.\n\nVentana: " + local +
      ".\nAbrí https://app.xeniapms.com y entrá en Supervisión.\n\nLas copias existentes se conservan. Este aviso no contiene conversaciones, adjuntos ni claves y no acredita una recuperación funcional."};
  try {
    const response = await (options.fetchImpl ?? fetch)("https://api.resend.com/emails", {method:"POST",redirect:"error",signal:AbortSignal.timeout(5000),
      headers:{Authorization:"Bearer " + config.key,"Content-Type":"application/json",
        "Idempotency-Key":"xenia-assistant-backup-monitor-" + createHash("sha256").update(slot).digest("hex")},body:JSON.stringify(body)});
    await response.body?.cancel();
    return {status:response.ok ? "accepted" as const : "failed" as const};
  } catch { return {status:"failed" as const}; }
}
