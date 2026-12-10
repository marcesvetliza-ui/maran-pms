// Public evidence is an allowlist. Raw Docker/SQL logs never become artifacts.
import { open, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const RUN = '05b557d2-ec40-4c8a-a689-2ab656cec8c3';
const REVISION = 'a9a3c16a7147a5b99fd59da2d6d6dc396f39d38e';
const PHASES = new Set(['guards','files','create_owned_cluster','restore_database','verify_database','complete']);
const ERRORS = new Set([
  'PRODUCTION_ENVIRONMENT_REJECTED','NETWORK_NOT_ISOLATED','INPUT_DIRECTORY_REJECTED',
  'INPUT_SET_REJECTED','INPUT_FILE_REJECTED','CONTROLS_REJECTED','COPY_IDENTITY_REJECTED',
  'TABLE_CONTROLS_REJECTED','FILE_CONTROLS_REJECTED','INPUT_PROOF_REJECTED','INPUT_HASH_MISMATCH',
  'REAL_COPY_SCOPE_REJECTED','RESTORE_MODE_REJECTED','ARCHIVE_READ_REJECTED','ARCHIVE_EXPANSION_LIMIT',
  'ARCHIVE_MEMBER_REJECTED','ARCHIVE_METADATA_MISMATCH','ARCHIVE_SIZE_MISMATCH','ARCHIVE_PATH_REJECTED',
  'ARCHIVE_FILE_REJECTED','FILE_HASH_MISMATCH','ARCHIVE_SET_MISMATCH',
  'RESTORED_FILE_TYPE_REJECTED','RESTORED_FILE_HASH_MISMATCH','POSTGRES_NETWORK_REJECTED',
  'OWNED_CLUSTER_NOT_CONFIRMED','PG_VERSION_REJECTED','ROW_COUNT_MISMATCH',
  'RESTORED_TABLE_SET_MISMATCH','REPLICATION_OBJECT_REJECTED','ISOLATED_RESTORE_FAILED',
  'LOCAL_INITDB_FAILED','LOCAL_PG_CTL_FAILED','LOCAL_PSQL_FAILED','LOCAL_CREATEDB_FAILED','LOCAL_PG_RESTORE_FAILED',
]);
const parse = text => { try { return text.length <= 8192 ? JSON.parse(text) : null; } catch { return null; } };
const number = (n, max) => Number.isSafeInteger(n) && n >= 0 && n <= max;

export function publicReport({ downloadText = '', stdout = '', exitText = '', cleanupText = '' } = {}) {
  const d = parse(downloadText), r = parse(stdout);
  const attempted = /^\d{1,3}\n?$/.test(exitText) && number(Number(exitText),255);
  const accepted = r?.kind === 'maran-isolated-restore' && r.mode === 'real' &&
    (r.run === RUN || (!r.run && r.success === false && r.phase === 'guards'));
  const downloaded = d?.kind === 'maran-restore-preparation' && d.run === RUN &&
    d.success === true && d.phase === 'complete' && d.requests === 4 && d.writesToR2 === 0 &&
    d.masterKeyMatchesManifest === true && d.allComponentsAuthenticated === true &&
    d.recoveryKeysValidated === true && d.tableCount === 281 && d.fileCount === 52 && d.encryptedBytes === 14721036;
  const restored = accepted && r.success === true && r.technicalRestoreVerified === true &&
    r.productionModified === false && r.applicationVerified === false && r.providerKeysProvidedToSql === false &&
    r.originalOwnershipAclsRestored === false && r.localDatabaseOwnerUsed === true &&
    ['ownedClusterVerified','postgresTcpDisabled','tableCountsMatched','fileHashesMatched'].every(k => r[k] === true) &&
    r.tablesChecked === 281 && r.filesChecked === 52 && number(r.constraintsLoaded,1000000) &&
    number(r.unvalidatedConstraints,r.constraintsLoaded) && number(r.elapsedMs,900000) && !r.error && !r.cleanupError;
  const cleaned = cleanupText.trim() === 'complete';
  const success = Boolean(downloaded && attempted && Number(exitText) === 0 && restored && cleaned);
  const out = {
    kind:'maran-real-restore-result',version:1,run:RUN,revision:REVISION,success,
    downloadAuthenticated:Boolean(downloaded),restoreAttempted:attempted,
    technicalRestoreVerified:success,applicationVerified:false,productionModified:false,
    originalOwnershipAclsRestored:false,privateInputsRemoved:cleaned,containerRemoved:cleaned,
    providerKeysProvidedToSql:false,externalWrites:0,
  };
  if (accepted) {
    out.phase = PHASES.has(r.phase) ? r.phase : 'unknown';
    if (number(r.elapsedMs,900000)) out.restoreElapsedMs = r.elapsedMs;
    if (restored) {
      for (const name of ['tablesChecked','filesChecked','constraintsLoaded','unvalidatedConstraints']) out[name] = r[name];
      out.tableCountsMatched = true;out.fileHashesMatched = true;out.postgresTcpDisabled = true;
    }
  }
  if (!success) out.error = !cleaned ? 'PRIVATE_CLEANUP_UNCONFIRMED' : !downloaded ? 'DOWNLOAD_NOT_AUTHENTICATED' :
    !attempted ? 'RESTORE_NOT_ATTEMPTED' : !accepted ? 'PRIVATE_RESULT_REJECTED' :
    ERRORS.has(r.error) ? r.error : 'ISOLATED_RESTORE_NOT_CONFIRMED';
  return out;
}

async function main() {
  const root = process.env.RUNNER_TEMP;
  if (!root || !path.isAbsolute(root)) throw new Error('PRIVATE_REPORT_DIRECTORY_REQUIRED');
  const names = ['maran-restore-private.stdout','maran-restore-private.stderr','maran-restore-private.exit','maran-restore-private.cleanup'];
  const limited = async name => {
    try {
      const handle = await open(name,'r');
      try { if ((await handle.stat()).size > 8192) return ''; return await handle.readFile('utf8'); }
      finally { await handle.close(); }
    } catch { return ''; }
  };
  let result;
  try {
    result = publicReport({ downloadText:await limited('maran-restore-download-result.json'),
      stdout:await limited(path.join(root,names[0])),exitText:await limited(path.join(root,names[2])),
      cleanupText:await limited(path.join(root,names[3])) });
  } finally {
    for (const name of names) await rm(path.join(root,name),{force:true});
  }
  await writeFile('maran-real-restore-result.json',JSON.stringify(result,null,2)+'\n',{mode:0o600});
  console.log(JSON.stringify(result,null,2));if (!result.success) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => { console.error('SAFE_RESTORE_REPORT_FAILED');process.exitCode = 1; });
}
