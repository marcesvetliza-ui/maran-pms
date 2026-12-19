import { fork } from 'node:child_process';
import { mkdtemp, readFile, writeFile, mkdir, rm, open, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';
import { TARGET, LIMITS, masterKey } from '../../server/maran-offsite/policy.mjs';
import { sign, boundedBody, createR2 } from '../../server/maran-offsite/r2.mjs';
import { parseMonitorIndex } from '../../server/maran-offsite/monitor.mjs';
import { readManifest, verifyFile } from '../../server/maran-offsite/crypto.mjs';
import { openLab, command, cleanEnv, hash, check, LabError } from './lab';
export const PRODUCT_REVISION = '61ba413f91cec443e4afa797bec9d9d43141c55c';
const MANIFEST = /^backups\/\d{4}-\d{2}-\d{2}\/([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})\/manifest\.json$/;
const ident = (s: string) => { check(/^[a-z_][a-z0-9_]*$/.test(s), 'unsafe_identifier'); return '"'+s+'"'; };
export async function downloadLatest(env: NodeJS.ProcessEnv) {
  const root = await mkdtemp(join(tmpdir(),'maran-authenticated-')), key = masterKey(env.MARAN_BACKUP_ENCRYPTION_KEY);
  const credentials = { accessKeyId:env.MARAN_R2_ACCESS_KEY_ID || '', secretAccessKey:env.MARAN_R2_SECRET_ACCESS_KEY || '' };
  check(/^[A-Za-z0-9_-]{16,128}$/.test(credentials.accessKeyId) && /^[-A-Za-z0-9+/=_]{32,128}$/.test(credentials.secretAccessKey), 'storage_credentials_invalid');
  const signal = AbortSignal.timeout(120000); let requests = 0;
  try {
    const r2 = createR2(credentials,signal), list = async (token?: string) => {
      check(++requests<=24,'request_limit');
      const s = sign(credentials,'GET',null,hash(Buffer.alloc(0)),{}, {'list-type':'2','max-keys':'1000',...(token?{'continuation-token':token}:{})});
      const r = await fetch(s.url,{method:'GET',headers:s.headers,redirect:'error',signal}); check(r.status===200,'remote_index_failed');
      return parseMonitorIndex((await boundedBody(r,2*1024**2,signal)).toString('utf8'));
    };
    let latest: { key:string; time:number } | undefined, token: string | undefined, complete = false;
    const seen = new Set();
    for (let n=0;n<20;n++) { const page=await list(token); for(const e of page.entries){if(!MANIFEST.test(e.Key))continue;const time=Date.parse(e.LastModified);check(Number.isFinite(time)&&time<=Date.now()+300000,'remote_date_invalid');if(!latest||time>latest.time)latest={key:e.Key,time};}
      if(!page.truncated){complete=true;break;} check(!seen.has(page.token),'index_loop');seen.add(page.token);token=page.token;
    }
    check(complete&&latest,'remote_backup_missing');
    const manifest = readManifest(await r2.getManifest(latest.key),key); requests++;
    check(manifest.version===1&&manifest.run===latest.key.match(MANIFEST)?.[1]&&manifest.environment===TARGET.environment&&manifest.service===TARGET.service&&
      manifest.integrityVerified===true&&manifest.automatic===true&&/^[a-f0-9]{40}$/.test(manifest.revision)&&
      Array.isArray(manifest.components)&&manifest.components.length===3&&Number.isSafeInteger(manifest.encryptedBytes)&&manifest.encryptedBytes>0&&manifest.encryptedBytes<=64*1024**2&&
      Number.isFinite(Date.parse(manifest.consistentAt))&&Date.now()-Date.parse(manifest.consistentAt)<36*3600000,'manifest_rejected');
    const names: Record<string,string> = {recovery:'recovery.json.enc',database:'database.dump.enc',files:'files.tar.gz.enc'}, paths: Record<string,string> = {};
    let capsule: any;
    for(const component of ['recovery','database','files']){
      const proofs=manifest.components.filter((p:any)=>p.component===component), proof=proofs[0];
      check(proofs.length===1&&proof.objectKey===latest.key.slice(0,-'manifest.json'.length)+names[component]&&Number.isSafeInteger(proof.bytes)&&proof.bytes>0&&proof.bytes<=64*1024**2&&/^[a-f0-9]{64}$/.test(proof.sha256),'component_rejected');
      const encrypted=join(root,component+'.enc'), temporary=join(root,component+'.partial'), destination=join(root,component+'.verified');
      await r2.getFile(proof.objectKey,encrypted,proof.bytes);requests++;
      const file=await open(temporary,'wx',0o600);
      try { await verifyFile(encrypted,key,{...proof,...(component!=='recovery'?capsule.componentProofs?.[component]:{}),run:manifest.run,component,keyVersion:manifest.keyVersion},64*1024**2,signal,async(chunk:Buffer)=>{let i=0;while(i<chunk.length){const n=await file.write(chunk,i,chunk.length-i);check(n.bytesWritten>0,'private_write_failed');i+=n.bytesWritten;}});await file.sync(); }
      finally {await file.close();}
      await rename(temporary,destination); paths[component]=destination;
      if(component==='recovery'){
        capsule=JSON.parse(await readFile(destination,'utf8'));check(capsule.version===1&&capsule.identity?.run===manifest.run&&capsule.identity?.project===TARGET.project&&capsule.identity?.bucket===TARGET.bucket&&capsule.identity?.keyVersion===manifest.keyVersion&&Array.isArray(capsule.tables)&&capsule.tables.length===manifest.tableCount&&Array.isArray(capsule.catalog?.entries)&&capsule.catalog.fileCount===manifest.fileCount,'capsule_rejected');
      }else check(capsule.componentProofs?.[component]?.sha256===proof.sha256,'capsule_component_mismatch');
    }
    const allowed = ['HR_BACKUP_KEY','TOTP_ENCRYPTION_KEY','CHANNEX_CREDENTIALS_ENCRYPTION_KEY','ONLINE_PAYMENTS_ENCRYPTION_KEY','GOOGLE_BUSINESS_ENCRYPTION_KEY'];
    check(capsule.keys&&Object.keys(capsule.keys).sort().join(',')===allowed.sort().join(',')&&allowed.every(k=>typeof capsule.keys[k]==='string'&&capsule.keys[k].length>=32&&capsule.keys[k].length<=4096),'recovery_keys_missing');
    return { root, paths, capsule, manifest, manifestKey:latest.key, requests, storageWrites:0 };
  }catch(error){await rm(root,{recursive:true,force:true});throw error;}finally{key.fill(0);}
}
export async function runRestored(o: { paths:Record<string,string>; capsule:any; manifest:any; bin:string; worker?:string; progress?:(stage:string)=>void }) {
  const lab=await openLab(o.bin); let pool:pg.Pool|undefined;
  try {
    const url=await lab.database('maran_review'), files=join(lab.root,'files');await mkdir(files,{mode:0o700});
    const pgEnv={...cleanEnv(),PGHOST:lab.socket,PGPORT:'56499',PGUSER:'recovery_lab',PGDATABASE:'maran_review',PGPASSFILE:'/dev/null',PGSERVICEFILE:'/dev/null'};
    await command(join(o.bin,'pg_restore'),['--no-password','--no-owner','--no-privileges','--no-tablespaces','--no-subscriptions','--exit-on-error','--single-transaction','--dbname=maran_review',o.paths.database],pgEnv);
    pool=new pg.Pool({connectionString:url,max:2});
    const extras=(await pool.query("SELECT (SELECT count(*) FROM pg_foreign_server)::int AS foreign_servers,(SELECT count(*) FROM pg_subscription)::int AS subscriptions,(SELECT count(*) FROM pg_extension WHERE extname<>'plpgsql')::int AS extensions,(SELECT count(*) FROM pg_constraint WHERE NOT convalidated)::int AS invalid_constraints,(SELECT count(*) FROM pg_index WHERE NOT indisvalid)::int AS invalid_indexes")).rows[0];
    check(Object.values(extras).every(v=>v===0),'unexpected_database_objects');
    const restored=(await pool.query("SELECT n.nspname AS schema,c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p','m') AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_%' ORDER BY n.nspname,c.relname")).rows;
    check(restored.length===o.capsule.tables.length,'restored_catalog_mismatch');
    const criticalTables=[];
    for(const t of o.capsule.tables){
      check(restored.some(r=>r.schema===t.schema&&r.name===t.name)&&/^\d{1,12}$/.test(String(t.rows))&&Number.isSafeInteger(Number(t.rows)),'capsule_table_rejected');
      check(Number((await pool.query(`SELECT count(*)::int AS n FROM ${ident(t.schema)}.${ident(t.name)}`)).rows[0].n)===Number(t.rows),'table_count_mismatch');
      if(t.schema==='hr_private'||t.schema==='payment_funding'||['reservations','guests','rooms','charges','payments','invoices'].includes(t.name)){
        const columns=(await pool.query('SELECT column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2 ORDER BY ordinal_position',[t.schema,t.name])).rows.map(r=>r.column_name);
        criticalTables.push({schema:t.schema,name:t.name,columns});
      }
    }
    check(criticalTables.some(t=>t.name==='reservations')&&criticalTables.some(t=>t.name==='guests'),'business_tables_missing');
    await command('python3',[fileURLToPath(new URL('./extract.py',import.meta.url)),o.paths.files,o.paths.recovery,files]);
    o.progress?.('database_and_files_restored');await pool.end();pool=undefined;
    const proof=await new Promise<Record<string,unknown>>((resolve,reject)=>{
      const child=fork(o.worker||fileURLToPath(new URL('./worker.mjs',import.meta.url)),['--isolated-maran-worker'],{env:{...cleanEnv(),...(process.env.RECOVERY_BROWSER_PATH?{RECOVERY_BROWSER_PATH:process.env.RECOVERY_BROWSER_PATH}:{}),...(process.env.PLAYWRIGHT_BROWSERS_PATH?{PLAYWRIGHT_BROWSERS_PATH:process.env.PLAYWRIGHT_BROWSERS_PATH}:{})},stdio:['ignore','pipe','pipe','ipc'],execArgv:[]});
      let message:any,bytes=0;const timer=setTimeout(()=>child.kill('SIGKILL'),240000);
      for(const stream of [child.stdout,child.stderr])stream?.on('data',b=>{bytes+=b.length;if(bytes>32768)child.kill('SIGKILL');});child.on('message',(m:any)=>{if(m?.kind==='progress'&&['prepare','local_https','startup','browser_login','point_of_sale','restored_modules','sessions','preservation','read_rooms','read_guests','read_reservations','read_cash_configs','page_planning','page_reservations','page_guests','new_guest','limited_role'].includes(m.stage))o.progress?.(m.stage);else if(m?.kind!=='progress')message=m;});
      child.once('error',()=>{clearTimeout(timer);reject(new LabError('worker_unavailable'));});
      child.once('close',(code,signal)=>{clearTimeout(timer);if(code===0&&message?.ok&&message.proof?.applicationVerified)resolve(message.proof);else reject(new LabError(typeof message?.code==='string'&&/^[a-z_]{1,90}$/.test(message.code)?message.code:signal&&/^SIG(KILL|TERM|SEGV|ABRT|BUS|ILL)$/.test(signal)?'worker_signal_'+signal.toLowerCase():'worker_exit_'+(Number.isInteger(code)?String(code):'unknown')));});
      child.send({root:lab.root,socket:lab.socket,url,files,keys:o.capsule.keys,criticalTables});
    });
    return {status:'maran_remote_functional_restore_verified',runId:o.manifest.run,sourceRevision:o.manifest.revision,productRevision:PRODUCT_REVISION,consistentAt:o.manifest.consistentAt,
      postgresMajor:18,tables:restored.length,tableCountsMatch:true,constraintsValid:true,files:o.capsule.catalog.fileCount,fileHashesMatch:true,dataKeysRecovered:5,
      sourceDatabaseConnected:false,storageWrites:0,nativeSnapshotRestored:false,...proof};
  }finally{await pool?.end();await lab.close();}
}
async function main(){
  check(process.env.NODE_ENV==='production'&&process.env.RECOVERY_LAB_CONFIRM==='ISOLATED_MARAN_FUNCTIONAL_ONLY'&&process.env.RAILWAY_PROJECT_ID===TARGET.project&&process.env.RAILWAY_ENVIRONMENT_ID===TARGET.environment&&
    process.env.RAILWAY_SERVICE_ID===process.env.RECOVERY_LAB_SERVICE_ID&&/^maran-functional-recovery-\d{8}$/.test(process.env.RAILWAY_SERVICE_NAME||''),'platform_guard_failed');
  check(!Object.entries(process.env).some(([k,v])=>v&&/^(DATABASE_URL|SESSION_SECRET|OPENAI_|RESEND_|SUPPORT_SHARED_SECRET|RAILWAY.*TOKEN|HR_BACKUP_KEY|TOTP_ENCRYPTION_KEY)/.test(k)),'source_credentials_rejected');
  const snapshot=await downloadLatest(process.env);console.log(JSON.stringify({status:'maran_functional_recovery_progress',stage:'archive_components_authenticated',runId:snapshot.manifest.run}));
  for(const k of ['MARAN_R2_ACCESS_KEY_ID','MARAN_R2_SECRET_ACCESS_KEY','MARAN_BACKUP_ENCRYPTION_KEY'])delete process.env[k];
  try {const proof=await runRestored({...snapshot,bin:process.env.RECOVERY_LAB_PG_BIN||'/usr/lib/postgresql/18/bin',progress:stage=>console.log(JSON.stringify({status:'maran_functional_recovery_progress',stage}))});
    await rm(snapshot.root,{recursive:true,force:true});return{...proof,temporaryPostgresRemoved:true,temporaryFilesRemoved:true};
  }finally{for(const k of Object.keys(snapshot.capsule.keys))snapshot.capsule.keys[k]='';await rm(snapshot.root,{recursive:true,force:true});}
}
if(process.argv[1]&&['runner.mjs','runner.ts'].includes(basename(process.argv[1]))&&import.meta.url===pathToFileURL(process.argv[1]).href)main().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.log(JSON.stringify({status:'maran_functional_recovery_failed',code:e instanceof LabError?e.code:'recovery_failed'}));process.exitCode=1;});
