import { fork } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';
import { downloadVerified } from '../backup/offsite';
import { unseal, restoreReview, sha256 } from '../backup/archive';
import { readConfig, BackupError, type Identity } from '../backup/config';
import { LabError, check, openLab, cleanEnv, hash } from './lab';

export const REVISION = '755a427e94672c54cf542a078a742466c36b7866';
function instant(value: string) {
  if (['\\N', 'infinity', '-infinity'].includes(value)) return value;
  const m = value.match(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?([+-])(\d{2})(?::?(\d{2}))?$/);
  check(m, 'unsupported_timestamp'); const n = Date.parse(m[1] + 'T' + m[2] + m[4] + m[5] + ':' + (m[6] || '00'));
  check(Number.isSafeInteger(n), 'invalid_timestamp'); return (BigInt(n) * 1000n + BigInt((m[3] || '').padEnd(6, '0'))).toString();
}
export function copyProof(sql: string, timestampColumns: Record<string, Set<string>>, holdOutbox = false) {
  const result: Record<string, { count: number; columns: string; digest: string }> = {}, lines = sql.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^COPY public\.(?:"([a-z_]+)"|([a-z_]+)) \((.*)\) FROM stdin;$/); if (!m) continue;
    const name = m[1] || m[2], columns = m[3].split(',').map(n => n.trim().replace(/^"|"$/g, '')), rows = [];
    check(!result[name], 'duplicate_dump_table');
    while (++i < lines.length && lines[i] !== '\\.') {
      const cells = lines[i].split('\t'); check(cells.length === columns.length, 'dump_columns_invalid');
      if (holdOutbox && name === 'support_alerts' && ['pending','sending','disabled'].includes(cells[columns.indexOf('delivery')])) {
        check(columns.includes('lease_until'), 'alert_columns_invalid');
        cells[columns.indexOf('delivery')] = 'held_recovery'; cells[columns.indexOf('lease_until')] = '\\N';
      }
      rows.push(cells.map((v, j) => timestampColumns[name]?.has(columns[j]) ? instant(v) : v).join('\t'));
    }
    check(i < lines.length, 'dump_data_incomplete'); result[name] = { count: rows.length, columns: m[3], digest: hash(JSON.stringify(rows.sort())) };
  }
  return result;
}
async function runWorker(path: string, input: unknown) {
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const child = fork(path, ['--isolated-assistant-worker'], { env: cleanEnv(), stdio: ['ignore', 'pipe', 'pipe', 'ipc'], execArgv: [] });
    let message: any, bytes = 0;
    const timeout = setTimeout(() => child.kill('SIGKILL'), 120000);
    for (const stream of [child.stdout, child.stderr]) stream?.on('data', b => { bytes += b.length; if (bytes > 32768) child.kill('SIGKILL'); });
    child.on('message', m => { message = m; });
    child.on('error', () => { clearTimeout(timeout); reject(new LabError('worker_unavailable')); });
    child.on('close', code => { clearTimeout(timeout); if (code === 0 && message?.ok && message.proof?.applicationVerified === true) resolve(message.proof);
      else reject(new LabError(typeof message?.code === 'string' && /^[a-z_]{1,64}$/.test(message.code) ? message.code : 'worker_failed')); });
    child.send(input);
  });
}
export async function runIsolated(o: { encrypted: Buffer; key: Buffer; identity: Identity; bin: string; worker?: string; tempParent?: string; progress?: (stage: string) => void; expectedCaseId?: string; expectedCaseRevision?: string; expectedFailedCaseId?: string; expectedFailedCaseRevision?: string }) {
  const { manifest, dump } = unseal(o.encrypted, o.key, o.identity); o.progress?.('archive_authenticated');
  const lab = await openLab(o.bin, o.tempParent);
  let pool: pg.Pool | undefined, proof: Record<string, unknown>;
  try {
    const url = await lab.database('assistant_review');
    const restore = await restoreReview({ encrypted: o.encrypted, key: o.key, identity: o.identity, targetUrl: url, confirmation: 'ISOLATED_REVIEW_ONLY', pgBin: o.bin });
    pool = new pg.Pool({ connectionString: url, max: 2 });
    const meta = (await pool.query("SELECT (SELECT count(*) FROM pg_foreign_server)::int AS foreign_servers,(SELECT count(*) FROM pg_subscription)::int AS subscriptions,(SELECT count(*) FROM pg_extension WHERE extname<>'plpgsql')::int AS extensions,(SELECT count(*) FROM pg_constraint WHERE NOT convalidated)::int AS invalid_constraints")).rows[0];
    check(Object.values(meta).every(n => n === 0), 'restored_database_objects_invalid');
    const original = join(lab.root, 'original.dump'), a = join(lab.root, 'original.sql'), round = join(lab.root, 'round.dump'), b = join(lab.root, 'round.sql');
    await writeFile(original, dump, { flag: 'wx', mode: 0o600 });
    await lab.run('pg_restore', ['--data-only', '--file=' + a, original]);
    const pgEnv = { ...cleanEnv(), PGHOST: lab.socket, PGPORT: '56499', PGUSER: 'recovery_lab', PGDATABASE: 'assistant_review', PGPASSFILE: '/dev/null', PGSERVICEFILE: '/dev/null' };
    const { command } = await import('./lab');
    await command(join(o.bin, 'pg_dump'), ['--format=custom', '--data-only', '--no-owner', '--no-privileges', '--exclude-table=public.support_recovery_hold', '--file=' + round], pgEnv);
    await lab.run('pg_restore', ['--data-only', '--file=' + b, round]);
    const columns: Record<string, Set<string>> = {};
    for (const r of (await pool.query("SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public' AND data_type='timestamp with time zone'")).rows) (columns[r.table_name] ||= new Set()).add(r.column_name);
    const before = copyProof(await readFile(a, 'utf8'), columns, true), after = copyProof(await readFile(b, 'utf8'), columns);
    check(Object.keys(before).sort().join(',') === manifest.tables.join(','), 'restored_catalog_mismatch');
    // Only the documented outbox hold and timestamp rendering are normalized.
    for (const name of manifest.tables) check(JSON.stringify(before[name]) === JSON.stringify(after[name]), 'restored_data_mismatch');
    await pool.end(); pool = undefined; o.progress?.('technical_restore_verified');
    const app = await runWorker(o.worker || fileURLToPath(new URL('./worker.mjs', import.meta.url)), { root: lab.root, socket: lab.socket, url, tables: manifest.tables, pointId: manifest.pointId, expectedCaseId:o.expectedCaseId, expectedCaseRevision:o.expectedCaseRevision, expectedFailedCaseId:o.expectedFailedCaseId, expectedFailedCaseRevision:o.expectedFailedCaseRevision });
    proof = { status: 'assistant_remote_functional_restore_verified', pointId: manifest.pointId, archiveSha256: sha256(o.encrypted), archiveBytes: o.encrypted.length,
      productRevision: REVISION, postgresMajor: 18, tables: manifest.tables.length, dumpDataRoundtripMatches: true, retainedDataFingerprint: hash(JSON.stringify(before)),
      heldAlerts: restore.heldAlerts, constraintsValid: true, sourceDatabaseConnected: false, storageWrites: 0, nativeSnapshotRestored: false, ...app };
  } finally { try { await pool?.end(); await lab.close(); } finally { dump.fill(0); } }
  return { ...proof!, temporaryPostgresRemoved: true, temporaryFilesRemoved: true };
}
export const ENSAYO_INSTALLATION='ensayo_d779ecbfb47045e3999f102b1e3d7c98';
export const ENSAYO_OBJECT='assistant/ensayo_d779ecbfb47045e3999f102b1e3d7c98/archives/2026-12-20T18-f68804ab-d478-4cb0-a795-6b9df431d866.xab';
export const ENSAYO_CASE='4d3782f1-65dd-4839-a348-06459279a913';
export function labEnabled(env:NodeJS.ProcessEnv,now=Date.now()) {
  if(env.RECOVERY_LAB_ENABLED===undefined||env.RECOVERY_LAB_ENABLED==='false')return false;
  check(env.RECOVERY_LAB_ENABLED==='true','activation_flag_invalid');
  check(env.NODE_ENV==='production'&&env.RECOVERY_LAB_CONFIRM==='ISOLATED_CURRENT_ENSAYO_RESTORE_20261220'&&
    env.RAILWAY_PROJECT_ID==='04d6392e-514a-4a35-963e-1322c0671eb7'&&env.RAILWAY_ENVIRONMENT_ID==='4d702160-f43b-4fb4-b47d-d5531cfae523'&&
    env.RAILWAY_SERVICE_ID==='9461d72b-39f5-4745-a91b-1297170a0dc9'&&env.RECOVERY_LAB_SERVICE_ID===env.RAILWAY_SERVICE_ID&&
    env.RAILWAY_SERVICE_NAME==='xenia-assistant-functional-recovery-20261218','platform_guard_failed');
  const deadline=Date.parse(env.RECOVERY_LAB_ACCESS_VALID_UNTIL||'');check(deadline>now&&deadline-now<=2*3600000,'activation_expired');
  check(!Object.entries(env).some(([k,v])=>v&&(/^(DATABASE_URL|ASSISTANT_DATABASE_URL|SESSION_SECRET|OPENAI_|AI_INTEGRATIONS_|RESEND_|SUPPORT_SHARED_SECRET|XENIA_PMS_|XENIA_CONTROL_|RAILWAY.*TOKEN)/.test(k))),'source_credentials_rejected');
  check(env.NODE_TLS_REJECT_UNAUTHORIZED!=='0','tls_required');
  return true;
}
async function main() {
  if(!labEnabled(process.env))return {status:'ensayo_assistant_recovery_disabled'};
  const config=readConfig({...process.env,XENIA_ASSISTANT_BACKUP_ENABLED:'true'});check(config,'storage_config_missing');
  check(config.id.installation===ENSAYO_INSTALLATION&&config.id.mode==='live'&&config.id.revision===REVISION&&
    config.storage.bucket==='xenia-ensayo-assistant-backups-apu4yj'&&config.storage.endpoint==='https://t3.storageapi.dev'&&!config.databaseUrl,'storage_identity_rejected');
  check(process.env.RECOVERY_LAB_OBJECT_KEY===ENSAYO_OBJECT,'object_key_rejected');
  let encrypted:Buffer|undefined;
  try {
    encrypted=await downloadVerified(config,ENSAYO_OBJECT);
    for(const name of ['XENIA_ASSISTANT_BACKUP_ACCESS_KEY_ID','XENIA_ASSISTANT_BACKUP_SECRET_ACCESS_KEY','XENIA_ASSISTANT_BACKUP_ENCRYPTION_KEY'])delete process.env[name];
    const proof=await runIsolated({encrypted,key:config.key,identity:config.id,bin:process.env.RECOVERY_LAB_PG_BIN||'/usr/lib/postgresql/18/bin',expectedCaseId:ENSAYO_CASE,expectedCaseRevision:'946bf87b1e18f73adc645fc908a53622d4bf3580',expectedFailedCaseId:'8ed60845-3d7d-40e4-8571-4f04ba8a4e78',expectedFailedCaseRevision:'946bf87b1e18f73adc645fc908a53622d4bf3580',
      progress:stage=>console.log(JSON.stringify({status:'ensayo_assistant_recovery_progress',stage}))});
    check(proof.recoveredHistoryReadable===true&&proof.recoveredConversationId===ENSAYO_CASE&&proof.budgetConfigurationPreserved===true&&proof.failedHistoryPreserved===true&&proof.usageLedgerPreserved===true,'recovered_history_not_verified');
    return {...proof,status:'ensayo_assistant_functional_restore_verified',installation:ENSAYO_INSTALLATION,objectKey:ENSAYO_OBJECT};
  } finally {
    encrypted?.fill(0);config.key.fill(0);
    for(const name of ['XENIA_ASSISTANT_BACKUP_ACCESS_KEY_ID','XENIA_ASSISTANT_BACKUP_SECRET_ACCESS_KEY','XENIA_ASSISTANT_BACKUP_ENCRYPTION_KEY'])delete process.env[name];
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().then(r => console.log(JSON.stringify(r))).catch(e => {
  console.log(JSON.stringify({ status: 'ensayo_assistant_functional_recovery_failed', code: e instanceof LabError || e instanceof BackupError ? e.code : 'unclassified_failure' })); process.exitCode = 1;
});
