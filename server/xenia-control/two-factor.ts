import type pg from "pg";
import bcrypt from "bcryptjs";
import { ControlError, type ControlStore, type Principal } from "./store";
import { requireReadyCentral, CENTRAL_RECOVERY_LOCK, centralRecoveryState } from "./recovery-state";
import { assertTwoFactorSchema } from "./two-factor-schema";
import { consumeControlRecoveryCode, controlEnrollment, controlRecoveryCodes, decryptControlSeed, twoFactorKeyId, verifyControlToken } from "./two-factor-crypto";

export type PendingEnrollment = { encrypted: string; version: number; expiresAt: number };
type FactorRow = Principal & { passwordHash: string; enabled: boolean; encrypted: string | null; hashes: string[];
  lastStep: string | null; failed: number; lockedUntil: Date | null };
type Failure = { failure: ControlError };
const failed = (status: number, message: string): Failure => ({ failure: new ControlError(status, message) });
const safe = (r: FactorRow): Principal => ({ id: r.id, username: r.username, name: r.name, platformAdmin: r.platformAdmin,
  active: r.active, sessionVersion: r.sessionVersion });
const columns = `id,username,name,platform_admin AS "platformAdmin",active,session_version AS "sessionVersion",password_hash AS "passwordHash",
  totp_enabled AS enabled,totp_secret_encrypted AS encrypted,totp_backup_hashes AS hashes,totp_last_step AS "lastStep",
  totp_failed_attempts AS failed,totp_locked_until AS "lockedUntil"`;

export class ControlTwoFactor {
  constructor(readonly store: ControlStore, private readonly now: () => number = Date.now) {}
  private async identity(c: Pick<pg.PoolClient, "query"> = this.store.central) { return (await centralRecoveryState(c)).control_id; }
  private key() {
    if (!this.store.config.twoFactorKey) throw new ControlError(503, "La verificación en dos pasos todavía no está preparada.");
    return this.store.config.twoFactorKey;
  }
  async assertConfiguration() {
    await assertTwoFactorSchema(this.store.central);
    const rows = (await this.store.central.query(`SELECT id,totp_secret_encrypted AS encrypted FROM xenia_control.principals WHERE totp_enabled`)).rows;
    if (!rows.length) return;
    try {
      const key = this.key(), controlId = await this.identity();
      for (const row of rows) decryptControlSeed(row.encrypted, key, controlId, row.id);
    } catch { throw Error("La clave de segundo factor de la central falta o no corresponde a sus cuentas. No se habilitó un acceso alternativo."); }
  }
  async enabled(id: string) {
    return (await this.store.central.query("SELECT totp_enabled FROM xenia_control.principals WHERE id=$1 AND active", [id])).rows[0]?.totp_enabled === true;
  }
  async backupReady(c: Pick<pg.PoolClient, "query"> = this.store.central) {
    const key = this.store.config.twoFactorKey;
    if (!key) return false;
    const state = await requireReadyCentral(c);
    const rows = (await c.query(`SELECT 1 FROM xenia_control.offsite_backups
      WHERE runtime_id=$1 AND security_key_id=$2 AND status='verified' AND verified_at<=$3
        AND verified_at>=$4 LIMIT 1`, [state.runtime_id, twoFactorKeyId(key), new Date(this.now() + 60_000), new Date(this.now() - 26 * 60 * 60_000)])).rows;
    return rows.length === 1;
  }
  async status(principal: Principal) {
    const row = (await this.store.central.query<FactorRow>(`SELECT ${columns} FROM xenia_control.principals WHERE id=$1`, [principal.id])).rows[0];
    if (!row?.active || row.sessionVersion !== principal.sessionVersion) throw new ControlError(401, "Ingresá nuevamente a Xenia.");
    return { enabled: row.enabled, recoveryCodesRemaining: row.enabled ? row.hashes.length : 0, setupAvailable: await this.backupReady() };
  }
  private async transaction<T>(principal: Principal, operation: (c: pg.PoolClient, row: FactorRow, now: number) => Promise<T | Failure>): Promise<T> {
    const c = await this.store.central.connect();
    let result: T | Failure;
    try {
      await c.query("BEGIN");
      await c.query(`SELECT pg_advisory_xact_lock_shared(${CENTRAL_RECOVERY_LOCK})`);
      await requireReadyCentral(c);
      const row = (await c.query<FactorRow>(`SELECT ${columns} FROM xenia_control.principals WHERE id=$1 FOR UPDATE`, [principal.id])).rows[0];
      if (!row?.active || row.sessionVersion !== principal.sessionVersion) result = failed(401, "Ingresá nuevamente a Xenia.");
      else if (row.lockedUntil && row.lockedUntil.getTime() > this.now()) result = failed(429, "Esperá cinco minutos antes de volver a verificar tu cuenta.");
      else result = await operation(c, row, this.now());
      await c.query("COMMIT");
    } catch (error) {
      await c.query("ROLLBACK").catch(() => {});
      if (error instanceof ControlError) throw error;
      // Never propagate database rows, seed envelopes, submitted proofs or key material to logs.
      throw new ControlError(503, "No pudimos verificar tu cuenta. Reintentá en unos minutos.");
    } finally { c.release(); }
    if (result && typeof result === "object" && "failure" in result) throw result.failure;
    return result as T;
  }
  private async reject(c: pg.PoolClient, row: FactorRow, now: number, signingIn = false): Promise<Failure> {
    const count = row.failed + 1, locked = count >= 5;
    await c.query("UPDATE xenia_control.principals SET totp_failed_attempts=$2,totp_locked_until=$3 WHERE id=$1",
      [row.id, locked ? 0 : count, locked ? new Date(now + 5 * 60_000) : null]);
    return failed(locked ? 429 : signingIn ? 401 : 400, locked ? "Esperá cinco minutos antes de volver a verificar tu cuenta." : "La contraseña o el código no son válidos. Si usaste un código de la app, esperá el siguiente.");
  }
  private async proof(row: FactorRow, value: string, now: number, controlId: string) {
    if (/^\d{6}$/.test(value)) {
      const seed = decryptControlSeed(row.encrypted!, this.key(), controlId, row.id);
      const step = await verifyControlToken(seed, value, row.lastStep === null ? null : Number(row.lastStep), now);
      return step === null ? null : { kind: "totp" as const, step, hashes: row.hashes };
    }
    const hashes = consumeControlRecoveryCode(row.id, value, row.hashes);
    return hashes === null ? null : { kind: "recovery" as const, step: row.lastStep === null ? null : Number(row.lastStep), hashes };
  }
  private async revoke(c: pg.PoolClient, row: FactorRow, action: string) {
    const changed = (await c.query("UPDATE xenia_control.principals SET session_version=session_version+1 WHERE id=$1 RETURNING session_version", [row.id])).rows[0];
    await c.query("DELETE FROM xenia_control.sessions WHERE sess->>'xeniaPrincipalId'=$1 OR sess->'xeniaMfaChallenge'->>'principalId'=$1", [row.id]);
    await c.query("DELETE FROM xenia_control.pms_grants WHERE principal_id=$1", [row.id]);
    await c.query("DELETE FROM xenia_control.pms_leases WHERE principal_id=$1", [row.id]);
    await c.query("INSERT INTO xenia_control.audit(actor_id,action) VALUES($1,$2)", [row.id, action]);
    return { ...safe(row), sessionVersion: changed.session_version };
  }
  async setup(principal: Principal, password: string) {
    if (!await this.backupReady()) throw new ControlError(503, "Primero debe completarse un respaldo verificado de la configuración de seguridad.");
    return this.transaction(principal, async (c, row, now) => {
      if (row.enabled) return failed(409, "La verificación en dos pasos ya está activada.");
      if (!await bcrypt.compare(password, row.passwordHash)) return this.reject(c, row, now);
      const enrollment = await controlEnrollment(this.key(), await this.identity(c), row.id, row.username);
      await c.query("UPDATE xenia_control.principals SET totp_failed_attempts=0,totp_locked_until=NULL WHERE id=$1", [row.id]);
      return { secret: enrollment.secret, qrCodeDataUrl: enrollment.qrCodeDataUrl,
        pending: { encrypted: enrollment.encrypted, version: row.sessionVersion, expiresAt: now + 10 * 60_000 } satisfies PendingEnrollment };
    });
  }
  async confirm(principal: Principal, pending: PendingEnrollment | undefined, token: string) {
    if (!pending || pending.version !== principal.sessionVersion || pending.expiresAt <= this.now()) throw new ControlError(400, "La preparación venció. Iniciá de nuevo la activación.");
    if (!await this.backupReady()) throw new ControlError(503, "Primero debe completarse un respaldo verificado de la configuración de seguridad.");
    return this.transaction(principal, async (c, row, now) => {
      if (row.enabled) return failed(409, "La verificación en dos pasos ya está activada.");
      const seed = decryptControlSeed(pending.encrypted, this.key(), await this.identity(c), row.id);
      const step = await verifyControlToken(seed, token, null, now);
      if (step === null) return this.reject(c, row, now);
      const codes = controlRecoveryCodes(row.id);
      await c.query(`UPDATE xenia_control.principals SET totp_enabled=true,totp_secret_encrypted=$2,totp_backup_hashes=$3,
        totp_last_step=$4,totp_failed_attempts=0,totp_locked_until=NULL WHERE id=$1`, [row.id, pending.encrypted, codes.hashes, step]);
      return { principal: await this.revoke(c, row, "two_factor_enabled"), backupCodes: codes.codes };
    });
  }
  async verifyLogin(principal: Principal, value: string) {
    return this.transaction(principal, async (c, row, now) => {
      if (!row.enabled || !row.encrypted) return failed(401, "Ingresá nuevamente a Xenia.");
      const proof = await this.proof(row, value, now, await this.identity(c));
      if (!proof) return this.reject(c, row, now, true);
      await c.query("UPDATE xenia_control.principals SET totp_last_step=$2,totp_backup_hashes=$3,totp_failed_attempts=0,totp_locked_until=NULL WHERE id=$1",
        [row.id, proof.step, proof.hashes]);
      await c.query("INSERT INTO xenia_control.audit(actor_id,action) VALUES($1,$2)", [row.id, proof.kind === "recovery" ? "two_factor_recovery_used" : "two_factor_login"]);
      return safe(row);
    });
  }
  async change(principal: Principal, password: string, value: string, operation: "disable" | "regenerate") {
    return this.transaction(principal, async (c, row, now) => {
      if (!row.enabled || !row.encrypted) return failed(409, "La verificación en dos pasos no está activada.");
      if (!await bcrypt.compare(password, row.passwordHash)) return this.reject(c, row, now);
      const proof = await this.proof(row, value, now, await this.identity(c));
      if (!proof) return this.reject(c, row, now);
      const codes = operation === "regenerate" ? controlRecoveryCodes(row.id) : null;
      await c.query(`UPDATE xenia_control.principals SET totp_enabled=$2,totp_secret_encrypted=$3,totp_backup_hashes=$4,
        totp_last_step=$5,totp_failed_attempts=0,totp_locked_until=NULL WHERE id=$1`,
        [row.id, !!codes, codes ? row.encrypted : null, codes?.hashes ?? [], codes ? proof.step : null]);
      return { principal: await this.revoke(c, row, operation === "disable" ? "two_factor_disabled" : "two_factor_codes_regenerated"),
        ...(codes ? { backupCodes: codes.codes } : {}) };
    });
  }
}
