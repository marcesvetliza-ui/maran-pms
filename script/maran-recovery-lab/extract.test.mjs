import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
for(const mode of ['traversal','symlink','hash']) test('extraction refuses '+mode+' from an authenticated but unsafe catalog',async()=>{
  const root=await mkdtemp(join(tmpdir(),'maran-extract-fixture-'));
  try{
    const destination=join(root,'files'), archive=join(root,'files.tar.gz'), capsule=join(root,'capsule.json');await mkdir(destination);
    const name=mode==='traversal'?'../escape':'fixture.txt',payload=Buffer.from('Fictional only');
    await writeFile(capsule,JSON.stringify({catalog:{entries:[{name,kind:'file',bytes:payload.length,sha256:mode==='hash'?'0'.repeat(64):createHash('sha256').update(payload).digest('hex')}]}}));
    execFileSync('python3',['-c',"import io,sys,tarfile; p,n,m=sys.argv[1:]; t=tarfile.open(p,'w:gz'); i=tarfile.TarInfo(n); i.size=14; i.type=tarfile.SYMTYPE if m=='symlink' else tarfile.REGTYPE; i.linkname='../escape' if m=='symlink' else ''; t.addfile(i,io.BytesIO(b'Fictional only')); t.close()",archive,name,mode],{stdio:['ignore','pipe','pipe']});
    assert.throws(()=>execFileSync('python3',[fileURLToPath(new URL('./extract.py',import.meta.url)),archive,capsule,destination],{stdio:['ignore','pipe','pipe']}));
    await assert.rejects(access(join(root,'escape')));
  }finally{await rm(root,{recursive:true,force:true});}
});
