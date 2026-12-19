import { createHash, randomUUID } from "node:crypto";
import type pg from "pg";

type Executor = Pick<pg.PoolClient, "query">;
export const RECOVERY_LOCK = 87934254;
// Statement triggers share a transaction lock: freezing waits for writers that
// already started, then rejects subsequent writes, including TRUNCATE. Session
// and ledger writes follow the same fence; only recovery metadata is exempt.
const sql = `
  CREATE TABLE xenia_pms.recovery_state (
    singleton boolean PRIMARY KEY CHECK(singleton),
    runtime_id uuid NOT NULL,
    state text NOT NULL CHECK(state IN ('ready','frozen','restored')),
    point_id uuid, archive_digest text, source_runtime_id uuid,
    frozen_at timestamptz);
  CREATE FUNCTION xenia_pms.require_writable() RETURNS trigger LANGUAGE plpgsql AS $$
  DECLARE current_state text;
  BEGIN
    PERFORM pg_advisory_xact_lock_shared(87934254);
    SELECT state INTO current_state FROM xenia_pms.recovery_state WHERE singleton FOR SHARE;
    IF current_state IS DISTINCT FROM 'ready' THEN
      RAISE EXCEPTION 'Xenia: instalación en recuperación; las escrituras están bloqueadas.' USING ERRCODE='55000';
    END IF;
    RETURN NULL;
  END $$;
`;
export const RECOVERY_SCHEMA_DIGEST = createHash("sha256")
  .update(sql)
  .digest("hex");
export type RecoveryState = {
  runtime_id: string;
  state: "ready" | "frozen" | "restored";
  point_id: string | null;
  archive_digest: string | null;
  source_runtime_id: string | null;
  frozen_at: Date | null;
};

/** Only the explicit setup may add this schema, after binding checks. */
export async function prepareRecoverySchema(connection: Executor) {
  await connection.query(`CREATE TABLE IF NOT EXISTS xenia_pms.recovery_schema(
    version integer PRIMARY KEY,digest text NOT NULL)`);
  const previous = (
    await connection.query(
      "SELECT digest FROM xenia_pms.recovery_schema WHERE version=1",
    )
  ).rows[0];
  if (previous && previous.digest !== RECOVERY_SCHEMA_DIGEST)
    throw Error("El esquema de recuperación requiere una migración explícita.");
  if (!previous) {
    await connection.query(sql);
    await connection.query(
      "INSERT INTO xenia_pms.recovery_state(singleton,runtime_id,state) VALUES(true,$1,'ready')",
      [randomUUID()],
    );
    await connection.query(
      "INSERT INTO xenia_pms.recovery_schema(version,digest) VALUES(1,$1)",
      [RECOVERY_SCHEMA_DIGEST],
    );
  }
  // Include tables added by explicit, compatible preparations as well.
  const tables = (
    await connection.query(`SELECT n.nspname,c.relname FROM pg_class c
    JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p') AND n.nspname IN ('public','xenia_pms')
    AND NOT (n.nspname='xenia_pms' AND c.relname IN ('recovery_state','recovery_schema'))
    AND NOT EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid=c.oid AND t.tgname='xenia_write_fence')`)
  ).rows;
  for (const table of tables) {
    const quote = (s: string) => '"' + s.replace(/"/g, '""') + '"';
    await connection.query(`CREATE TRIGGER xenia_write_fence BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON
      ${quote(table.nspname)}.${quote(table.relname)} FOR EACH STATEMENT EXECUTE FUNCTION xenia_pms.require_writable()`);
  }
}

export async function recoveryState(
  connection: Executor,
): Promise<RecoveryState> {
  const result =
    await connection.query(`SELECT s.*,v.digest FROM xenia_pms.recovery_state s
    CROSS JOIN xenia_pms.recovery_schema v WHERE s.singleton AND v.version=1`);
  const row = result.rows[0];
  if (!row || row.digest !== RECOVERY_SCHEMA_DIGEST)
    throw Error(
      "Falta preparar el control de recuperación de esta instalación.",
    );
  return row;
}

export async function requireReadyInstance(connection: Executor) {
  const state = await recoveryState(connection);
  if (state.state !== "ready")
    throw Error("La instalación está en mantenimiento por recuperación.");
  return state;
}
