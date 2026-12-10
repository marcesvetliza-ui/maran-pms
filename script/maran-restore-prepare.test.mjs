import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { TARGET } from '../server/maran-offsite/policy.mjs';
import { encryptFile, sealManifest } from '../server/maran-offsite/crypto.mjs';
import { prepareCopy } from './maran-restore-prepare.mjs';

export async function fakeCopy(root, { corrupt = false, wrongKey = false, badName = false } = {}) {
  const key=randomBytes(32),run=randomUUID(),revision='1'.repeat(40),keyVersion='fixture-v1',prefix='backups/2026-12-10/'+run+'/';
  const identity={system:'maran',project:TARGET.project,bucket:TARGET.bucket,run,keyVersion};
  const secretMarker='INVENTED-PRIVATE-KEY-DO-NOT-REPORT';
  const data={database:Buffer.from('Invented database archive'),files:Buffer.from('Invented tar archive')},proofs={},objects=new Map();
  const names={database:'database.dump.enc',files:'files.tar.gz.enc',recovery:'recovery.json.enc'};
  for(const kind of ['database','files']){
    const filename=path.join(root,kind+'.enc');proofs[kind]=await encryptFile(Readable.from([data[kind]]),filename,key,{...identity,component:kind},65536);
    objects.set(prefix+names[kind],await readFile(filename));
  }
  const instant='2026-12-10T12:05:23.845Z';
  const capsule={version:1,identity,keys:{HR_BACKUP_KEY:randomBytes(32).toString('base64'),TOTP_ENCRYPTION_KEY:secretMarker.repeat(2),CHANNEX_CREDENTIALS_ENCRYPTION_KEY:secretMarker.repeat(2)},
    tables:[{schema:'public',name:'invented',rows:'2'}],catalog:{fileCount:1,bytes:1,entries:[{name:badName?'../outside':'document.bin',kind:'file',bytes:1,mode:0o600,modified:1000,sha256:createHash('sha256').update('x').digest('hex')}]},
    componentProofs:proofs,consistentAt:instant,databaseConsistentAt:instant};
  const rec=path.join(root,'recovery.enc');proofs.recovery=await encryptFile(Readable.from([Buffer.from(JSON.stringify(capsule))]),rec,key,{...identity,component:'recovery'},65536);
  objects.set(prefix+names.recovery,await readFile(rec));
  const components=Object.entries(proofs).map(([component,p])=>({component,objectKey:prefix+names[component],bytes:p.bytes,sha256:p.sha256}));
  const manifest={version:1,...identity,revision,environment:TARGET.environment,service:TARGET.service,serverVersion:180007,databaseBytes:1000,
    encryptedBytes:components.reduce((n,c)=>n+c.bytes,0),fileCount:1,fileBytes:1,tableCount:1,integrityVerified:true,restorationVerified:false,
    automatic:false,atomicDatabaseAndFiles:false,consistentAt:instant,databaseConsistentAt:instant,components};
  objects.set(prefix+'manifest.json',sealManifest(manifest,key));
  if(corrupt){const b=Buffer.from(objects.get(prefix+names.database));b[b.length-20]^=1;objects.set(prefix+names.database,b);}
  const env={MARAN_RESTORE_SYNTHETIC:'invented-data-only',MARAN_BACKUP_ENCRYPTION_KEY:(wrongKey?randomBytes(32):key).toString('base64'),
    MARAN_R2_ACCESS_KEY_ID:'a'.repeat(32),MARAN_R2_SECRET_ACCESS_KEY:'b'.repeat(64)};
  const requests=[];
  const fetchImpl=async(url,options)=>{
    assert.equal(options.method,'GET');assert.equal(url.origin,TARGET.endpoint);assert.equal(options.redirect,'error');
    const name=url.pathname.slice(('/'+TARGET.bucket+'/').length);requests.push(name);
    const body=objects.get(name);assert.ok(body);return new Response(body,{headers:{'content-length':String(body.length)}});
  };
  return {env,fetchImpl,requests,spec:{...manifest,prefix},secretMarker,data};
}
async function temporary(fn){const root=await mkdtemp('/tmp/maran-restore-unit-');try{return await fn(root);}finally{await rm(root,{recursive:true,force:true});}}
test('all components authenticate before controls exist; SQL inputs exclude recovery keys',async()=>temporary(async root=>{
  const f=await fakeCopy(root),workdir=path.join(root,'maran-restore-check-20261210');
  const report=await prepareCopy(f.env,{...f,workdir,synthetic:true});assert.equal(report.success,true);assert.equal(report.requests,4);
  assert.equal(report.masterKeyMatchesManifest,true);assert.equal(report.allComponentsAuthenticated,true);
  const controls=await readFile(path.join(workdir,'validated/controls.json'),'utf8');
  assert.equal(controls.includes(f.secretMarker),false);assert.equal(controls.includes('HR_BACKUP_KEY'),false);
  assert.equal(JSON.stringify(report).includes(f.env.MARAN_BACKUP_ENCRYPTION_KEY),false);
  assert.deepEqual(await readFile(path.join(workdir,'validated/database.dump')),f.data.database);
}));
test('a different master stops at the manifest and removes private staging',async()=>temporary(async root=>{
  const f=await fakeCopy(root,{wrongKey:true}),workdir=path.join(root,'maran-restore-check-20261210');
  const report=await prepareCopy(f.env,{...f,workdir,synthetic:true});assert.equal(report.success,false);
  assert.equal(report.error,'MANIFEST_AUTHENTICATION_FAILED');assert.equal(f.requests.length,1);
  await assert.rejects(readFile(path.join(workdir,'validated/controls.json')),e=>e.code==='ENOENT');
}));
test('corruption in a later component prevents usable SQL inputs and deletes unauthenticated plaintext',async()=>temporary(async root=>{
  const f=await fakeCopy(root,{corrupt:true}),workdir=path.join(root,'maran-restore-check-20261210');
  const report=await prepareCopy(f.env,{...f,workdir,synthetic:true});assert.equal(report.success,false);
  assert.equal(report.error,'ENVELOPE_AUTHENTICATION_FAILED');
  await assert.rejects(readFile(path.join(workdir,'validated/database.dump')),e=>e.code==='ENOENT');
}));
test('capsule traversal paths are rejected before any SQL or extraction',async()=>temporary(async root=>{
  const f=await fakeCopy(root,{badName:true}),workdir=path.join(root,'maran-restore-check-20261210');
  const report=await prepareCopy(f.env,{...f,workdir,synthetic:true});assert.equal(report.error,'FILE_CONTROLS_REJECTED');assert.equal(f.requests.length,2);
}));
test('real authorization and production environment guards stop before a request',async()=>temporary(async root=>{
  const f=await fakeCopy(root),workdir=path.join(root,'maran-restore-check-20261210');
  const a=await prepareCopy(f.env,{...f,workdir});assert.equal(a.error,'RESTORE_AUTHORIZATION_REQUIRED');assert.equal(f.requests.length,0);
  const b=await prepareCopy({...f.env,DATABASE_URL:'postgresql://invented.invalid/source'},{...f,workdir,synthetic:true});
  assert.equal(b.error,'PRODUCTION_ENVIRONMENT_REJECTED');assert.equal(f.requests.length,0);
}));
test('an existing output directory is preserved rather than overwritten or removed',async()=>temporary(async root=>{
  const f=await fakeCopy(root),workdir=path.join(root,'maran-restore-check-20261210');
  const report=await prepareCopy(f.env,{...f,workdir,synthetic:true});assert.equal(report.success,true);
  await writeFile(path.join(workdir,'owner-marker'),'keep');
  const again=await prepareCopy(f.env,{...f,workdir,synthetic:true});assert.equal(again.success,false);
  assert.equal(await readFile(path.join(workdir,'owner-marker'),'utf8'),'keep');
}));
