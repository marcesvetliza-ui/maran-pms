import { createHash } from "node:crypto";
import type pg from "pg";
export type BackupSchema = "xenia_control" | "xenia_pms";
export function journalTable(schema: BackupSchema) {
  if (!["xenia_control", "xenia_pms"].includes(schema))
    throw Error("Perfil de respaldos inválido.");
  return schema + ".offsite_backups";
}
export async function prepareOffsiteJournal(
  c: Pick<pg.PoolClient, "query">,
  schema: BackupSchema,
) {
  const table = journalTable(schema),
    sql = `CREATE TABLE ${table}(
   run_id uuid PRIMARY KEY,slot text NOT NULL,destination_digest text NOT NULL,runtime_id uuid NOT NULL,key_id text NOT NULL,
   status text NOT NULL CHECK(status IN ('running','verified','failed','expired')),object_key text NOT NULL,
   archive_digest text,archive_bytes bigint,started_at timestamptz NOT NULL,verified_at timestamptz,finished_at timestamptz,failure_code text);
   CREATE INDEX ON ${table}(slot,destination_digest,runtime_id);
 `,
    digest = createHash("sha256").update(sql).digest("hex");
  await c.query(
    `CREATE TABLE IF NOT EXISTS ${schema}.offsite_schema(version integer PRIMARY KEY,digest text NOT NULL)`,
  );
  const old = (
    await c.query(`SELECT digest FROM ${schema}.offsite_schema WHERE version=1`)
  ).rows[0];
  if (old) {
    if (old.digest !== digest)
      throw Error("El registro de respaldos requiere una migración explícita.");
  } else {
    await c.query(sql);
    await c.query(
      `INSERT INTO ${schema}.offsite_schema(version,digest) VALUES(1,$1)`,
      [digest],
    );
  }
  const migration = `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS source_revision text, ADD COLUMN IF NOT EXISTS security_key_id text;`;
  const nextDigest = createHash("sha256").update(migration).digest("hex");
  const next = (await c.query(`SELECT digest FROM ${schema}.offsite_schema WHERE version=2`)).rows[0];
  if (next) {
    if (next.digest !== nextDigest) throw Error("La migración de identidad de respaldos no coincide.");
    return;
  }
  await c.query(migration);
  await c.query(
    `INSERT INTO ${schema}.offsite_schema(version,digest) VALUES(2,$1)`,
    [nextDigest],
  );
}
export async function offsiteStatus(
  c: Pick<pg.PoolClient, "query">,
  schema: BackupSchema,
  runtimeId: string,
  now = new Date(),
) {
  const rows = (
    await c.query(
      `SELECT status,archive_bytes,started_at,verified_at,failure_code FROM ${journalTable(schema)}
   WHERE runtime_id=$1 ORDER BY started_at DESC LIMIT 30`,
      [runtimeId],
    )
  ).rows;
  const last = rows[0],
    verified = rows.find((r) => r.verified_at && r.status === "verified");
  const state = !last
    ? "unverified"
    : last.status === "failed"
      ? "error"
      : last.status === "running"
        ? now.getTime() - new Date(last.started_at).getTime() > 30 * 60 * 1000
          ? "error"
          : "running"
        : !verified
          ? "unverified"
          : now.getTime() - new Date(verified.verified_at).getTime() >
              18 * 60 * 60 * 1000
            ? "stale"
            : last.failure_code === "retention_failed"
              ? "warning"
              : "healthy";
  return {
    state,
    lastAttemptAt: last?.started_at ?? null,
    lastVerifiedAt: verified?.verified_at ?? null,
    archiveBytes: verified ? Number(verified.archive_bytes) : null,
    failureCode: last?.failure_code ?? null,
  };
}
