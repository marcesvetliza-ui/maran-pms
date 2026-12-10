import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { mkdtemp, rm, lstat } from 'node:fs/promises';
import path from 'node:path';
import { TARGET, LIMITS, readConfig, safeError, fail, dayInArgentina } from './policy.mjs';
import { encryptFile, verifyFile, sealManifest, readManifest, publicComponent } from './crypto.mjs';
import { createR2 } from './r2.mjs';
import { versionOf, inventory, compareInventory, archiveFiles, compareTar, verifyDatabaseCatalog, requireDisk, dumpDatabase, databaseEnvironment } from './source.mjs';
import { readState, startAttempt, finishAttempt } from './state.mjs';
import { SCHEDULE, AUTOMATIC_LIMITS, scheduleConfig, requireScheduledSlot, checkAutomaticSource } from './schedule-policy.mjs';

const ADVISORY_LOCK = '7242829023247851';
const PHASES = new Set(['prepare','database_dump','database_catalog','files_archive','recovery_capsule','upload_components','publish_manifest','complete']);
let active = false;
function clientFor(config) {
  return new pg.Client({ connectionString: config.databaseUrl, application_name: 'maran-offsite-read-only',
    connectionTimeoutMillis: 10000, query_timeout: 20000,
    options: '-c default_transaction_read_only=on -c lock_timeout=5000 -c statement_timeout=15000 -c idle_in_transaction_session_timeout=600000' });
}
async function inspect(client, tools, signal) {
  const version = (await client.query('SHOW server_version_num')).rows[0].server_version_num;
  if (Math.floor(Number(version) / 10000) !== 18) fail('PG_SERVER_VERSION_REJECTED');
  const dumpVersion = await versionOf(path.join(tools.pgBin, 'pg_dump'), signal, { LD_LIBRARY_PATH: tools.pgLib });
  await versionOf(path.join(tools.pgBin, 'pg_restore'), signal, { LD_LIBRARY_PATH: tools.pgLib });
  const db = (await client.query('SELECT pg_database_size(current_database())::text AS bytes')).rows[0];
  const databaseBytes = Number(db.bytes);
  if (!Number.isSafeInteger(databaseBytes) || databaseBytes <= 0 || databaseBytes > LIMITS.database) fail('DATABASE_LIMIT_EXCEEDED');
  return { serverVersion: Number(version), dumpVersion, databaseBytes };
}
function context(env, dependencies = {}, requestLimit = LIMITS.requests) {
  const config = readConfig(env);
  try { databaseEnvironment(config.databaseUrl); } catch (error) { config.key.fill(0); throw error; }
  const signal = AbortSignal.timeout(LIMITS.durationMs);
  return { config, signal, tools: dependencies.tools || TARGET,
    r2: createR2(config.credentials, signal, dependencies.fetchImpl, requestLimit),
    client: (dependencies.clientFactory || clientFor)(config),
    temporaryRoot: dependencies.temporaryRoot || '/tmp' };
}
export async function checkReady(env, dependencies) {
  if (active) return { ok: false, error: 'BACKUP_ALREADY_RUNNING', automatic: false, restorationVerified: false };
  active = true;
  let ctx, locked = false;
  try {
    ctx = context(env, dependencies); ctx.client.on('error', () => {});
    await ctx.client.connect();
    locked = (await ctx.client.query('SELECT pg_try_advisory_lock($1::bigint) AS locked', [ADVISORY_LOCK])).rows[0].locked;
    if (!locked) fail('BACKUP_ALREADY_RUNNING');
    const attempts = (await readState(ctx.tools.files)).filter(row => row.day === dayInArgentina()).length;
    if (attempts >= LIMITS.attemptsPerDay) fail('DAILY_ATTEMPT_LIMIT');
    const source = await inspect(ctx.client, ctx.tools, ctx.signal);
    const files = await inventory(ctx.tools.files, ctx.signal, false);
    const usage = await ctx.r2.usage();
    const estimatedBytes = source.databaseBytes * 2 + files.bytes + LIMITS.capsule;
    if (estimatedBytes > LIMITS.total || usage.bytes + estimatedBytes > LIMITS.bucket) fail('BUCKET_CAPACITY_INSUFFICIENT');
    const disk = await requireDisk(ctx.temporaryRoot, source.databaseBytes, files.bytes);
    return { ok: true, automatic: false, ...source, files: { bytes: files.bytes, count: files.fileCount },
      bucketBytes: usage.bytes, estimatedBytes, temporaryRequired: disk.required, requests: ctx.r2.requests,
      restorationVerified: false };
  } catch (error) { return { ok: false, error: safeError(error), automatic: false, restorationVerified: false }; }
  finally {
    if (locked) await ctx?.client.query('SELECT pg_advisory_unlock($1::bigint)', [ADVISORY_LOCK]).catch(() => {});
    ctx?.config.key.fill(0); await ctx?.client.end().catch(() => {}); active = false;
  }
}
async function tableCounts(client, signal) {
  const tables = (await client.query(`SELECT n.nspname AS schema, c.relname AS name
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE c.relkind IN ('r','p','m') AND c.relispopulated AND n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema'
    ORDER BY n.nspname,c.relname`)).rows;
  if (tables.length > 5000) fail('TABLE_COUNT_LIMIT');
  const quote = s => '"' + s.replaceAll('"', '""') + '"';
  for (const table of tables) {
    signal.throwIfAborted();
    table.rows = (await client.query(`SELECT count(*)::text AS count FROM ${quote(table.schema)}.${quote(table.name)}`)).rows[0].count;
  }
  return tables;
}
export async function capture(env, dependencies, scheduledSlot) {
  if (active) return { state: 'failed', error: 'BACKUP_ALREADY_RUNNING', restorationVerified: false };
  active = true;
  const automatic = scheduledSlot !== undefined, copyLimits = automatic ? AUTOMATIC_LIMITS : LIMITS;
  const now = dependencies?.now ? dependencies.now() : new Date();
  const report = { id: randomUUID(), startedAt: now.toISOString(), state: 'started', automatic,
    ...(automatic ? {scheduledSlot} : {}),
    restorationVerified: false, componentsVerified: 0, requests: 0, phase: 'prepare' };
  let ctx, staging, locked = false, counted = false, transaction = false, runningTask;
  try {
    if(automatic)requireScheduledSlot(env,scheduledSlot,now);
    ctx = context(env, dependencies, copyLimits.requests); const { config, client, tools, signal, r2 } = ctx;
    client.on('error', () => {});
    await client.connect();
    locked = (await client.query('SELECT pg_try_advisory_lock($1::bigint) AS locked', [ADVISORY_LOCK])).rows[0].locked;
    if (!locked) fail('BACKUP_ALREADY_RUNNING');
    const root = await lstat(tools.files);
    if (!root.isDirectory() || root.isSymbolicLink()) fail('FILES_ROOT_INVALID');
    await startAttempt(report.id, new Date(report.startedAt), tools.files, scheduledSlot); counted = true;
    const source = await inspect(client, tools, signal);
    const usage = await r2.usage();
    const filesStartedAt = new Date().toISOString();
    const catalog = await inventory(tools.files, signal);
    if(automatic)checkAutomaticSource(source.databaseBytes,catalog.bytes);
    const estimatedBytes = source.databaseBytes * 2 + catalog.bytes + copyLimits.capsule;
    const capacityRequired = automatic ? copyLimits.total + LIMITS.manifest : estimatedBytes;
    if (estimatedBytes > LIMITS.total || usage.bytes + capacityRequired > LIMITS.bucket) fail('BUCKET_CAPACITY_INSUFFICIENT');
    await requireDisk(ctx.temporaryRoot, source.databaseBytes, catalog.bytes);
    staging = await mkdtemp(path.join(ctx.temporaryRoot, 'maran-offsite-'));
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'); transaction = true;
    const snap = (await client.query('SELECT pg_export_snapshot() AS snapshot, transaction_timestamp() AS consistent_at')).rows[0];
    const databaseConsistentAt = new Date(snap.consistent_at).toISOString();
    // The volume has a verified stable capture interval, not a database-wide
    // atomic snapshot. Never estimate recovery loss from upload completion.
    const consistentAt = filesStartedAt;
    const tables = await tableCounts(client, signal);
    const prefix = `backups/${report.startedAt.slice(0, 10)}/${report.id}/`;
    const identity = { system: 'maran', project: TARGET.project, bucket: TARGET.bucket, run: report.id, keyVersion: config.version };
    const proofs = {}, paths = {};
    report.phase = 'database_dump';
    paths.database = path.join(staging, 'database.enc');
    runningTask = dumpDatabase(config, snap.snapshot, signal, tools);
    proofs.database = await encryptFile(runningTask.stream, paths.database, config.key, { ...identity, component: 'database' }, copyLimits.database, signal);
    await runningTask.finish(); runningTask = undefined;
    await client.query('ROLLBACK'); transaction = false;
    // Check the archive's TOC with PG18, without a connection or restoration.
    report.phase = 'database_catalog';
    await verifyDatabaseCatalog(paths.database, (file, onChunk) => verifyFile(file, config.key,
      { ...proofs.database, ...identity, component: 'database' }, copyLimits.database, signal, onChunk), tools, signal);

    report.phase = 'files_archive';
    paths.files = path.join(staging, 'files.enc');
    runningTask = archiveFiles(tools.files, catalog, signal);
    proofs.files = await encryptFile(runningTask.stream, paths.files, config.key, { ...identity, component: 'files' }, copyLimits.files, signal);
    await runningTask.finish(); runningTask = undefined;
    await compareTar(paths.files, (file, onChunk) => verifyFile(file, config.key,
      { ...proofs.files, ...identity, component: 'files' }, copyLimits.files, signal, onChunk), tools.files, signal);
    compareInventory(catalog, await inventory(tools.files, signal, false));
    const filesFinishedAt = new Date().toISOString();
    report.phase = 'recovery_capsule';
    paths.recovery = path.join(staging, 'recovery.enc');
    const capsule = Buffer.from(JSON.stringify({ version: 1, identity, keys: config.recoveryKeys, tables,
      catalog, componentProofs: proofs, consistentAt, databaseConsistentAt, filesStartedAt, filesFinishedAt,
      exclusions: ['.maran-offsite-state/', 'known atomic RRHH temporary files'],
      limitations: ['Database and filesystem do not share an atomic snapshot.', 'Runtime provider credentials and infrastructure must be reprovisioned separately.'] }));
    try {
      proofs.recovery = await encryptFile(Readable.from([capsule]), paths.recovery, config.key,
        { ...identity, component: 'recovery' }, copyLimits.capsule, signal);
    } finally { capsule.fill(0); }
    const names = { database: 'database.dump.enc', files: 'files.tar.gz.enc', recovery: 'recovery.json.enc' };
    const totalBytes = Object.values(proofs).reduce((n, proof) => n + proof.bytes, 0);
    if (totalBytes > copyLimits.total) fail('COPY_LIMIT_EXCEEDED');
    if (usage.bytes + totalBytes + LIMITS.manifest > LIMITS.bucket) fail('BUCKET_CAPACITY_INSUFFICIENT');
    const components = [];
    report.phase = 'upload_components';
    for (const component of ['database', 'files', 'recovery']) {
      signal.throwIfAborted();
      const objectKey = prefix + names[component], proof = proofs[component];
      await r2.putFile(objectKey, paths[component], proof);
      const downloaded = path.join(staging, `${component}.download.enc`);
      try {
        await r2.getFile(objectKey, downloaded, proof.bytes);
        await verifyFile(downloaded, config.key, { ...proof, ...identity, component }, copyLimits[component === 'recovery' ? 'capsule' : component], signal);
      } finally { await rm(downloaded, { force: true }); }
      components.push(publicComponent(component, objectKey, proof)); report.componentsVerified++;
    }
    const manifest = sealManifest({ version: 1, ...identity, revision: config.revision,
      environment: TARGET.environment, service: TARGET.service, consistentAt, databaseConsistentAt, filesStartedAt, filesFinishedAt,
      ...source, fileBytes: catalog.bytes, fileCount: catalog.fileCount, tableCount: tables.length,
      encryptedBytes: totalBytes, components, integrityVerified: true, restorationVerified: false,
      atomicDatabaseAndFiles: false, automatic, ...(automatic ? {scheduledSlot} : {}) }, config.key);
    report.phase = 'publish_manifest';
    await r2.putManifest(prefix + 'manifest.json', manifest);
    const published = await r2.getManifest(prefix + 'manifest.json');
    if (!published.equals(manifest) || readManifest(published, config.key).run !== report.id) fail('MANIFEST_READBACK_FAILED');
    Object.assign(report, { state: 'stored_verified', manifestKey: prefix + 'manifest.json', consistentAt,
      encryptedBytes: totalBytes, fileCount: catalog.fileCount, tableCount: tables.length, phase: 'complete' });
  } catch (error) { report.state = 'failed'; report.error = safeError(error); }
  finally {
    if (runningTask) { runningTask.child.kill('SIGKILL'); await runningTask.done; }
    if (transaction) await ctx?.client.query('ROLLBACK').catch(() => {});
    report.finishedAt = new Date().toISOString(); report.requests = ctx?.r2.requests || 0;
    if (counted) {
      try { await finishAttempt(report, ctx.tools.files); }
      catch { report.error = 'STATE_UPDATE_FAILED'; if (report.state === 'stored_verified') report.state = 'stored_state_unconfirmed'; }
    }
    if (staging) await rm(staging, { recursive: true, force: true }).catch(() => {});
    if (locked) await ctx?.client.query('SELECT pg_advisory_unlock($1::bigint)', [ADVISORY_LOCK]).catch(() => {});
    ctx?.config.key.fill(0); await ctx?.client.end().catch(() => {});
    active = false;
  }
  return report;
}

export async function status(env) {
  const available = env.RAILWAY_PROJECT_ID === TARGET.project && env.RAILWAY_ENVIRONMENT_ID === TARGET.environment && env.RAILWAY_SERVICE_ID === TARGET.service;
  let configured = false, error = null, last = null, attemptsToday = null;
  if (available) {
    try { const cfg = readConfig(env); cfg.key.fill(0); configured = true; } catch (e) { error = safeError(e); }
    try {
      const records = await readState();
      attemptsToday = records.filter(row => row.day === dayInArgentina()).length;
      // Do not forward arbitrary journal properties through a public endpoint.
      const row = records.at(-1);
      if (row) last = Object.fromEntries(['id', 'state', 'startedAt', 'finishedAt', 'consistentAt', 'encryptedBytes', 'componentsVerified', 'error'].filter(k => row[k] !== undefined).map(k => [k, row[k]]));
      if (last && PHASES.has(row.phase)) last.phase = row.phase;
    } catch { error = 'STATE_UNREADABLE'; configured = false; }
  }
  let automatic = false, scheduleError = null;
  if(available)try{automatic=scheduleConfig(env).enabled;}catch(e){scheduleError=safeError(e);}
  return { available, configured, error, active, automatic: automatic && configured, last, attemptsToday, limits: LIMITS,
    schedule:{enabled:automatic&&configured,error:scheduleError,hours:SCHEDULE.hours,zone:SCHEDULE.zone,
      windowMinutes:SCHEDULE.windowMs/60000,automaticLimits:AUTOMATIC_LIMITS} };
}
