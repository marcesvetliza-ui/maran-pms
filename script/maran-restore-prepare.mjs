import { mkdir, open, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createR2 } from '../server/maran-offsite/r2.mjs';
import { masterKey, TARGET } from '../server/maran-offsite/policy.mjs';
import { readManifest, verifyFile } from '../server/maran-offsite/crypto.mjs';

export const COPY = Object.freeze({ run: '05b557d2-ec40-4c8a-a689-2ab656cec8c3',
  revision: 'a9a3c16a7147a5b99fd59da2d6d6dc396f39d38e', prefix: 'backups/2026-12-10/05b557d2-ec40-4c8a-a689-2ab656cec8c3/',
  encryptedBytes: 14721036, fileCount: 52, tableCount: 281,
  components: [
    { component: 'database', bytes: 14058533, sha256: '09f8ab8f92fb414cc4ec81dbc5838ee29da0b03cfa75df6e52fd6be864dce456' },
    { component: 'files', bytes: 628498, sha256: '790bc1ac2967e8a26ad8e06f4243d1a48f67e5ec383b83eb469a3266e46539af' },
    { component: 'recovery', bytes: 34005, sha256: '1caa241cb6afdb49b18e85ad27377c960b8ee18537ec7afa31e6d1dd609700e0' },
  ] });
const NAMES = { database: 'database.dump.enc', files: 'files.tar.gz.enc', recovery: 'recovery.json.enc' };
const SAFE_ERRORS = new Set(['MASTER_KEY_INVALID','MANIFEST_INVALID','MANIFEST_AUTHENTICATION_FAILED','MANIFEST_IDENTITY_MISMATCH',
  'ENVELOPE_SIZE_INVALID','ENVELOPE_INVALID','ENVELOPE_IDENTITY_MISMATCH','ENVELOPE_AUTHENTICATION_FAILED','ENVELOPE_HASH_MISMATCH',
  'ENVELOPE_TRUNCATED','R2_NETWORK_FAILED','R2_REQUEST_FAILED','R2_LENGTH_MISMATCH','R2_RESPONSE_LIMIT']);
class PreparationError extends Error { constructor(code) { super(code); this.code = code; } }
const stop = code => { throw new PreparationError(code); };
const integer = value => Number.isSafeInteger(value) && value >= 0;
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const iso = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value);
const componentKey = (spec, component) => spec.prefix + NAMES[component];

function validateManifest(manifest, spec) {
  if (manifest.version !== 1 || manifest.system !== 'maran' || manifest.project !== TARGET.project || manifest.environment !== TARGET.environment ||
      manifest.service !== TARGET.service || manifest.bucket !== TARGET.bucket || manifest.run !== spec.run || manifest.revision !== spec.revision ||
      manifest.encryptedBytes !== spec.encryptedBytes || manifest.fileCount !== spec.fileCount || manifest.tableCount !== spec.tableCount ||
      manifest.integrityVerified !== true || manifest.restorationVerified !== false || manifest.automatic !== false ||
      manifest.atomicDatabaseAndFiles !== false || !/^[a-z0-9-]{1,64}$/.test(manifest.keyVersion || '') ||
      !iso(manifest.consistentAt) || !iso(manifest.databaseConsistentAt) ||
      !integer(manifest.fileBytes) || manifest.fileBytes > 128 * 1024 ** 2 ||
      !integer(manifest.databaseBytes) || manifest.databaseBytes > 512 * 1024 ** 2 ||
      Math.floor(manifest.serverVersion / 10000) !== 18 || !Array.isArray(manifest.components) || manifest.components.length !== 3) stop('COPY_METADATA_REJECTED');
  for (const pinned of spec.components) {
    const matches = manifest.components.filter(c => c.component === pinned.component), c = matches[0];
    if (matches.length !== 1 || c.objectKey !== componentKey(spec, pinned.component) || c.bytes !== pinned.bytes || c.sha256 !== pinned.sha256 || !digest(c.sha256)) stop('COPY_COMPONENT_REJECTED');
  }
  if (spec.encryptedBytes > 64 * 1024 ** 2 || manifest.components.reduce((n,c) => n + c.bytes, 0) !== spec.encryptedBytes) stop('COPY_LIMIT_REJECTED');
}
function controlsFor(capsule, manifest) {
  const id = capsule.identity;
  if (capsule.version !== 1 || !id || id.system !== 'maran' || id.project !== TARGET.project || id.bucket !== TARGET.bucket ||
      id.run !== manifest.run || id.keyVersion !== manifest.keyVersion || capsule.consistentAt !== manifest.consistentAt ||
      capsule.databaseConsistentAt !== manifest.databaseConsistentAt) stop('CAPSULE_IDENTITY_REJECTED');
  for (const name of ['HR_BACKUP_KEY','TOTP_ENCRYPTION_KEY','CHANNEX_CREDENTIALS_ENCRYPTION_KEY']) {
    if (typeof capsule.keys?.[name] !== 'string' || capsule.keys[name].length < 32 || capsule.keys[name].length > 4096) stop('RECOVERY_KEYS_REJECTED');
  }
  const hr = masterKey(capsule.keys.HR_BACKUP_KEY); hr.fill(0);
  const tables = capsule.tables;
  if (!Array.isArray(tables) || tables.length !== manifest.tableCount || tables.length > 5000) stop('TABLE_CONTROLS_REJECTED');
  const seenTables = new Set();
  for (const t of tables) {
    if (typeof t.schema !== 'string' || typeof t.name !== 'string' || !t.schema || !t.name ||
        /[\x00-\x1f\x7f]/.test(t.schema+t.name) || t.schema.length > 128 || t.name.length > 128 ||
        t.schema.startsWith('pg_') || t.schema === 'information_schema' || !/^\d{1,20}$/.test(t.rows || '') || seenTables.has(t.schema+'\0'+t.name)) stop('TABLE_CONTROLS_REJECTED');
    seenTables.add(t.schema+'\0'+t.name);
  }
  const catalog = capsule.catalog;
  if (!catalog || !Array.isArray(catalog.entries) || catalog.entries.length > 50000 || catalog.fileCount !== manifest.fileCount || catalog.bytes !== manifest.fileBytes) stop('FILE_CONTROLS_REJECTED');
  const byName = new Map(); let bytes = 0, files = 0;
  const entries = catalog.entries.map(e => {
    if (typeof e.name !== 'string' || !e.name || e.name.length > 512 || path.posix.isAbsolute(e.name) ||
        /[\x00-\x1f\x7f]/.test(e.name) || e.name.split('/').length > 32 || e.name.split('/').some(p => !p || p === '.' || p === '..') ||
        !['file','directory'].includes(e.kind) || !integer(e.bytes) || !integer(e.mode) || e.mode > 0o777 ||
        !Number.isFinite(e.modified) || byName.has(e.name)) stop('FILE_CONTROLS_REJECTED');
    byName.set(e.name,e.kind);
    if (e.kind === 'file') { if (!digest(e.sha256)) stop('FILE_CONTROLS_REJECTED'); bytes += e.bytes; files++; }
    return { name:e.name,kind:e.kind,bytes:e.bytes,mode:e.mode,modified:e.modified,...(e.kind==='file'?{sha256:e.sha256}:{}) };
  });
  for (const e of entries) {
    const parts = e.name.split('/'); parts.pop();
    while (parts.length) { if (byName.get(parts.join('/')) !== 'directory') stop('FILE_CONTROLS_REJECTED'); parts.pop(); }
  }
  if (bytes !== manifest.fileBytes || files !== manifest.fileCount) stop('FILE_CONTROLS_REJECTED');
  for (const component of ['database','files']) {
    const p = capsule.componentProofs?.[component], c = manifest.components.find(c => c.component === component);
    if (!p || p.bytes !== c.bytes || p.sha256 !== c.sha256 || !integer(p.plaintextBytes) || p.plaintextBytes > 64 * 1024 ** 2 || !digest(p.plaintextSha256)) stop('PLAINTEXT_PROOFS_REJECTED');
  }
  return { version:1,kind:'maran-validated-restore-input',run:manifest.run,revision:manifest.revision,
    fileCount:files,fileBytes:bytes,tableCount:tables.length,tables:tables.map(t=>({schema:t.schema,name:t.name,rows:t.rows})),entries,
    consistentAt:manifest.consistentAt,databaseConsistentAt:manifest.databaseConsistentAt,
    database:{bytes:capsule.componentProofs.database.plaintextBytes,sha256:capsule.componentProofs.database.plaintextSha256},
    archive:{bytes:capsule.componentProofs.files.plaintextBytes,sha256:capsule.componentProofs.files.plaintextSha256},
    recoveryKeysValidated:true };
}

// No SQL, extraction or application startup in this process. Only private
// staging is written until every component has passed authentication.
export async function prepareCopy(env, { workdir, fetchImpl = fetch, spec = COPY, synthetic = false } = {}) {
  const report = { kind:'maran-restore-preparation',run:spec.run,phase:'guards',requests:0,writesToR2:0,
    masterKeyMatchesManifest:false,allComponentsAuthenticated:false,recoveryKeysValidated:false,success:false };
  let key, created = false; const signal = AbortSignal.timeout(180000);
  try {
    if (synthetic) { if (env.MARAN_RESTORE_SYNTHETIC !== 'invented-data-only' || fetchImpl === fetch) stop('SYNTHETIC_TRANSPORT_REQUIRED'); }
    else if (env.MARAN_RESTORE_AUTHORIZATION !== 'maran-isolated-restore-20261210' || env.GITHUB_RUN_ATTEMPT !== '1' ||
        env.GITHUB_REF !== 'refs/heads/test/maran-offsite-live-check-20261209') stop('RESTORE_AUTHORIZATION_REQUIRED');
    if (['DATABASE_URL','PGHOST','PGDATABASE','RAILWAY_TOKEN'].some(k => env[k])) stop('PRODUCTION_ENVIRONMENT_REJECTED');
    if (!path.isAbsolute(workdir || '') || path.basename(workdir) !== 'maran-restore-check-20261210' ||
        await realpath(path.dirname(workdir)) !== path.dirname(workdir)) stop('PRIVATE_DIRECTORY_REJECTED');
    key = masterKey(env.MARAN_BACKUP_ENCRYPTION_KEY);
    await mkdir(workdir,{mode:0o700}); created = true;
    const encrypted = path.join(workdir,'encrypted'), validated = path.join(workdir,'validated');
    await mkdir(encrypted,{mode:0o700}); await mkdir(validated,{mode:0o700});
    const allowed = new Set(['manifest.json',...Object.values(NAMES)].map(n=>'/'+TARGET.bucket+'/'+spec.prefix+n));
    const guard = async (url, options) => {
      if (options.method !== 'GET' || url.origin !== TARGET.endpoint || !allowed.has(url.pathname) || url.search || ++report.requests > 4) stop('READ_OPERATION_REJECTED');
      return fetchImpl(url,options);
    };
    const r2 = createR2({accessKeyId:env.MARAN_R2_ACCESS_KEY_ID,secretAccessKey:env.MARAN_R2_SECRET_ACCESS_KEY},signal,guard);
    report.phase = 'manifest';
    const manifest = readManifest(await r2.getManifest(spec.prefix+'manifest.json'),key);
    report.masterKeyMatchesManifest = true; validateManifest(manifest,spec);
    report.phase = 'recovery_capsule';
    const recovery = manifest.components.find(c=>c.component==='recovery'), recoveryPath = path.join(encrypted,'recovery.enc');
    await r2.getFile(recovery.objectKey,recoveryPath,recovery.bytes);
    const chunks = []; let length = 0;
    await verifyFile(recoveryPath,key,{...recovery,run:spec.run,keyVersion:manifest.keyVersion},1024**2,signal,part=>{
      length += part.length; if (length > 1024**2) stop('CAPSULE_LIMIT_REJECTED'); chunks.push(Buffer.from(part));
    });
    const clear = Buffer.concat(chunks); let capsule;
    try { capsule = JSON.parse(clear.toString('utf8')); } finally { clear.fill(0); for (const c of chunks) c.fill(0); }
    const controls = controlsFor(capsule,manifest); report.recoveryKeysValidated = true;
    for (const component of ['database','files']) {
      report.phase = component;
      const c = manifest.components.find(c=>c.component===component), enc = path.join(encrypted,component+'.enc');
      await r2.getFile(c.objectKey,enc,c.bytes);
      const out = await open(path.join(validated,component==='database'?'database.dump':'files.tar.gz'),'wx',0o600);
      try {
        await verifyFile(enc,key,{...c,...capsule.componentProofs[component],run:spec.run,keyVersion:manifest.keyVersion},64*1024**2,signal,async part=>{
          let offset=0; while(offset<part.length){ const r=await out.write(part,offset,part.length-offset); if(!r.bytesWritten)stop('PRIVATE_WRITE_FAILED'); offset+=r.bytesWritten; }
        }); await out.sync();
      } finally { await out.close(); }
    }
    // Keys stay in this process only; SQL receives counts/hashes, never keys.
    for (const k of Object.keys(capsule.keys)) capsule.keys[k]=''; capsule = undefined;
    await writeFile(path.join(validated,'controls.json'),JSON.stringify(controls),{flag:'wx',mode:0o600});
    await rm(encrypted,{recursive:true,force:true});
    Object.assign(report,{success:true,phase:'complete',allComponentsAuthenticated:true,tableCount:controls.tableCount,fileCount:controls.fileCount,
      encryptedBytes:manifest.encryptedBytes,consistentAt:manifest.consistentAt,restorationVerified:false});
  } catch(error) { report.error = error instanceof PreparationError || SAFE_ERRORS.has(error?.code) ? error.code : 'RESTORE_PREPARATION_FAILED'; }
  finally { key?.fill(0); if(created&&!report.success) await rm(workdir,{recursive:true,force:true}).catch(()=>{}); }
  return report;
}

async function main() {
  const parent=process.env.RUNNER_TEMP;
  const report=await prepareCopy(process.env,{workdir:parent?path.join(parent,'maran-restore-check-20261210'):''});
  await writeFile('maran-restore-download-result.json',JSON.stringify(report,null,2)+'\n',{mode:0o600});
  console.log(JSON.stringify(report,null,2));if(!report.success)process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){main().catch(()=>{console.error('SAFE_REPORT_WRITE_FAILED');process.exitCode=1;});}
