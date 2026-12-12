import { createHash, createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { open, mkdtemp, writeFile, link, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import pg from "pg";
import { z } from "zod";
import { assertAssistantRecoveryClear } from "../recovery-hold";
import { BackupError, LIMITS, identitySchema, type Identity } from "./config";
import { clientMajor, databaseMajor, connection, customDump, tool } from "./postgres";

const MAGIC = Buffer.from("XENIA-ASSISTANT-BACKUP\x01", "binary");
const required = ["support_cases", "support_runs", "support_chat_images", "support_sdk_identity", "support_chat_settings", "support_usage_days", "support_provider_calls",
  "support_budget_changes", "support_usage_reconciliations", "support_alerts", "support_notification_target",
  "support_sdk_attempts", "support_sdk_calls"];
const allowed = new Set([...required, "official_agent_sessions"]);
export const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const manifestSchema = z.object({
  format: z.literal(1), profile: z.literal("xenia-assistant"), pointId: z.string().uuid(),
  createdAt: z.string().datetime(), identity: identitySchema, serverMajor: z.literal(18), dumpMajor: z.literal(18),
  tables: z.array(z.string()).min(4).max(64), dumpBytes: z.number().int().positive().max(LIMITS.dumpBytes),
  dumpSha256: z.string().regex(/^[a-f0-9]{64}$/), files: z.literal("database-only-v1"),
  activation: z.literal("isolated-review-only"),
}).strict();
export type Manifest = z.infer<typeof manifestSchema>;
export function checkTables(tables: string[]) {
  if (new Set(tables).size !== tables.length || required.some(t => !tables.includes(t)) || tables.some(t => !allowed.has(t)))
    throw new BackupError("ASSISTANT_SCHEMA_MISMATCH");
}
export async function sourceIdentity(pool: pg.Pool, expected: Identity) {
  try { await assertAssistantRecoveryClear(pool); } catch { throw new BackupError("ASSISTANT_RECOVERY_HELD"); }
  const rows = await pool.query(`SELECT n.nspname AS schema,c.relname AS name,c.relkind AS kind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE c.relkind IN ('r','p','v','m','f','S') AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' ORDER BY n.nspname,c.relname`);
  if (rows.rows.some(r => r.schema !== "public" || r.kind !== "r" || !allowed.has(r.name))) throw new BackupError("ASSISTANT_SCHEMA_MISMATCH");
  const tables = rows.rows.map(r => r.name as string); checkTables(tables);
  const extras = await pool.query(`SELECT 1 FROM pg_namespace WHERE nspname NOT IN ('public','pg_catalog','information_schema') AND nspname NOT LIKE 'pg_%'
    UNION ALL SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'
    UNION ALL SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typtype IN ('e','d','r','m') LIMIT 1`);
  if (extras.rowCount) throw new BackupError("ASSISTANT_SCHEMA_MISMATCH");
  const ids = (await pool.query("SELECT installation,mode FROM public.support_sdk_identity")).rows;
  if (ids.length !== 1 || ids[0].installation !== expected.installation || ids[0].mode !== expected.mode)
    throw new BackupError("ASSISTANT_IDENTITY_MISMATCH");
  for (const [table, column] of [["support_sdk_attempts", "installation"], ["official_agent_sessions", "installation"]]) {
    if (tables.includes(table) && (await pool.query(`SELECT 1 FROM public.${table} WHERE ${column}<>$1 LIMIT 1`, [expected.installation])).rowCount)
      throw new BackupError("ASSISTANT_IDENTITY_MISMATCH");
  }
  return tables;
}
function checkKey(key: Buffer) { if (key.length !== 32) throw new BackupError("BACKUP_KEY_CONFIGURATION"); }
export function seal(manifest: Manifest, dump: Buffer, key: Buffer) {
  checkKey(key); const json = Buffer.from(JSON.stringify(manifestSchema.parse(manifest)));
  if (json.length > LIMITS.manifestBytes || dump.length !== manifest.dumpBytes || sha256(dump) !== manifest.dumpSha256)
    throw new BackupError("ARCHIVE_CONTENT_MISMATCH");
  const length = Buffer.alloc(4); length.writeUInt32BE(json.length);
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key, iv); cipher.setAAD(MAGIC);
  return Buffer.concat([MAGIC, iv, cipher.update(Buffer.concat([length, json, dump])), cipher.final(), cipher.getAuthTag()]);
}
export function unseal(encrypted: Buffer, key: Buffer, expected: Identity) {
  checkKey(key);
  if (encrypted.length > LIMITS.archiveBytes || encrypted.length < MAGIC.length + 32 || !encrypted.subarray(0, MAGIC.length).equals(MAGIC))
    throw new BackupError("ARCHIVE_INVALID");
  let plain: Buffer;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, encrypted.subarray(MAGIC.length, MAGIC.length + 12));
    decipher.setAAD(MAGIC); decipher.setAuthTag(encrypted.subarray(-16));
    plain = Buffer.concat([decipher.update(encrypted.subarray(MAGIC.length + 12, -16)), decipher.final()]);
  } catch { throw new BackupError("ARCHIVE_AUTHENTICATION_FAILED"); }
  if (plain.length < 5) throw new BackupError("ARCHIVE_INVALID");
  const length = plain.readUInt32BE();
  if (length > LIMITS.manifestBytes || length + 4 >= plain.length) throw new BackupError("ARCHIVE_INVALID");
  let manifest: Manifest;
  try { manifest = manifestSchema.parse(JSON.parse(plain.subarray(4, 4 + length).toString())); }
  catch { throw new BackupError("ARCHIVE_INVALID"); }
  if (JSON.stringify(manifest.identity) !== JSON.stringify(identitySchema.parse(expected))) throw new BackupError("ARCHIVE_IDENTITY_MISMATCH");
  checkTables(manifest.tables);
  const dump = plain.subarray(4 + length);
  if (dump.length !== manifest.dumpBytes || sha256(dump) !== manifest.dumpSha256 || dump.subarray(0, 5).toString() !== "PGDMP")
    throw new BackupError("ARCHIVE_CONTENT_MISMATCH");
  return { manifest, dump };
}
export async function capture(options: { databaseUrl: string; identity: Identity; key: Buffer; pgBin?: string; now?: Date }) {
  checkKey(options.key); identitySchema.parse(options.identity);
  const pool = connection(options.databaseUrl, true).pool();
  try {
    await databaseMajor(pool); await clientMajor("pg_dump", options.pgBin);
    const tables = await sourceIdentity(pool, options.identity), dump = await customDump(options.databaseUrl, options.pgBin);
    if (JSON.stringify(tables) !== JSON.stringify(await sourceIdentity(pool, options.identity))) throw new BackupError("ASSISTANT_SCHEMA_CHANGED");
    const manifest: Manifest = { format: 1, profile: "xenia-assistant", pointId: randomUUID(),
      createdAt: (options.now || new Date()).toISOString(), identity: options.identity, serverMajor: 18, dumpMajor: 18,
      tables, dumpBytes: dump.length, dumpSha256: sha256(dump), files: "database-only-v1", activation: "isolated-review-only" };
    const encrypted = seal(manifest, dump, options.key);
    unseal(encrypted, options.key, options.identity);
    return { manifest, encrypted, digest: sha256(encrypted) };
  } finally { await pool.end(); }
}
export async function readArchive(path: string) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > LIMITS.archiveBytes) throw new BackupError("ARCHIVE_FILE_INVALID");
    const data = await handle.readFile();
    if (data.length > LIMITS.archiveBytes) throw new BackupError("ARCHIVE_FILE_INVALID");
    return data;
  } finally { await handle.close(); }
}
export async function publishArchive(path: string, encrypted: Buffer) {
  if (encrypted.length > LIMITS.archiveBytes) throw new BackupError("ARCHIVE_FILE_INVALID");
  const base = dirname(resolve(path)), scratch = await mkdtemp(join(base, ".assistant-encrypted-"));
  try {
    const partial = join(scratch, "archive"); await writeFile(partial, encrypted, { flag: "wx", mode: 0o600 });
    const h = await open(partial, "r"); try { await h.sync(); } finally { await h.close(); }
    await link(partial, resolve(path));
    const d = await open(base, "r"); try { await d.sync(); } finally { await d.close(); }
  } finally { await rm(scratch, { recursive: true, force: true }); }
}
export async function restoreReview(options: {
  encrypted: Buffer; key: Buffer; identity: Identity; targetUrl: string; confirmation: string; pgBin?: string;
}) {
  if (options.confirmation !== "ISOLATED_REVIEW_ONLY") throw new BackupError("ISOLATED_CONFIRMATION_REQUIRED");
  const { manifest, dump } = unseal(options.encrypted, options.key, options.identity);
  const target = connection(options.targetUrl, false), pool = target.pool();
  try {
    await databaseMajor(pool); await clientMajor("pg_restore", options.pgBin);
    // Validate the custom archive before the first destination write.
    await tool("pg_restore", ["--list"], { bin: options.pgBin, input: dump, maxBytes: 256 * 1024, timeoutMs: 10000 });
    const objects = await pool.query(`SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'
      UNION ALL SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_%'
      UNION ALL SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_%'
      UNION ALL SELECT 1 FROM pg_namespace WHERE nspname NOT IN ('public','pg_catalog','information_schema') AND nspname NOT LIKE 'pg_%' LIMIT 1`);
    if (objects.rowCount) throw new BackupError("RESTORE_TARGET_NOT_EMPTY");
    // This durable marker survives failed/rolled-back imports and blocks service startup.
    await pool.query(`CREATE TABLE public.support_recovery_hold(id boolean PRIMARY KEY CHECK(id), point_id uuid NOT NULL,
      archive_sha256 text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), outbox_before jsonb NOT NULL DEFAULT '[]',
      activation text NOT NULL CHECK(activation='isolated-review-only'));
      REVOKE ALL ON public.support_recovery_hold FROM PUBLIC`);
    await pool.query("INSERT INTO public.support_recovery_hold(id,point_id,archive_sha256,activation) VALUES(true,$1,$2,'isolated-review-only')",
      [manifest.pointId, sha256(options.encrypted)]);
    await tool("pg_restore", ["--no-password", "--dbname=" + target.env.PGDATABASE, "--no-owner", "--no-privileges", "--no-tablespaces", "--exit-on-error", "--single-transaction"],
      { bin: options.pgBin, env: target.env, input: dump, maxBytes: 64 * 1024, timeoutMs: LIMITS.restoreMs });
    const id = (await pool.query("SELECT installation,mode FROM public.support_sdk_identity")).rows;
    if (id.length !== 1 || id[0].installation !== manifest.identity.installation || id[0].mode !== manifest.identity.mode)
      throw new BackupError("RESTORED_IDENTITY_MISMATCH");
    // Old outbox work stays visible, but is never eligible for the current dispatcher.
    const db = await pool.connect(); let held = 0;
    try {
      await db.query("BEGIN");
      await db.query(`UPDATE public.support_recovery_hold SET outbox_before=coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id',id,'delivery',delivery,'attempts',attempts,'lease_until',lease_until,'next_attempt_at',next_attempt_at))
        FROM public.support_alerts WHERE delivery IN ('pending','sending','disabled')),'[]')`);
      held = (await db.query("UPDATE public.support_alerts SET delivery='held_recovery',lease_until=NULL WHERE delivery IN ('pending','sending','disabled')")).rowCount || 0;
      await db.query("COMMIT");
    } catch (error) { await db.query("ROLLBACK"); throw error; } finally { db.release(); }
    return { status: "restored_review_only" as const, pointId: manifest.pointId, heldAlerts: held, serviceEnabled: false as const };
  } finally { await pool.end(); }
}
