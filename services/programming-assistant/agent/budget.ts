import type pg from 'pg';
import { randomUUID } from 'node:crypto';
import { CHAT_LOCK, SupportPaused } from '../chat-store';
import type { AgentBudget, Usage } from './metered-client';

/** Extra per-attempt ceiling. Daily reservations remain in ChatStore. */
export class PersistentAgentBudget implements AgentBudget {
  constructor(readonly pool: pg.Pool, readonly installationId: string, readonly mode: 'live' | 'fixture' = 'live') {}
  private async transaction<T>(work: (db: pg.PoolClient) => Promise<T>) {
    const db = await this.pool.connect();
    try { await db.query('BEGIN'); await db.query('SELECT pg_advisory_xact_lock($1)', [CHAT_LOCK]);
      const result = await work(db); await db.query('COMMIT'); return result;
    } catch (e) { await db.query('ROLLBACK'); throw e; } finally { db.release(); }
  }
  async initialize() {
    await this.transaction(async db => {
      await db.query(`CREATE TABLE IF NOT EXISTS support_sdk_identity(id boolean PRIMARY KEY DEFAULT true CHECK(id),installation text NOT NULL,mode text NOT NULL);
        ALTER TABLE support_sdk_identity ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'live';
        CREATE TABLE IF NOT EXISTS support_sdk_attempts(id uuid PRIMARY KEY,installation text NOT NULL,case_id uuid NOT NULL,limit_micros bigint NOT NULL);
        CREATE TABLE IF NOT EXISTS support_sdk_calls(id uuid PRIMARY KEY,attempt uuid NOT NULL REFERENCES support_sdk_attempts(id),reserved_micros bigint NOT NULL,actual_micros bigint,status text NOT NULL,provider_id text,created_at timestamptz NOT NULL DEFAULT now());`);
      await db.query('INSERT INTO support_sdk_identity(id,installation,mode) VALUES(true,$1,$2) ON CONFLICT DO NOTHING', [this.installationId, this.mode]);
      const row = (await db.query('SELECT installation,mode FROM support_sdk_identity WHERE id=true')).rows[0];
      if (row.installation !== this.installationId || row.mode !== this.mode) throw Error('La base de soporte ya pertenece a otra instalación o modo.');
    });
  }
  async reserve(installation: string, _candidate: string, caseId: string, attemptId: string, limit: number, input: number, output: number) {
    if (installation !== this.installationId || !Number.isSafeInteger(limit) || limit < 1 || limit > 500000 ||
        ![input, output].every(n => Number.isSafeInteger(n) && n >= 1) || input > 100000 || output > 4200)
      throw new SupportPaused('configuration', 'La reserva no corresponde a esta instalación o excede el límite.');
    const amount = (Math.ceil(input * 1.1) + 1024) * 5 + output * 10;
    return this.transaction(async db => {
      // Both ledgers use the same provider-call ID. Only verified provider usage
      // or an audited reviewer reconciliation can settle the canonical daily row.
      // Follow that result atomically before deciding whether another call fits;
      // restarts and date changes alone never release unknown reservations.
      await db.query(`UPDATE support_sdk_calls sdk SET status='settled',actual_micros=daily.actual_micros,provider_id=coalesce(daily.provider_id,sdk.provider_id)
        FROM support_provider_calls daily WHERE sdk.id=daily.id AND (sdk.status='unknown' OR (sdk.status='reserved' AND sdk.created_at<now()-interval '6 minutes'))
        AND daily.status='settled' AND daily.actual_micros IS NOT NULL`);
      const unknown = (await db.query("SELECT 1 FROM support_sdk_calls WHERE status='unknown' OR (status='reserved' AND created_at<now()-interval '6 minutes') LIMIT 1")).rowCount;
      if (unknown) throw new SupportPaused('unreconciled', 'Hay consumo pendiente de verificar.');
      await db.query('INSERT INTO support_sdk_attempts(id,installation,case_id,limit_micros) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [attemptId, installation, caseId, limit]);
      const previous = (await db.query('SELECT * FROM support_sdk_attempts WHERE id=$1', [attemptId])).rows[0];
      if (previous.installation !== installation || previous.case_id !== caseId || Number(previous.limit_micros) !== limit)
        throw new SupportPaused('configuration', 'El intento cambió de identidad o límite.');
      const used = Number((await db.query("SELECT coalesce(sum(CASE WHEN status='settled' THEN actual_micros WHEN status IN ('reserved','unknown') THEN reserved_micros ELSE 0 END),0) AS used FROM support_sdk_calls WHERE attempt=$1", [attemptId])).rows[0].used);
      if (used + amount > limit) throw new SupportPaused('attempt_budget', 'Se alcanzó el presupuesto de esta respuesta. El caso quedó guardado.');
      const id = randomUUID();
      await db.query("INSERT INTO support_sdk_calls(id,attempt,reserved_micros,status) VALUES($1,$2,$3,'reserved')", [id, attemptId, amount]);
      return id;
    });
  }
  async cancel(id: string) { await this.pool.query("UPDATE support_sdk_calls SET status='cancelled' WHERE id=$1 AND status='reserved'", [id]); }
  async unknown(id: string) { await this.pool.query("UPDATE support_sdk_calls SET status='unknown' WHERE id=$1 AND status='reserved'", [id]); }
  async settle(id: string, usage: Usage, providerId: string) {
    if (![usage.input, usage.output, usage.cached].every(n => Number.isSafeInteger(n) && n >= 0) || usage.cached > usage.input)
      throw new SupportPaused('unreconciled', 'El consumo informado no es válido.');
    const amount = usage.input * 5 + usage.output * 10;
    const row = await this.pool.query("UPDATE support_sdk_calls SET actual_micros=$2,provider_id=$3,status=CASE WHEN $2<=reserved_micros THEN 'settled' ELSE 'unknown' END WHERE id=$1 AND status='reserved' RETURNING status", [id, amount, providerId]);
    if (row.rows[0]?.status !== 'settled') throw new SupportPaused('unreconciled', 'El consumo requiere conciliación.');
  }
}
