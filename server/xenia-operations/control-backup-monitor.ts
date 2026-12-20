import { createHash } from "node:crypto";
import pg from "pg";
import { expectedAssistantSlot, noticeConfig, type NoticeConfig } from "./alerts";
import { boundedJson } from "./publisher";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const slotPattern = /^\d{4}-\d{2}-\d{2}T(?:06|18)$/;
const grace = 30 * 60_000;
type ConfigCheck = "database" | "origin" | "identity" | "schedule" | "destination" | "notification" | "recipient";
export class MonitorConfigurationError extends Error {
  constructor(readonly check: ConfigCheck, readonly recipientHash?: string) { super("central_backup_monitor_configuration"); }
}
export type MonitorConfig = {
  databaseUrl: string; origin: string; controlId: string; revision: string;
  destination: string; start: string; notice?: NoticeConfig;
};
export type BackupRow = {
  slot: string; status: "running" | "verified" | "failed" | "expired";
  started_at: Date; verified_at: Date | null; failure_code: string | null;
};
export type Snapshot = {
  controlId: string; runtimeId: string; ready: boolean; readOnly: true;
  rows: BackupRow[];
};

/** No OWNER account, property credentials, S3 access key or encryption key is needed. */
export function monitorConfig(env: NodeJS.ProcessEnv): MonitorConfig | undefined {
  if (env.XENIA_CONTROL_BACKUP_MONITOR_ENABLED !== "true") return;
  let check: ConfigCheck = "database";
  let recipientHash: string | undefined;
  try {
    const databaseUrl = env.XENIA_CONTROL_DATABASE_URL ?? "", database = new URL(databaseUrl);
    const allowed = new Set(["host", "port", "sslmode"]);
    const host = database.searchParams.get("host") ?? database.hostname;
    if (!["postgres:", "postgresql:"].includes(database.protocol) || !database.username || !database.pathname.slice(1) || database.hash ||
        !/^[a-z0-9][a-z0-9-]*\.railway\.internal$/.test(host) ||
        [...database.searchParams.keys()].some(k => !allowed.has(k)) ||
        [...allowed].some(k => database.searchParams.getAll(k).length > 1)) throw Error();
    check = "origin";
    const originUrl = new URL(env.XENIA_CONTROL_ORIGIN ?? ""), origin = originUrl.origin;
    if (origin !== "https://app.xeniapms.com" || originUrl.pathname !== "/" || originUrl.search || originUrl.hash || originUrl.username || originUrl.password) throw Error();
    check = "identity";
    const controlId = env.XENIA_CONTROL_BACKUP_EXPECTED_ID ?? "", revision = env.XENIA_CONTROL_BACKUP_EXPECTED_REVISION ?? "";
    if (!uuid.test(controlId) || !/^[a-f0-9]{40}$/.test(revision)) throw Error();
    check = "schedule";
    const start = env.XENIA_CONTROL_BACKUP_MONITOR_START ?? "";
    if (!slotPattern.test(start) ||
        new Date(start + ":00:00Z").toISOString().slice(0, 13) !== start) throw Error();
    check = "destination";
    const endpoint = new URL(env.XENIA_BACKUP_ENDPOINT ?? "");
    if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.pathname !== "/" || endpoint.search || endpoint.hash) throw Error();
    const bucket = env.XENIA_BACKUP_BUCKET ?? "", region = env.XENIA_BACKUP_REGION ?? "auto", prefix = env.XENIA_BACKUP_PREFIX ?? "xenia-backups";
    if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) || !/^[a-z0-9-]{1,63}$/.test(region) || !/^[a-zA-Z0-9/_-]{1,80}$/.test(prefix)) throw Error();
    check = "notification";
    const notice = noticeConfig({ ...env, XENIA_OPERATIONS_ALERTS_START: start });
    // Reuse only the existing operator's configured route; never a customer list.
    if (notice) {
      check = "recipient";
      recipientHash = sha(notice.to.toLowerCase());
      const hashes = (env.XENIA_CONTROL_BACKUP_RECIPIENT_HASHES ?? "").split(",");
      if (!hashes.length || hashes.some(h => !/^[a-f0-9]{64}$/.test(h)) || !hashes.includes(recipientHash)) throw Error();
    }
    return { databaseUrl, origin, controlId, revision, start, notice,
      destination: sha(JSON.stringify([endpoint.origin, bucket, region, prefix])) };
  } catch { throw new MonitorConfigurationError(check, check === "recipient" ? recipientHash : undefined); }
}

/** SQL is bounded and server-enforced read-only from connection establishment.
 * The only selected fields are recovery identity and backup journal metadata.
 */
export async function readBackupSnapshot(config: MonitorConfig): Promise<Snapshot> {
  const client = new pg.Client({ connectionString: config.databaseUrl,
    connectionTimeoutMillis: 4000, query_timeout: 8000, statement_timeout: 6000,
    application_name: "xenia-control-backup-monitor",
    options: "-c default_transaction_read_only=on -c statement_timeout=6000 -c lock_timeout=1000" });
  client.on("error", () => {});
  try {
    await client.connect();
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const identity = (await client.query(`SELECT control_id,runtime_id,state,
      current_setting('transaction_read_only')='on' AS read_only
      FROM xenia_control.recovery_state WHERE singleton=true`)).rows;
    if (identity.length !== 1 || !identity[0].read_only || !uuid.test(identity[0].control_id) || !uuid.test(identity[0].runtime_id)) throw Error();
    const state = identity[0];
    const rows = (await client.query<BackupRow>(`SELECT slot,status,started_at,verified_at,failure_code
      FROM xenia_control.offsite_backups WHERE runtime_id=$1 AND destination_digest=$2
      ORDER BY started_at DESC,run_id DESC LIMIT 40`, [state.runtime_id, config.destination])).rows;
    await client.query("ROLLBACK");
    return { controlId: state.control_id, runtimeId: state.runtime_id, ready: state.state === "ready", readOnly: true, rows };
  } catch { throw Error("central_backup_metadata_unavailable"); }
  finally { await client.end().catch(() => {}); }
}

export function backupAssessment(config: MonitorConfig, snapshot: Snapshot | undefined, healthMatches: boolean, now: Date) {
  const slot = expectedAssistantSlot(now), slotAt = Date.parse(slot + ":00:00Z");
  const latestVerified = snapshot?.rows.find(row => row.status === "verified" && row.verified_at &&
    row.verified_at.getTime() <= now.getTime() + 60_000);
  const common = { slot, readOnly: snapshot?.readOnly === true, sourceMatches: !!snapshot && snapshot.controlId === config.controlId && snapshot.ready && healthMatches,
    lastVerifiedAt: latestVerified?.verified_at?.toISOString() ?? null };
  if (slot < config.start) return { ...common, state: "awaiting_first_window" as const, needsNotice: false };
  if (now.getTime() - slotAt < grace) return { ...common, state: "completion_grace" as const, needsNotice: false };
  if (!common.sourceMatches) return { ...common, state: "source_unavailable" as const, needsNotice: true };
  const current = snapshot!.rows.filter(row => row.slot === new Date(slotAt).toISOString());
  if (current.some(row => !Number.isFinite(row.started_at.getTime()) || row.started_at.getTime() > now.getTime() + 60_000))
    return { ...common, state: "invalid_metadata" as const, needsNotice: true };
  const latest = current[0], verified = current.find(row => row.status === "verified" && row.verified_at &&
    row.verified_at.getTime() >= slotAt && row.verified_at.getTime() >= row.started_at.getTime() && row.verified_at.getTime() <= now.getTime() + 60_000);
  if (latest?.status === "failed") return { ...common, state: "failed" as const, needsNotice: true };
  if (!verified) return { ...common, state: "missing" as const, needsNotice: true };
  if (verified.failure_code) return { ...common, state: "retention_warning" as const, needsNotice: true };
  return { ...common, state: "current" as const, needsNotice: false };
}

/** Stable content and provider idempotency key: at most one accepted notice per
 * central identity and 12-hour window (provider cache is 24 hours).
 */
export function centralNotice(config: MonitorConfig, slot: string) {
  if (!config.notice || !slotPattern.test(slot)) throw Error("central_notice_configuration");
  const local = slot.slice(0, 10) + " " + (slot.endsWith("06") ? "03:00" : "15:00") + " (Argentina)";
  return { key: "xenia-control-backup-monitor-" + sha(config.controlId + ":" + slot),
    body: { from: config.notice.from, to: [config.notice.to],
      subject: "[Xenia Control] Revisar respaldo de la central — " + local,
      text: "El control de respaldos de Xenia Control requiere revisión para la ventana " + local +
        ". Puede faltar una copia verificada o haber fallado un intento, la conservación o el acceso a las señales. Revisá los registros de xenia-control-backups y xenia-control-backup-supervision en Railway antes de ejecutar otra copia.\n\n" +
        "Este aviso usa metadatos del registro de copias; no es una nueva descarga ni una prueba de recuperación. No contiene datos de establecimientos, conversaciones, adjuntos ni claves. No borres las copias existentes." } };
}

export async function checkCentralBackup(config: MonitorConfig, options: {
  now?: Date; read?: typeof readBackupSnapshot; fetchImpl?: typeof fetch;
} = {}) {
  const now = options.now ?? new Date(), fetchImpl = options.fetchImpl ?? fetch;
  let snapshot: Snapshot | undefined, healthMatches = false;
  try {
    snapshot = await (options.read ?? readBackupSnapshot)(config);
    const health = await boundedJson(await fetchImpl(config.origin + "/healthz", {
      signal: AbortSignal.timeout(4000), redirect: "error", cache: "no-store" }), 4096);
    healthMatches = health.status === "ok" && health.controlId === config.controlId &&
      health.runtimeId === snapshot.runtimeId && health.revision === config.revision;
  } catch { /* Missing/unreadable evidence is not a healthy zero. */ }
  const assessment = backupAssessment(config, snapshot, healthMatches, now);
  let notice: "disabled" | "not_needed" | "accepted" | "failed" = config.notice ? "not_needed" : "disabled";
  if (assessment.needsNotice && config.notice) {
    const message = centralNotice(config, assessment.slot);
    try {
      const response = await fetchImpl("https://api.resend.com/emails", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
        headers: { Authorization: "Bearer " + config.notice.key, "Content-Type": "application/json", "Idempotency-Key": message.key },
        body: JSON.stringify(message.body) });
      await response.body?.cancel();
      notice = response.ok ? "accepted" : "failed";
    } catch { notice = "failed"; }
  }
  return { status: "central_backup_monitor_checked", ...assessment, notice };
}

/** A detected backup incident is not a crashed monitor when its operator notice
 * was accepted. Keep the unhealthy assessment; fail the job if its notice could
 * not be delivered so Railway remains the fallback failure channel. */
export function monitorCompletionExitCode(result: Pick<Awaited<ReturnType<typeof checkCentralBackup>>, "needsNotice" | "notice">): 0 | 1 {
  return result.needsNotice && result.notice !== "accepted" ? 1 : 0;
}

/** Safe preview: checks the existing private route without sending any message. */
export function centralNoticePreview(config: MonitorConfig, now = new Date()) {
  if (!config.notice) throw Error("central_notice_disabled");
  return { status: "central_notice_route_prepared", recipientHash: sha(config.notice.to.toLowerCase()),
    senderConfigured: true, apiKeyFormatValid: true, sends: 0,
    subject: centralNotice(config, expectedAssistantSlot(now)).body.subject };
}
