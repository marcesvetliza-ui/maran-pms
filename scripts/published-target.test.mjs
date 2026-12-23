import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {publishedTarget} from './published-target.mjs';

const maran='8d4dbd46f46947fdf62f48f9613bdfecfb1b8577';
const xenia='af000ac7cc3c45fcc78e81ca4c5c2f482a15e826';
const manifest={schemaVersion:1,serviceId:'767a7c93-80da-4dcd-ad1e-178919e6aa6e',origin:'https://maranpms.com.ar',revision:maran};

test('an Xenia-only repository update keeps the explicitly published Maran revision',()=>{
  assert.equal(publishedTarget(manifest).revision,maran);
  assert.notEqual(publishedTarget(manifest).revision,xenia);
  assert.deepEqual(manifest,{schemaVersion:1,serviceId:'767a7c93-80da-4dcd-ad1e-178919e6aa6e',origin:'https://maranpms.com.ar',revision:maran});
});
test('an explicit manual revision remains exact and never changes the target origin',()=>{
  assert.deepEqual(publishedTarget(manifest,xenia),{origin:manifest.origin,serviceId:manifest.serviceId,revision:xenia,source:'manual'});
});
test('credentials cannot be sent to another host, protocol, path or service',()=>{
  for(const origin of ['https://example.com','http://maranpms.com.ar','https://maranpms.com.ar.ejemplo.com','https://usuario:clave@maranpms.com.ar','https://maranpms.com.ar/otro','https://maranpms.com.ar?x=1'])assert.throws(()=>publishedTarget({...manifest,origin}));
  assert.throws(()=>publishedTarget({...manifest,serviceId:'25f0cca9-c9ff-4a28-8653-119d28227386'}));
});
test('missing or malformed configuration never falls back to main or the live response',()=>{
  for(const value of [undefined,{},[],{...manifest,schemaVersion:2},{...manifest,revision:'main'},{...manifest,revision:maran.slice(0,7)},{...manifest,revision:''},{...manifest,extra:true}])assert.throws(()=>publishedTarget(value));
  for(const value of ['main',xenia+'\n',xenia+'$(id)',xenia.slice(0,7)])assert.throws(()=>publishedTarget(manifest,value));
});
test('a manual override cannot bypass a missing release declaration',()=>{
  assert.throws(()=>publishedTarget({},xenia));
});
test('the real CLI writes the declared revision, independent of GITHUB_SHA',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'published-target-'));
  try{
    // The real CLI reads the tracked declaration, not the unit fixture above.
    const declared=JSON.parse(await readFile(new URL('../deployments/maran-production.json',import.meta.url),'utf8'));
    const unrelatedRevision=declared.revision===xenia?maran:xenia;
    assert.notEqual(declared.revision,unrelatedRevision);
    const output=join(dir,'outputs');
    const r=spawnSync(process.execPath,[fileURLToPath(new URL('./published-target.mjs',import.meta.url))],{env:{...process.env,GITHUB_SHA:unrelatedRevision,REQUESTED_REVISION:'',GITHUB_OUTPUT:output},encoding:'utf8'});
    assert.equal(r.status,0,r.stderr);assert.equal((await readFile(output,'utf8')).split('\n')[0],'revision='+declared.revision);
    const invalid=spawnSync(process.execPath,[fileURLToPath(new URL('./published-target.mjs',import.meta.url))],{env:{...process.env,REQUESTED_REVISION:'main',GITHUB_OUTPUT:output},encoding:'utf8'});
    assert.equal(invalid.status,1);assert.equal((await readFile(output,'utf8')).split('\n').filter(x=>x.startsWith('revision=')).length,1);
  }finally{await rm(dir,{recursive:true,force:true});}
});
