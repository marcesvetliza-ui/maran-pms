import type pg from "pg";
import { z } from "zod";
import { supervisionInput, supervisionDay, type SupervisionSignal } from "../../shared/xeniaSupervision";
import type { XeniaPmsConfig } from "./config";
import { exactXeniaOrigin } from "./config";
import { assertXeniaPmsBinding } from "./binding";
import { RECOVERY_LOCK, requireReadyInstance } from "./recovery-state";
import { pmsControlRequest } from "./control-channel";

export type AssistantObservation = {
  installation: string; revision: string; observedAt: string;
  assistant: SupervisionSignal["assistant"]; usage: SupervisionSignal["usage"];
};
export type AssistantBackupObservation = {
  installation: string; revision: string; observedAt: string;
  backup: SupervisionSignal["backups"]["assistant"];
};
type Source<T> = {
  installation: string; revision: string;
  read: (signal: AbortSignal, now: Date) => Promise<T>;
};
export type SupervisionSources = {
  assistant?: Source<AssistantObservation>;
  assistantBackup?: Source<AssistantBackupObservation>;
};
const identity = z.object({
  installation: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
  revision: z.string().regex(/^[a-f0-9]{40}$/), observedAt: z.string().datetime(),
});
const assistantObservation = identity.extend({
  assistant: supervisionInput.shape.assistant, usage: supervisionInput.shape.usage,
}).strict();
const backupObservation = identity.extend({ backup: supervisionInput.shape.backups.shape.assistant }).strict();
const accepted = z.object({
  accepted: z.literal(true), replayed: z.boolean(), receivedAt: z.string().datetime(),
}).strict();
export class SupervisionPublishError extends Error {
  constructor(readonly code: "source_not_ready" | "signal_rejected" | "invalid_configuration") {
    // Driver errors, URLs, credentials, payloads and provider bodies stay private.
    super("No se pudo enviar la señal de supervisión: " + code);
  }
}

function recent(value: z.infer<typeof identity>, expected: Source<unknown>, now: Date) {
  const age = now.getTime() - Date.parse(value.observedAt);
  return value.installation === expected.installation && value.revision === expected.revision && age >= 0 && age <= 60_000;
}
async function bounded<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let abort: () => void = () => {};
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => {
      abort = () => reject(Error("supervision_timeout"));
      signal.addEventListener("abort", abort, { once: true });
    })]);
  } finally { signal.removeEventListener("abort", abort); }
}
async function source<T>(read: (() => Promise<T>) | undefined, signal: AbortSignal) {
  try { return read ? await bounded(read(), signal) : null; } catch { return null; }
}

/** This is the local verification journal's UUID, not an archive's recovery-point UUID. */
async function pmsBackup(db: pg.PoolClient, runtime: string, now: Date): Promise<SupervisionSignal["backups"]["pms"]> {
  if (!(await db.query("SELECT to_regclass('xenia_pms.offsite_backups') AS present")).rows[0]?.present) return null;
  const rows = (await db.query(
    `SELECT run_id,status,started_at,verified_at,archive_digest,archive_bytes,failure_code
     FROM xenia_pms.offsite_backups WHERE runtime_id=$1
     ORDER BY started_at DESC,CASE WHEN status IN ('failed','running') OR failure_code IS NOT NULL THEN 0 ELSE 1 END,run_id DESC LIMIT 1`, [runtime],
  )).rows;
  const last = rows[0];
  if (!last) return { state: "unverified", lastAttemptAt: null, lastVerifiedAt: null, verificationId: null, archiveDigest: null, archiveBytes: null };
  const iso = (value: unknown) => value instanceof Date && Number.isFinite(value.getTime()) && value <= now ? value.toISOString() : null;
  const attempted = iso(last.started_at);
  if (!attempted) return null;
  const evidence = last.status === "verified" && iso(last.verified_at) && last.verified_at >= last.started_at ? {
    lastVerifiedAt: iso(last.verified_at), verificationId: last.run_id, archiveDigest: last.archive_digest,
    archiveBytes: Number(last.archive_bytes),
  } : { lastVerifiedAt: null, verificationId: null, archiveDigest: null, archiveBytes: null };
  const value = {
    state: last.failure_code ? "failed" : last.status === "verified" ? "verified" : last.status === "running" ? "running" : last.status === "failed" ? "failed" : "unverified",
    lastAttemptAt: attempted, ...evidence,
  };
  const parsed = supervisionInput.shape.backups.shape.pms.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Explicit one-shot call only: no import side effects, timers, migrations or operational writes.
 * Keep the local recovery fence until Control has accepted this observation.
 */
export async function publishPmsSupervision(options: {
  pool: pg.Pool; config: XeniaPmsConfig; revision: string; sources?: SupervisionSources;
  now?: () => Date; signal?: AbortSignal;
}) {
  const { pool, config, revision, sources = {} } = options;
  try {
    if (config.template !== "custom" || !/^[a-f0-9]{40}$/.test(revision) ||
        exactXeniaOrigin(config.controlOrigin, config.production) !== config.controlOrigin)
      throw Error();
    for (const expected of [sources.assistant, sources.assistantBackup])
      if (expected) identity.omit({ observedAt: true }).parse({ installation: expected.installation, revision: expected.revision });
    if (sources.assistant && sources.assistantBackup &&
        (sources.assistant.installation !== sources.assistantBackup.installation || sources.assistant.revision !== sources.assistantBackup.revision)) throw Error();
  } catch { throw new SupervisionPublishError("invalid_configuration"); }
  const now = options.now ?? (() => new Date());
  const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(12_000)]) : AbortSignal.timeout(12_000);
  let db: pg.PoolClient | undefined;
  let publishing = false;
  try {
    signal.throwIfAborted();
    const acquire = pool.connect();
    try { db = await bounded(acquire, signal); }
    catch { void acquire.then(late => late.release(true), () => {}); throw Error(); }
    // READ COMMITTED is deliberate: after waiting for the shared fence we must
    // see a freeze that committed while this connection was acquiring it.
    await db.query("BEGIN READ ONLY");
    await db.query("SET LOCAL statement_timeout='3s'");
    await db.query("SET LOCAL lock_timeout='1s'");
    await db.query("SET LOCAL idle_in_transaction_session_timeout='15s'");
    await db.query(`SELECT pg_advisory_xact_lock_shared(${RECOVERY_LOCK})`);
    await assertXeniaPmsBinding(db, config);
    const state = await requireReadyInstance(db);
    const installation = (await db.query("SELECT database_instance_id FROM xenia_pms.installation WHERE singleton=true")).rows[0];
    const started = now();
    const [rawAssistant, rawBackup, backup] = await Promise.all([
      source(sources.assistant && (() => sources.assistant!.read(signal, started)), signal),
      source(sources.assistantBackup && (() => sources.assistantBackup!.read(signal, started)), signal),
      pmsBackup(db, state.runtime_id, started),
    ]);
    const observed = now();
    const assistant = assistantObservation.safeParse(rawAssistant);
    const assistantBackup = backupObservation.safeParse(rawBackup);
    const currentAssistant = sources.assistant && assistant.success && recent(assistant.data, sources.assistant, observed) &&
      (assistant.data.assistant?.state !== "ready" || assistant.data.assistant.revision === assistant.data.revision) ? assistant.data : null;
    let currentBackup = sources.assistantBackup && assistantBackup.success && recent(assistantBackup.data, sources.assistantBackup, observed) ? assistantBackup.data.backup : null;
    if (currentBackup && ([currentBackup.lastAttemptAt, currentBackup.lastVerifiedAt].some(value => value && Date.parse(value) > observed.getTime()) ||
        currentBackup.state === "verified" && Date.parse(currentBackup.lastVerifiedAt!) < Date.parse(currentBackup.lastAttemptAt!))) currentBackup = null;
    const input = supervisionInput.parse({
      databaseId: installation.database_instance_id, runtimeId: state.runtime_id, revision,
      observedAt: observed.toISOString(), assistant: currentAssistant?.assistant ?? null,
      backups: { pms: backup, assistant: currentBackup },
      usage: currentAssistant?.usage?.day === supervisionDay(observed) ? currentAssistant.usage : null,
    });
    signal.throwIfAborted();
    publishing = true;
    const result = accepted.parse(await pmsControlRequest(config, revision, state.runtime_id, "/api/pms/supervision", input, signal));
    await db.query("COMMIT");
    return { status: "signal_sent" as const, replayed: result.replayed };
  } catch {
    if (db) await db.query("ROLLBACK").catch(() => {});
    throw new SupervisionPublishError(publishing ? "signal_rejected" : "source_not_ready");
  } finally { db?.release(); }
}
