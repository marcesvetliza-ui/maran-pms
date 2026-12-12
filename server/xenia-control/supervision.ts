import { z } from "zod";
import { ControlError, ControlStore, type Principal } from "./store";
import { CENTRAL_RECOVERY_LOCK, requireReadyCentral } from "./recovery-state";

export const SIGNAL_MAX_AGE_MS = 15 * 60_000;
const BACKUP_MAX_AGE_MS = 18 * 60 * 60_000;
const uuid = z.string().uuid();
const revision = z.string().regex(/^[a-f0-9]{40}$/);
const instant = z.string().datetime();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(value + "T12:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
});
const dollars = z.number().finite().min(0).max(1_000_000);
const backup = z.object({
  state: z.enum(["unverified", "running", "failed", "verified"]),
  lastAttemptAt: instant.nullable(),
  lastVerifiedAt: instant.nullable(),
  pointId: uuid.nullable(),
  archiveDigest: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  archiveBytes: z.number().int().positive().max(1024 ** 3).nullable(),
}).strict().superRefine((value, context) => {
  const evidence = [value.lastVerifiedAt, value.pointId, value.archiveDigest, value.archiveBytes];
  if (evidence.some(v => v !== null) && !evidence.every(v => v !== null) ||
      value.state === "verified" && !evidence.every(v => v !== null) ||
      value.state === "unverified" && evidence.some(v => v !== null) ||
      value.state !== "unverified" && value.lastAttemptAt === null)
    context.addIssue({ code: "custom", message: "La evidencia del respaldo está incompleta." });
});
export const supervisionInput = z.object({
  databaseId: uuid,
  runtimeId: uuid,
  revision,
  observedAt: instant,
  assistant: z.object({
    state: z.enum(["ready", "disabled", "error", "unknown"]),
    revision: revision.nullable(),
  }).strict().refine(value => value.state !== "ready" || value.revision !== null).nullable(),
  backups: z.object({ pms: backup.nullable(), assistant: backup.nullable() }).strict(),
  usage: z.object({
    day,
    spentUSD: dollars,
    reservedUSD: dollars,
    limitUSD: dollars.refine(value => value > 0),
    uncertain: z.boolean(),
  }).strict().nullable(),
}).strict();
export type SupervisionSignal = z.infer<typeof supervisionInput>;
export const supervisionQuery = z.object({
  after: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();

export function supervisionDay(date: Date) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  const part = (kind: string) => parts.find(value => value.type === kind)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** No request-time probes, model calls or access to an establishment's database. */
export class Supervision {
  constructor(private readonly store: ControlStore) {}

  async record(clientId: string, credentialHash: string, raw: unknown, now = new Date()) {
    const input = supervisionInput.parse(raw);
    const observed = new Date(input.observedAt).getTime();
    if (observed > now.getTime() + 30_000 || observed < now.getTime() - 5 * 60_000)
      throw new ControlError(400, "La señal requiere una observación reciente.");
    for (const evidence of Object.values(input.backups)) {
      if (!evidence) continue;
      for (const value of [evidence.lastAttemptAt, evidence.lastVerifiedAt])
        if (value && new Date(value).getTime() > observed)
          throw new ControlError(400, "La fecha del respaldo es posterior a la observación.");
      if (evidence.state === "verified" && Date.parse(evidence.lastVerifiedAt!) < Date.parse(evidence.lastAttemptAt!))
        throw new ControlError(400, "Las fechas del respaldo no corresponden a su verificación.");
    }
    if (input.usage && input.usage.day !== supervisionDay(new Date(input.observedAt)))
      throw new ControlError(400, "El consumo debe corresponder al día de la observación en Argentina.");
    const connection = await this.store.central.connect();
    try {
      await connection.query("BEGIN");
      await connection.query("SET LOCAL statement_timeout='5s'");
      await connection.query("SET LOCAL lock_timeout='1s'");
      await connection.query(`SELECT pg_advisory_xact_lock_shared(${CENTRAL_RECOVERY_LOCK})`);
      await requireReadyCentral(connection);
      // Recheck under a row lock: rotation, disablement and recovery can race authentication.
      const installation = (await connection.query(
        `SELECT i.*,p.status FROM xenia_control.pms_installations i
         JOIN xenia_control.properties p ON p.id=i.property_id
         WHERE i.client_id=$1 FOR SHARE OF i,p`, [clientId],
      )).rows[0];
      if (!installation?.enabled || installation.status !== "active" ||
          installation.secret_hash !== credentialHash || installation.database_binding_id !== input.databaseId ||
          installation.active_runtime_id !== input.runtimeId || installation.verified_revision !== input.revision)
        throw new ControlError(403, "La señal no corresponde a la instalación activa.");
      const payload = JSON.stringify(input);
      const result = await connection.query(
        `INSERT INTO xenia_control.supervision_signals AS current
         (client_id,credential_hash,database_id,runtime_id,revision,observed_at,received_at,payload)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
         ON CONFLICT(client_id) DO UPDATE SET credential_hash=EXCLUDED.credential_hash,
           database_id=EXCLUDED.database_id,runtime_id=EXCLUDED.runtime_id,revision=EXCLUDED.revision,
           observed_at=EXCLUDED.observed_at,received_at=EXCLUDED.received_at,payload=EXCLUDED.payload
         WHERE current.credential_hash<>EXCLUDED.credential_hash OR current.runtime_id<>EXCLUDED.runtime_id
           OR current.revision<>EXCLUDED.revision OR current.database_id<>EXCLUDED.database_id
           OR current.observed_at<EXCLUDED.observed_at
         RETURNING received_at`,
        [clientId, credentialHash, input.databaseId, input.runtimeId, input.revision, input.observedAt, now, payload],
      );
      if (!result.rows.length) {
        const previous = (await connection.query(
          `SELECT received_at,payload=$2::jsonb AS identical FROM xenia_control.supervision_signals
           WHERE client_id=$1`, [clientId, payload],
        )).rows[0];
        if (!previous?.identical) throw new ControlError(409, "Ya se recibió una señal igual o más reciente.");
        await connection.query("COMMIT");
        // A replay must never refresh the last-contact timestamp.
        return { accepted: true, replayed: true, receivedAt: previous.received_at };
      }
      await connection.query("COMMIT");
      return { accepted: true, replayed: false, receivedAt: result.rows[0].received_at };
    } catch (error) {
      await connection.query("ROLLBACK");
      throw error;
    } finally {
      connection.release();
    }
  }

  async list(actor: Principal, rawQuery: unknown, now = new Date()) {
    this.store.requireAdmin(actor);
    const query = supervisionQuery.parse(rawQuery);
    const rows = (await this.store.central.query(
      `SELECT p.id,p.name,p.status,p.modules,o.name AS organization,
         s.observed_at AS "observedAt",s.received_at AS "receivedAt",s.payload
       FROM xenia_control.properties p JOIN xenia_control.organizations o ON o.id=p.organization_id
       LEFT JOIN xenia_control.pms_installations i ON i.property_id=p.id
       LEFT JOIN xenia_control.supervision_signals s ON s.client_id=i.client_id AND i.enabled
         AND p.status='active' AND s.credential_hash=i.secret_hash AND s.runtime_id=i.active_runtime_id
         AND s.revision=i.verified_revision AND s.database_id=i.database_binding_id
       WHERE ($1::uuid IS NULL OR p.id>$1::uuid) ORDER BY p.id LIMIT $2`,
      [query.after ?? null, query.limit + 1],
    )).rows;
    const page = rows.slice(0, query.limit);
    return {
      generatedAt: now.toISOString(), budgetDay: supervisionDay(now),
      signalMaxAgeSeconds: SIGNAL_MAX_AGE_MS / 1000,
      items: page.map(row => ({
        id: row.id, name: row.name, organization: row.organization,
        administrativeStatus: row.status, modules: row.modules,
        ...summarizeSignal(row.payload, row.observedAt, row.receivedAt, now),
      })),
      nextCursor: rows.length > query.limit ? page.at(-1)!.id : null,
    };
  }
}

export function summarizeSignal(payload: unknown, observedAt: unknown, receivedAt: unknown, now: Date) {
  const parsed = supervisionInput.safeParse(payload);
  const observed = observedAt instanceof Date ? observedAt.getTime() : NaN;
  const received = receivedAt instanceof Date ? receivedAt.getTime() : NaN;
  const valid = parsed.success && Number.isFinite(observed) && Number.isFinite(received) &&
    observed <= now.getTime() + 30_000 && received <= now.getTime() &&
    new Date(parsed.data.observedAt).getTime() === observed;
  const expires = valid ? Math.min(observed, received) + SIGNAL_MAX_AGE_MS : NaN;
  const fresh = valid && expires > now.getTime();
  const report = valid && parsed.success ? parsed.data : null;
  const summarizeBackup = (value: SupervisionSignal["backups"]["pms"]) => {
    const verified = value?.lastVerifiedAt ?? null;
    return {
      status: !value ? "unknown" : !fresh ? "stale" : value.state === "failed" ? "error" :
        value.state === "running" ? now.getTime() - Date.parse(value.lastAttemptAt!) >= 30 * 60_000 ? "error" : "running" : !verified ? "unverified" :
        now.getTime() - new Date(verified).getTime() >= BACKUP_MAX_AGE_MS ? "stale" : "reported_verified",
      lastVerifiedAt: verified, verifiedExpiresAt: verified ? new Date(Date.parse(verified) + BACKUP_MAX_AGE_MS).toISOString() : null,
      archiveBytes: value?.archiveBytes ?? null,
    };
  };
  const usage = report?.usage;
  const today = usage?.day === supervisionDay(now);
  return {
    signal: valid ? fresh ? "fresh" : "stale" : "missing",
    observedAt: valid ? new Date(observed).toISOString() : null,
    receivedAt: valid ? new Date(received).toISOString() : null,
    expiresAt: valid ? new Date(expires).toISOString() : null,
    assistant: {
      status: !report?.assistant ? "unknown" : !fresh ? "stale" : report.assistant.state,
      revision: report?.assistant?.revision ?? null,
    },
    backups: { pms: summarizeBackup(report?.backups.pms ?? null), assistant: summarizeBackup(report?.backups.assistant ?? null) },
    usage: !usage || !fresh || !today ? null : {
      ...usage,
      status: usage.uncertain ? "uncertain" : usage.spentUSD + usage.reservedUSD >= usage.limitUSD ? "exhausted" : "available",
    },
  };
}
