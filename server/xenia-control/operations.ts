import { createHash, timingSafeEqual } from "node:crypto";
import { operationInput, operationSource, operationSources, type OperationSource } from "../../shared/xeniaOperations";
import { SIGNAL_MAX_AGE_MS, supervisionDay } from "../../shared/xeniaSupervision";
import { CENTRAL_RECOVERY_LOCK, requireReadyCentral } from "./recovery-state";
import { ControlError, ControlStore, type Principal } from "./store";
import { offsiteStatus } from "../xenia-backup/journal";
import { BUILD_REVISION } from "../buildRevision";

export type OperationSecrets = Partial<Record<OperationSource, string>>;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

/** Receives bounded, scoped observations. Dashboard reads never contact providers. */
export class Operations {
  constructor(private readonly store: ControlStore, private readonly secrets: OperationSecrets = {}) {}
  authenticate(rawSource: unknown, authorization: string | undefined, origin?: string) {
    const parsed = operationSource.safeParse(rawSource);
    const secret = parsed.success ? this.secrets[parsed.data] : undefined;
    const value = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
    if (!parsed.success || !secret || !/^[a-zA-Z0-9_-]{43,128}$/.test(value) || origin ||
        !timingSafeEqual(Buffer.from(hash(secret)), Buffer.from(hash(value))))
      throw new ControlError(401, "La fuente debe autenticarse.");
    return { source: parsed.data, credentialHash: hash(secret) };
  }
  async challenge() {
    const state = await requireReadyCentral(this.store.central);
    return { centralRuntimeId: state.runtime_id };
  }
  async record(source: OperationSource, credentialHash: string, raw: unknown, now = new Date()) {
    const input = operationInput.parse(raw), observed = Date.parse(input.observedAt);
    if (observed > now.getTime() + 30_000 || observed < now.getTime() - 300_000 ||
        input.backup.lastVerifiedAt && Date.parse(input.backup.lastVerifiedAt) > observed ||
        input.usage && (source !== "assistant" || input.usage.day !== supervisionDay(new Date(observed))))
      throw new ControlError(400, "La observación requiere fechas y alcance válidos.");
    if (input.backup.method && input.backup.method !== (source === "maran" ? "manifest_authenticated" : "archive_readback_verified"))
      throw new ControlError(400, "La evidencia no corresponde a esta fuente.");
    const c = await this.store.central.connect();
    try {
      await c.query("BEGIN");
      await c.query("SET LOCAL statement_timeout='5s'");
      await c.query("SET LOCAL lock_timeout='1s'");
      await c.query(`SELECT pg_advisory_xact_lock_shared(${CENTRAL_RECOVERY_LOCK})`);
      const state = await requireReadyCentral(c);
      if (state.runtime_id !== input.centralRuntimeId || hash(this.secrets[source] ?? "") !== credentialHash)
        throw new ControlError(403, "La señal no corresponde a la central activa.");
      const payload = JSON.stringify(input);
      const result = await c.query(`INSERT INTO xenia_control.operations_signals AS current
        (source,credential_hash,central_runtime_id,observed_at,received_at,payload) VALUES($1,$2,$3,$4,$5,$6::jsonb)
        ON CONFLICT(source) DO UPDATE SET credential_hash=EXCLUDED.credential_hash,
          central_runtime_id=EXCLUDED.central_runtime_id,observed_at=EXCLUDED.observed_at,
          received_at=EXCLUDED.received_at,payload=EXCLUDED.payload
        WHERE current.credential_hash<>EXCLUDED.credential_hash OR current.central_runtime_id<>EXCLUDED.central_runtime_id
          OR current.observed_at<EXCLUDED.observed_at RETURNING received_at`,
        [source,credentialHash,state.runtime_id,input.observedAt,now,payload]);
      if (!result.rows.length) {
        const old = (await c.query("SELECT received_at,payload=$2::jsonb AS identical FROM xenia_control.operations_signals WHERE source=$1", [source,payload])).rows[0];
        if (!old?.identical) throw new ControlError(409, "Ya se recibió una observación más reciente.");
        await c.query("COMMIT");
        return { accepted: true, replayed: true, receivedAt: old.received_at };
      }
      await c.query("COMMIT");
      return { accepted: true, replayed: false, receivedAt: result.rows[0].received_at };
    } catch (error) { await c.query("ROLLBACK"); throw error; }
    finally { c.release(); }
  }
  async list(actor: Principal, now = new Date()) {
    this.store.requireAdmin(actor);
    const state = await requireReadyCentral(this.store.central);
    const rows = (await this.store.central.query("SELECT * FROM xenia_control.operations_signals WHERE central_runtime_id=$1", [state.runtime_id])).rows;
    const items = operationSources.map(source => {
      const row = rows.find(r => r.source === source && this.secrets[source] && r.credential_hash === hash(this.secrets[source]!));
      return { source, name: source === "maran" ? "Maran PMS" : "Asistente de Xenia", ...summarizeOperation(row, now) };
    });
    const backup = await offsiteStatus(this.store.central, "xenia_control", state.runtime_id, now);
    return { generatedAt: now.toISOString(), items: [items[0], {
      source: "control", name: "Xenia Control", signal: "fresh", observedAt: now.toISOString(),
      receivedAt: now.toISOString(), expiresAt: new Date(now.getTime() + SIGNAL_MAX_AGE_MS).toISOString(),
      health: { status: "ready", revision: /^[a-f0-9]{40}$/.test(BUILD_REVISION) ? BUILD_REVISION : null },
      backup: { state: ({ healthy: "current", error: "failed", warning: "failed", unverified: "unknown" } as Record<string,string>)[backup.state] ?? backup.state,
        method: backup.lastVerifiedAt ? "archive_readback_verified" : null, lastVerifiedAt: backup.lastVerifiedAt,
        expiresAt: backup.lastVerifiedAt ? new Date(new Date(backup.lastVerifiedAt).getTime() + 18*3600_000).toISOString() : null }, usage: null,
    }, items[1]] };
  }
}

export function summarizeOperation(row: any, now: Date) {
  const parsed = operationInput.safeParse(row?.payload);
  const observed = row?.observed_at instanceof Date ? row.observed_at.getTime() : NaN;
  const received = row?.received_at instanceof Date ? row.received_at.getTime() : NaN;
  const valid = parsed.success && Number.isFinite(observed) && Number.isFinite(received) && received <= now.getTime() &&
    Date.parse(parsed.data.observedAt) === observed && observed <= now.getTime() + 30_000;
  const expires = valid ? Math.min(observed,received) + SIGNAL_MAX_AGE_MS : NaN;
  const fresh = valid && expires > now.getTime(), report = valid && parsed.success ? parsed.data : null;
  const verified = report?.backup.lastVerifiedAt ?? null;
  const copyExpires = verified ? Date.parse(verified) + 18*3600_000 : NaN;
  return {
    signal: valid ? fresh ? "fresh" : "stale" : "missing",
    observedAt: valid ? new Date(observed).toISOString() : null,
    receivedAt: valid ? new Date(received).toISOString() : null,
    expiresAt: valid ? new Date(expires).toISOString() : null,
    health: { status: !report ? "unknown" : !fresh ? "stale" : report.health.status, revision: report?.health.revision ?? null },
    backup: { state: !report ? "unknown" : !fresh ? "stale" : report.backup.state === "current" && copyExpires <= now.getTime() ? "stale" : report.backup.state,
      method: report?.backup.method ?? null, lastVerifiedAt: verified, expiresAt: Number.isFinite(copyExpires) ? new Date(copyExpires).toISOString() : null },
    usage: fresh && report?.usage?.day === supervisionDay(now) ? report.usage : null,
  };
}
