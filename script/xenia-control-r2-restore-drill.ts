import { randomBytes, createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, writeFile, readFile, rm, lstat } from "node:fs/promises";
import { join, basename } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { configuredRecoveryKey, readEncryptedArchive, postgres } from "../server/xenia-backup/io";
import { downloadOffsiteArchive, readOffsiteConfig, type OffsiteConfig } from "../server/xenia-backup/offsite";
import { readCentralArchive, restoreCentralRecovery } from "../server/xenia-control/recovery";
import type { ControlConfig } from "../server/xenia-control/config";

const PRODUCT_REVISION = "04c58427d484a8d48de59148f49c1fe9e57dd6e1";
const MAGIC = Buffer.from("XENIA-CONTROL-RECOVERY-1\n");
const sha = (v: string | Buffer) => createHash("sha256").update(v).digest("hex");
const execute = promisify(execFile);
const TABLES = ["audit", "customer_schema_migrations", "memberships", "offsite_backups", "offsite_schema", "operations_signals", "organization_administrators", "organization_people", "organizations", "pms_grants", "pms_installations", "pms_leases", "pms_recovery_points", "principals", "properties", "recovery_schema", "recovery_state", "sessions", "supervision_signals"].sort();
const TRANSIENT = new Set(["sessions", "pms_leases", "pms_grants", "recovery_state"]);
const CHANGED = new Set(["audit", "principals", "organization_people", "pms_installations", "properties", "pms_recovery_points", "recovery_state"]);
export class DrillError extends Error { constructor(readonly code: string) { super(code); } }
function check(ok: unknown, code: string): asserts ok { if (!ok) throw new DrillError(code); }
export type Reference = { installationId: string; runtimeId: string; objectKey: string; digest: string; bytes: number; revision: string; origin: string };
export function validateReference(r: Reference, prefix: string) {
  check(/^[a-f0-9-]{36}$/.test(r.installationId) && /^[a-f0-9-]{36}$/.test(r.runtimeId), "invalid_identity");
  check(/^[a-f0-9]{64}$/.test(r.digest) && /^[a-f0-9]{40}$/.test(r.revision), "invalid_digest_or_revision");
  check(Number.isSafeInteger(r.bytes) && r.bytes > 64 && r.bytes <= 16 * 1024 * 1024, "invalid_archive_size");
  check(/^[-a-zA-Z0-9_]{1,60}$/.test(prefix) && r.objectKey.startsWith(prefix + "/control/" + r.installationId + "/") && r.objectKey.endsWith(".enc") && !r.objectKey.includes("..") && !/[\r\n\0]/.test(r.objectKey), "invalid_object_reference");
}
/** PostgreSQL COPY may render the same timestamptz using a different server zone. Keep every microsecond. */
export function timestampInstant(value: string) {
  if (["\\N", "infinity", "-infinity"].includes(value)) return value;
  const m = value.match(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?([+-])(\d{2})(?::?(\d{2}))?$/);
  check(m, "unsupported_timestamp_representation");
  const milliseconds = Date.parse(m[1] + "T" + m[2] + m[4] + m[5] + ":" + (m[6] || "00"));
  check(Number.isSafeInteger(milliseconds), "invalid_timestamp_representation");
  return (BigInt(milliseconds) * 1000n + BigInt((m[3] || "").padEnd(6, "0"))).toString();
}
/** Compare COPY data, retaining duplicates/columns and timestamp precision, independently of row order. */
export function copyManifest(sql: string, timestampColumns: Record<string, Set<string>> = {}) {
  const tables: Record<string, { columns: string; rows: number; digest: string }> = {};
  const sequences: string[] = [];
  const lines = sql.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(/^COPY xenia_control\.(?:"([a-z_]+)"|([a-z_]+)) \((.*)\) FROM stdin;$/);
    if (match) {
      const name = match[1] || match[2], data: string[] = [];
      check(TABLES.includes(name) && !tables[name], "unexpected_copy_table");
      const names = match[3].split(",").map(s => s.trim().replace(/^"|"$/g, ""));
      while (++i < lines.length && lines[i] !== "\\.") {
        const cells = lines[i].split("\t"); check(cells.length === names.length, "invalid_copy_columns");
        data.push(cells.map((v, column) => timestampColumns[name]?.has(names[column]) ? timestampInstant(v) : v).join("\t"));
      }
      check(i < lines.length, "incomplete_copy_payload");
      tables[name] = { columns: match[3], rows: data.length, digest: sha(JSON.stringify(data.sort())) };
    } else if (lines[i].startsWith("SELECT pg_catalog.setval(")) sequences.push(lines[i]);
  }
  return { tables, sequences: sequences.sort() };
}
export function compareCopyManifests(original: ReturnType<typeof copyManifest>, restored: ReturnType<typeof copyManifest>) {
  check(JSON.stringify(original.sequences) === JSON.stringify(restored.sequences), "sequence_values_changed");
  for (const name of TABLES) {
    const a = original.tables[name], b = restored.tables[name];
    check(b, "restored_table_data_missing");
    if (TRANSIENT.has(name)) check((a?.rows || 0) === 0 && b.rows === 0, "transient_access_restored");
    else if (!a || JSON.stringify(a) !== JSON.stringify(b)) throw Object.assign(new DrillError("restored_data_differs"), { table: name, sourceRows: a?.rows, restoredRows: b.rows, sameColumns: a?.columns === b.columns, samePayload: a?.digest === b.digest });
  }
  check(Object.keys(restored.tables).length === TABLES.length, "restored_catalog_changed");
  return sha(JSON.stringify(TABLES.map(name => [name, restored.tables[name]])));
}

export type ApplicationReviewContext = {
  options: { config: ControlConfig; archive: string; key: Buffer; filesRoot: string; revision: string; pgBin: string };
  rawUrl: string; root: string; socket: string; runtimeId: string;
  owner: { username: string; name: string; password: string };
};
export async function runRestoreDrill(o: { storage: OffsiteConfig; key: Buffer; reference: Reference; pgBin: string; tempParent?: string; progress?: (stage: string) => void;
  applicationReview?: (context: ApplicationReviewContext) => Promise<Record<string, unknown>> }): Promise<Record<string, unknown>> {
  validateReference(o.reference, o.storage.prefix);
  check(o.key.length === 32, "invalid_recovery_key");
  const root = await mkdtemp(join(o.tempParent || tmpdir(), "xenia-r2-restore-"));
  let started = false, proof: Record<string, unknown> | undefined, stage = "download", failure: unknown;
  const data = join(root, "pgdata"), socket = join(root, "socket"), files = join(root, "files");
  const childEnv = { PATH: process.env.PATH, LANG: "C.UTF-8", LC_ALL: "C.UTF-8", TZ: "UTC", ...(process.env.LD_LIBRARY_PATH ? { LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH } : {}) };
  const run = (command: string, args: string[]) => execute(join(o.pgBin, command), args, { env: childEnv, timeout: 90000, maxBuffer: 262144 });
  const clients: pg.Client[] = [];
  const connect = async (url: string) => {
    const c = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5000, query_timeout: 15000, statement_timeout: 12000 });
    c.on("error", () => {}); await c.connect(); clients.push(c); return c;
  };
  const mark = (s: string) => { stage = s; o.progress?.(s); };
  try {
    await mkdir(socket, { mode: 0o700 }); await mkdir(files, { mode: 0o700 });
    const provisional = join(root, "provisional.enc"), archive = join(root, "verified.enc");
    const s3 = new S3Client({ endpoint: o.storage.endpoint, region: o.storage.region, forcePathStyle: true, credentials: { accessKeyId: o.storage.accessKeyId, secretAccessKey: o.storage.secretAccessKey }, maxAttempts: 2, responseChecksumValidation: "WHEN_REQUIRED" });
    let encrypted: Buffer;
    try {
      const response = await s3.send(new GetObjectCommand({ Bucket: o.storage.bucket, Key: o.reference.objectKey }), { abortSignal: AbortSignal.timeout(15000) });
      check(response.Body && response.ContentLength === o.reference.bytes, "remote_size_mismatch");
      const chunks: Buffer[] = []; let n = 0;
      try { for await (const chunk of response.Body as AsyncIterable<Uint8Array>) { const b = Buffer.from(chunk); n += b.length; check(n <= o.reference.bytes, "remote_size_mismatch"); chunks.push(b); } }
      finally { (response.Body as any).destroy?.(); }
      encrypted = Buffer.concat(chunks); check(n === o.reference.bytes && sha(encrypted) === o.reference.digest, "remote_digest_mismatch");
    } finally { s3.destroy(); }
    await writeFile(provisional, encrypted!, { flag: "wx", mode: 0o600 }); encrypted!.fill(0);
    const decoded = await readEncryptedArchive(provisional, o.key, MAGIC);
    let identity: any;
    try { identity = JSON.parse(decoded.plain.toString("utf8")); } finally { decoded.plain.fill(0); }
    check(identity.centralId === o.reference.installationId && identity.sourceRuntimeId === o.reference.runtimeId && identity.revision === o.reference.revision && identity.origin === o.reference.origin, "archive_identity_mismatch");
    check(Array.isArray(identity.propertyKeys) && identity.propertyKeys.length > 0 && identity.propertyKeys.every((k: unknown) => typeof k === "string" && /^[a-z][a-z0-9_-]{0,39}$/.test(k)) && new Set(identity.propertyKeys).size === identity.propertyKeys.length, "invalid_property_keys");
    const local = (name: string) => "postgresql://xenia_r2_drill@localhost/" + name + "?host=" + encodeURIComponent(socket) + "&port=56493";
    const rawUrl = local("raw_archive"), reviewUrl = local("review_archive");
    const config: ControlConfig = { controlUrl: reviewUrl, propertyUrls: Object.fromEntries(identity.propertyKeys.map((k: string, i: number) => [k, local("unbound_property_" + i)])), sessionSecret: randomBytes(40).toString("hex"), origin: o.reference.origin, port: 4186, demo: false, production: true };
    const downloaded = await downloadOffsiteArchive({ profile: { kind: "control", config }, storage: o.storage, installationId: o.reference.installationId, objectKey: o.reference.objectKey, expectedDigest: o.reference.digest, output: archive, key: o.key, filesRoot: files, revision: o.reference.revision, pgBin: o.pgBin });
    check(downloaded.status === "downloaded" && downloaded.archiveBytes === o.reference.bytes, "authenticated_download_failed");
    const opts = { config, archive, key: o.key, filesRoot: files, revision: o.reference.revision, pgBin: o.pgBin };
    const { bundle, archiveDigest } = await readCentralArchive(opts);
    check(bundle.sourceRuntimeId === o.reference.runtimeId && archiveDigest === o.reference.digest, "authenticated_identity_mismatch");
    mark("authenticated_download_verified");
    await run("initdb", ["-D", data, "-U", "xenia_r2_drill", "--auth-local=trust", "--auth-host=reject", "--no-locale", "--encoding=UTF8", "--no-instructions"]);
    started = true;
    await run("pg_ctl", ["-D", data, "-l", join(root, "postgres.log"), "-o", "-k " + socket + " -p 56493 -c listen_addresses='' -c unix_socket_permissions=0700 -c max_connections=12 -c shared_buffers=16MB -c log_statement=none", "-w", "-t", "20", "start"]);
    const admin = await connect(local("postgres"));
    const server = (await admin.query("SELECT current_setting('server_version_num')::int AS n,current_setting('listen_addresses') AS listen")).rows[0];
    check(Math.floor(Number(server.n) / 10000) === 18 && server.listen === "", "temporary_postgres_not_isolated");
    await admin.query("CREATE DATABASE raw_archive"); await admin.query("CREATE DATABASE review_archive");
    mark("isolated_postgres_ready");
    const dump = join(root, "database.dump");
    await writeFile(dump, Buffer.from(bundle.database.data, "base64"), { flag: "wx", mode: 0o600 });
    await postgres("pg_restore", rawUrl, ["--no-password", "--no-owner", "--no-acl", "--exit-on-error", "--single-transaction", dump], o.pgBin);
    const raw = await connect(rawUrl);
    const tables = (await raw.query("SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='xenia_control' AND c.relkind IN ('r','p') ORDER BY c.relname")).rows.map(r => r.relname);
    check(JSON.stringify(tables) === JSON.stringify(TABLES), "restored_catalog_changed");
    const extras = (await raw.query("SELECT (SELECT count(*) FROM pg_foreign_server)::int AS foreign_servers,(SELECT count(*) FROM pg_subscription)::int AS subscriptions,(SELECT count(*) FROM pg_extension WHERE extname<>'plpgsql')::int AS extensions,(SELECT count(*) FROM pg_constraint WHERE NOT convalidated)::int AS invalid_constraints,(SELECT count(*) FROM pg_index WHERE NOT indisvalid)::int AS invalid_indexes")).rows[0];
    check(Object.values(extras).every(v => Number(v) === 0), "unexpected_database_objects");
    const originalSql = join(root, "original.sql"), roundDump = join(root, "roundtrip.dump"), restoredSql = join(root, "restored.sql");
    await run("pg_restore", ["--data-only", "--file=" + originalSql, dump]);
    await postgres("pg_dump", rawUrl, ["--format=custom", "--data-only", "--no-password", "--no-owner", "--no-acl", "--file=" + roundDump], o.pgBin);
    await run("pg_restore", ["--data-only", "--file=" + restoredSql, roundDump]);
    const timestampColumns: Record<string, Set<string>> = {};
    for (const r of (await raw.query("SELECT c.relname,a.attname FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_type t ON t.oid=a.atttypid WHERE n.nspname='xenia_control' AND a.attnum>0 AND NOT a.attisdropped AND t.typname='timestamptz'")).rows) (timestampColumns[r.relname] ||= new Set()).add(r.attname);
    const original = copyManifest(await readFile(originalSql, "utf8"), timestampColumns), roundtrip = copyManifest(await readFile(restoredSql, "utf8"), timestampColumns);
    const dataFingerprint = compareCopyManifests(original, roundtrip);
    const digestRows = async (c: pg.Client, name: string) => {
      check(TABLES.includes(name), "unexpected_table");
      const value = (await c.query('SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),\'[]\'::jsonb)::text AS value FROM xenia_control."' + name + '" t')).rows[0].value;
      return sha(value);
    };
    const before: Record<string, string> = {};
    for (const name of TABLES.filter(n => !CHANGED.has(n))) before[name] = await digestRows(raw, name);
    mark("raw_snapshot_data_verified");
    const owner = { username: "recovery.drill." + randomBytes(8).toString("hex"), name: "Revisión aislada de recuperación", password: randomBytes(32).toString("base64url") };
    const prepared = await restoreCentralRecovery(opts, owner);
    check(prepared.state === "restored" && prepared.reviewRequired, "recovery_not_fenced");
    const review = await connect(reviewUrl);
    const state = (await review.query("SELECT * FROM xenia_control.recovery_state WHERE singleton")).rows[0];
    check(state.state === "restored" && state.review_required && state.control_id === o.reference.installationId && state.source_runtime_id === o.reference.runtimeId && state.runtime_id !== o.reference.runtimeId && state.maintenance_pid === null, "recovery_identity_or_fence_failed");
    for (const name of Object.keys(before)) check(before[name] === await digestRows(review, name), "retained_data_changed");
    const oldIds = (await raw.query("SELECT id FROM xenia_control.principals")).rows.map(r => r.id);
    const oldActive = Number((await review.query("SELECT count(*)::int AS n FROM xenia_control.principals WHERE id=ANY($1::uuid[]) AND active", [oldIds])).rows[0].n);
    const active = Number((await review.query("SELECT count(*)::int AS n FROM xenia_control.principals WHERE active")).rows[0].n);
    const enabled = Number((await review.query("SELECT count(*)::int AS n FROM xenia_control.pms_installations WHERE enabled OR verified_revision IS NOT NULL OR active_runtime_id IS NOT NULL")).rows[0].n);
    const openProperties = Number((await review.query("SELECT count(*)::int AS n FROM xenia_control.properties WHERE status<>'provisioning'")).rows[0].n);
    check(oldActive === 0 && active === 1 && enabled === 0 && openProperties === 0, "restored_access_not_disabled");
    for (const name of TRANSIENT) if (name !== "recovery_state") check(Number((await review.query('SELECT count(*)::int AS n FROM xenia_control."' + name + '"')).rows[0].n) === 0, "transient_access_restored");
    let fenced = false;
    try { await review.query("BEGIN"); await review.query("UPDATE xenia_control.principals SET active=active"); }
    catch (error) { fenced = (error as any).code === "55000"; }
    finally { await review.query("ROLLBACK"); }
    check(fenced, "recovery_write_fence_failed");
    mark("recovery_fence_verified");
    proof = { status: "central_r2_restore_verified", installationId: bundle.centralId, pointId: bundle.backupId, sourceRuntimeId: bundle.sourceRuntimeId, archiveSha256: archiveDigest, archiveBytes: o.reference.bytes, productRevision: o.reference.revision, postgresMajor: 18, tables: tables.length, retainedTables: TABLES.length - TRANSIENT.size, transientTablesEmpty: TRANSIENT.size, dumpDataRoundtripMatches: true, dataFingerprint, retainedDataHashesMatch: true, constraintsValid: true, recoveryState: state.state, reviewRequired: true, oldAccountsDisabled: true, pmsConnectionsDisabled: true, writeFenceVerified: true, sourceDatabaseConnected: false, storageWrites: 0, applicationVerified: false, nativeSnapshotRestored: false };
    if (o.applicationReview) {
      mark("isolated_application_review");
      const application = await o.applicationReview({ options: opts, rawUrl, root, socket, runtimeId: state.runtime_id, owner });
      check(application.applicationVerified === true, "application_review_incomplete");
      const { writeFenceVerified, recoveryState, reviewRequired, ...restoredData } = proof;
      proof = { ...restoredData, recoveryPreparationState: recoveryState, recoveryPreparationReviewRequired: reviewRequired,
        recoveryPreparationFenceVerified: writeFenceVerified, ...application, status: "central_r2_functional_restore_verified" };
    }
  } catch (error) { failure = error instanceof DrillError ? error : new DrillError("recovery_step_failed"); }
  finally {
    await Promise.all(clients.map(c => c.end().catch(() => {})));
    try { if (started && await lstat(join(data, "postmaster.pid")).then(() => true, () => false)) await run("pg_ctl", ["-D", data, "-m", "fast", "-w", "-t", "10", "stop"]); }
    catch { failure = new DrillError("temporary_postgres_cleanup_failed"); }
    try { await rm(root, { recursive: true, force: true }); } catch { failure = new DrillError("temporary_files_cleanup_failed"); }
  }
  if (failure) { Object.assign(failure as object, { stage }); throw failure; }
  const removed = await lstat(root).then(() => false, e => e.code === "ENOENT");
  check(proof && removed, "temporary_cleanup_not_verified");
  return { ...proof, temporaryPostgresRemoved: true, temporaryFilesRemoved: true };
}

async function main() {
  process.umask(0o077);
  check(process.env.NODE_ENV === "production" && process.env.XENIA_R2_DRILL_CONFIRM === "ISOLATED_R2_REVIEW_ONLY", "review_confirmation_required");
  check([process.env.XENIA_R2_DRILL_SERVICE_ID, process.env.XENIA_R2_DRILL_PROJECT_ID, process.env.XENIA_R2_DRILL_ENVIRONMENT_ID].every(v => /^[a-f0-9-]{36}$/.test(v || "")) && process.env.RAILWAY_SERVICE_ID === process.env.XENIA_R2_DRILL_SERVICE_ID && process.env.RAILWAY_PROJECT_ID === process.env.XENIA_R2_DRILL_PROJECT_ID && process.env.RAILWAY_ENVIRONMENT_ID === process.env.XENIA_R2_DRILL_ENVIRONMENT_ID && /^xenia-control-r2-recovery-\d{8}$/.test(process.env.RAILWAY_SERVICE_NAME || ""), "wrong_review_service");
  for (const name of ["DATABASE_URL", "XENIA_CONTROL_DATABASE_URL", "XENIA_PROPERTY_DATABASES", "XENIA_CONTROL_SESSION_SECRET", "XENIA_INITIAL_ADMIN_PASSWORD", "RAILWAY_TOKEN", "RAILWAY_API_TOKEN"]) check(!process.env[name], "source_credentials_supplied");
  const storage = readOffsiteConfig(); check(storage && process.env.XENIA_BACKUP_PROFILE === "control" && storage.bucket === "xenia-control-backups", "wrong_storage_configuration");
  const endpoint = new URL(storage.endpoint); check(endpoint.protocol === "https:" && /^[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/.test(endpoint.hostname), "wrong_r2_endpoint");
  const key = await configuredRecoveryKey();
  for (const name of ["XENIA_BACKUP_ACCESS_KEY_ID", "XENIA_BACKUP_SECRET_ACCESS_KEY", "XENIA_BACKUP_ENCRYPTION_KEY"]) delete process.env[name];
  try {
    return await runRestoreDrill({ storage, key, pgBin: "/usr/lib/postgresql/18/bin", reference: { installationId: process.env.XENIA_R2_DRILL_CONTROL_ID || "", runtimeId: process.env.XENIA_R2_DRILL_SOURCE_RUNTIME || "", objectKey: process.env.XENIA_R2_DRILL_OBJECT_KEY || "", digest: process.env.XENIA_R2_DRILL_SHA256 || "", bytes: Number(process.env.XENIA_R2_DRILL_BYTES), revision: PRODUCT_REVISION, origin: "https://app.xeniapms.com" }, progress: stage => console.log(JSON.stringify({ status: "central_r2_restore_progress", stage })) });
  } finally { key.fill(0); }
}
if (process.argv[1] && ["xenia-control-r2-restore-drill.ts", "xenia-r2-drill.mjs"].includes(basename(process.argv[1])) && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(result => console.log(JSON.stringify(result))).catch(error => { console.error(JSON.stringify({ status: "central_r2_restore_failed", code: error instanceof DrillError ? error.code : "configuration_or_runtime_error", ...(error.stage ? { stage: error.stage } : {}) })); process.exitCode = 1; });
}
