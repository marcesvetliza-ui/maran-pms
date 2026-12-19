import { createHash, randomUUID } from "node:crypto";
import type pg from "pg";
type Connection = Pick<pg.PoolClient, "query">;
export const CENTRAL_RECOVERY_LOCK = 87934256;
const sql = `
 CREATE TABLE xenia_control.recovery_state (
   singleton boolean PRIMARY KEY CHECK(singleton),control_id uuid NOT NULL,runtime_id uuid NOT NULL,
   state text NOT NULL CHECK(state IN ('ready','frozen','restored','retired')),
   point_id uuid,archive_digest text,source_runtime_id uuid,retired_to uuid,maintenance_pid integer,
   review_required boolean NOT NULL DEFAULT false,created_at timestamptz NOT NULL DEFAULT now());
 CREATE FUNCTION xenia_control.require_writable() RETURNS trigger LANGUAGE plpgsql AS $$
 DECLARE current_state text; allowed_pid integer;
 BEGIN
   PERFORM pg_advisory_xact_lock_shared(87934256);
   SELECT state,maintenance_pid INTO current_state,allowed_pid FROM xenia_control.recovery_state WHERE singleton FOR SHARE;
   IF current_state IS DISTINCT FROM 'ready' AND allowed_pid IS DISTINCT FROM pg_backend_pid() THEN
     RAISE EXCEPTION 'Xenia: panel en recuperación; escrituras bloqueadas.' USING ERRCODE='55000';
   END IF;
   RETURN NULL;
 END $$;
`;
export const CENTRAL_RECOVERY_DIGEST = createHash("sha256")
  .update(sql)
  .digest("hex");
export type CentralRecoveryState = {
  control_id: string;
  runtime_id: string;
  state: "ready" | "frozen" | "restored" | "retired";
  point_id: string | null;
  archive_digest: string | null;
  source_runtime_id: string | null;
  retired_to: string | null;
  review_required: boolean;
};
export async function centralRecoveryState(
  connection: Connection,
): Promise<CentralRecoveryState> {
  const row = (
    await connection.query(`SELECT r.*,v.digest FROM xenia_control.recovery_state r CROSS JOIN xenia_control.recovery_schema v
   WHERE r.singleton AND v.version=1`)
  ).rows[0];
  if (!row || row.digest !== CENTRAL_RECOVERY_DIGEST)
    throw Error("Falta preparar el esquema de recuperación del panel central.");
  return row;
}
export async function requireReadyCentral(connection: Connection) {
  const state = await centralRecoveryState(connection);
  if (state.state !== "ready")
    throw Error("El panel central está en mantenimiento por recuperación.");
  return state;
}
export async function prepareCentralRecoverySchema(connection: Connection) {
  await connection.query(
    "CREATE TABLE IF NOT EXISTS xenia_control.recovery_schema(version integer PRIMARY KEY,digest text NOT NULL)",
  );
  const row = (
    await connection.query(
      "SELECT digest FROM xenia_control.recovery_schema WHERE version=1",
    )
  ).rows[0];
  if (row && row.digest !== CENTRAL_RECOVERY_DIGEST)
    throw Error("La recuperación central requiere una migración explícita.");
  if (!row) {
    await connection.query(sql);
    await connection.query(
      "INSERT INTO xenia_control.recovery_state(singleton,control_id,runtime_id,state) VALUES(true,$1,$2,'ready')",
      [randomUUID(), randomUUID()],
    );
    await connection.query(
      "INSERT INTO xenia_control.recovery_schema(version,digest) VALUES(1,$1)",
      [CENTRAL_RECOVERY_DIGEST],
    );
  }
  if ((await centralRecoveryState(connection)).state !== "ready") return;
  const tables = (
    await connection.query(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='xenia_control' AND c.relkind IN ('r','p') AND c.relname NOT IN ('recovery_state','recovery_schema')
   AND NOT EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid=c.oid AND t.tgname='xenia_central_fence')`)
  ).rows;
  for (const t of tables)
    await connection.query(
      'CREATE TRIGGER xenia_central_fence BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON xenia_control."' +
        t.relname.replace(/"/g, '""') +
        '" FOR EACH STATEMENT EXECUTE FUNCTION xenia_control.require_writable()',
    );
}
