import { createHash } from "node:crypto";
import type pg from "pg";
import model from "./core-model-20261219.json";
import { GROUP_ASSIGNMENT_SCHEMA_SQL } from '../groupAssignmentSchema';
import { GROUP_PAYMENT_REQUEST_SCHEMA_SQL } from '../groupPaymentRequestSchema';
import { RESERVATION_PAYMENT_REQUEST_SCHEMA_SQL } from '../reservationPaymentRequest';
import { BILLING_OPERATION_SCHEMA_SQL } from '../billing/operationJournal';
import { CASH_CARD_RECTIFICATIONS_SQL } from '../billing/cashCardRectifications';

type Executor = Pick<pg.PoolClient, "query">;
const RUNTIME_SQL = `DO $$ DECLARE first_value bigint; BEGIN
  IF to_regclass('public.reservation_short_code_seq') IS NULL THEN
    CREATE SEQUENCE public.reservation_short_code_seq;
    SELECT COALESCE(MAX(SUBSTRING(reservation_code FROM '^RES-([0-9]{1,18})$')::bigint),0)+1
      INTO first_value FROM public.reservations;
    PERFORM setval('public.reservation_short_code_seq',first_value,false);
  END IF;
END $$;
${GROUP_ASSIGNMENT_SCHEMA_SQL}
${GROUP_PAYMENT_REQUEST_SCHEMA_SQL}
${RESERVATION_PAYMENT_REQUEST_SCHEMA_SQL}
${BILLING_OPERATION_SCHEMA_SQL}
${CASH_CARD_RECTIFICATIONS_SQL};`;
const runtimeDigest = createHash('sha256').update(RUNTIME_SQL).digest('hex');
const runtimeObjects = ['reservation_short_code_seq','group_assignment_releases','group_personal_advance_origins',
  'group_account_operations','payments_request_id_unique','billing_operations','billing_operations_owner_idx','cash_card_rectifications'];
const digest = createHash("sha256").update(JSON.stringify(model)).update(RUNTIME_SQL).digest("hex");
const identifier = (value: string) => {
  if (!/^[a-z][a-z0-9_]*$/.test(value)) throw Error("Identificador de migración inválido.");
  return '"' + value + '"';
};

/** Common reservation references use a sequence outside Drizzle's model export.
 * Initialize once without renaming imported references or resetting a live counter. */
export async function prepareCoreModelRuntime(connection: Executor) {
  await connection.query(`CREATE TABLE IF NOT EXISTS xenia_pms.common_runtime_schema(
    version integer PRIMARY KEY,digest text NOT NULL)`);
  const previous = (await connection.query('SELECT digest FROM xenia_pms.common_runtime_schema WHERE version=1')).rows[0];
  if (previous) {
    if (previous.digest !== runtimeDigest) throw Error('El arranque del núcleo común requiere una migración explícita.');
    await assertCoreRuntime(connection);
    return;
  }
  await connection.query(RUNTIME_SQL);
  await assertCoreRuntime(connection);
  await connection.query('INSERT INTO xenia_pms.common_runtime_schema(version,digest) VALUES(1,$1)', [runtimeDigest]);
}

async function assertCoreRuntime(connection: Executor) {
  const missing = (await connection.query(`SELECT name FROM unnest($1::text[]) AS name
    WHERE to_regclass('public.'||name) IS NULL`, [runtimeObjects])).rows;
  if (missing.length) throw Error('Falta una dependencia del núcleo común: '+missing[0].name);
}

export async function assertCoreModelRuntime(connection: Executor) {
  const row = (await connection.query('SELECT digest FROM xenia_pms.common_runtime_schema WHERE version=1')).rows[0];
  if (row?.digest !== runtimeDigest) throw Error('La preparación del núcleo común no coincide con esta versión.');
  await assertCoreRuntime(connection);
}

/** Validates physical columns, rather than trusting a migration marker alone. */
export async function assertCoreModelColumns(connection: Executor) {
  await assertCoreModelRuntime(connection);
  for (const { table, column, definition } of model.addedColumns) {
    const row = (await connection.query(`SELECT format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull AS required
      FROM pg_attribute a WHERE a.attrelid=to_regclass($1) AND a.attname=$2 AND a.attnum>0 AND NOT a.attisdropped`,
    ["public." + table, column])).rows[0];
    const type = definition.split(/\s+(?:DEFAULT|NOT NULL)/)[0]
      .replace(/^varchar$/, "character varying").replace(/^timestamp$/, "timestamp without time zone");
    if (!row || row.type !== type || row.required !== definition.includes("NOT NULL"))
      throw Error("El catálogo no coincide con la actualización del modelo: " + table + "." + column);
  }
  const relocation = (await connection.query(`SELECT count(*)::int AS n FROM pg_constraint
    WHERE conrelid=to_regclass('public.reservation_relocations') AND contype='p'
      AND pg_get_constraintdef(oid)='PRIMARY KEY (operation_id)'`)).rows[0];
  if (relocation.n !== 1) throw Error("Falta la clave de idempotencia de reubicaciones.");
  for (const { table, column } of model.nullableColumns) {
    const row = (await connection.query(`SELECT is_nullable FROM information_schema.columns
      WHERE table_schema='public' AND table_name=$1 AND column_name=$2`, [table, column])).rows[0];
    if (row?.is_nullable !== "YES") throw Error("La encuesta requiere su migración explícita.");
  }
}

/** Initial installation digest remains immutable. A verified, versioned journal
 * authorizes this one known transition; no arbitrary schema hash is accepted. */
export async function assertCoreModelUpgrade(connection: Executor, sourceDigest: string, targetDigest: string) {
  if (sourceDigest !== model.sourceDigest || targetDigest !== model.targetDigest)
    throw Error("No hay una transición del modelo aprobada para esta instalación; prepará una migración explícita.");
  const exists = (await connection.query("SELECT to_regclass('xenia_pms.core_model_upgrades') AS present")).rows[0].present;
  if (!exists) throw Error("La actualización del modelo todavía no fue aplicada.");
  const row = (await connection.query(`SELECT source_digest,target_digest,migration_digest
    FROM xenia_pms.core_model_upgrades WHERE version=$1`, [model.version])).rows[0];
  if (!row || row.source_digest !== sourceDigest || row.target_digest !== targetDigest || row.migration_digest !== digest)
    throw Error("El registro de actualización del modelo no coincide.");
  await assertCoreModelColumns(connection);
}

/** Caller holds setup's transaction lock and has checked binding/recovery state.
 * No business seeds, historical repairs, user/permission changes or provider calls. */
export async function applyCoreModelUpgrade(connection: Executor, sourceDigest: string, targetDigest: string) {
  if (sourceDigest !== model.sourceDigest || targetDigest !== model.targetDigest)
    throw Error("Transición de esquema desconocida; se conservaron los datos.");
  await connection.query(`CREATE TABLE IF NOT EXISTS xenia_pms.core_model_upgrades(
    version text PRIMARY KEY,source_digest text NOT NULL,target_digest text NOT NULL,
    migration_digest text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())`);
  const previous = (await connection.query("SELECT 1 FROM xenia_pms.core_model_upgrades WHERE version=$1", [model.version])).rowCount;
  if (previous) {
    await assertCoreModelUpgrade(connection, sourceDigest, targetDigest);
    return { applied: false, version: model.version };
  }
  for (const table of model.createdTables)
    await connection.query(table.sql.replace("CREATE TABLE ", "CREATE TABLE IF NOT EXISTS public."));
  for (const { table, column, definition } of model.addedColumns)
    await connection.query(`ALTER TABLE public.${identifier(table)} ADD COLUMN IF NOT EXISTS ${identifier(column)} ${definition}`);
  for (const { table, column } of model.nullableColumns)
    await connection.query(`ALTER TABLE public.${identifier(table)} ALTER COLUMN ${identifier(column)} DROP NOT NULL`);
  await prepareCoreModelRuntime(connection);
  await assertCoreModelColumns(connection);
  await connection.query(`INSERT INTO xenia_pms.core_model_upgrades(version,source_digest,target_digest,migration_digest)
    VALUES($1,$2,$3,$4)`, [model.version, sourceDigest, targetDigest, digest]);
  return { applied: true, version: model.version };
}

export const coreModelUpgrade = Object.freeze({
  version: model.version, sourceDigest: model.sourceDigest, targetDigest: model.targetDigest,
  addedColumns: model.addedColumns.length, nullableColumns: model.nullableColumns.length,
  createdTables: model.createdTables.length,
});
