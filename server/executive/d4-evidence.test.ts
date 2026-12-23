import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {inflateRawSync} from 'node:zlib';
import {createHash,randomBytes} from 'node:crypto';
import {evidenceWriter} from './d4-evidence';
test('progressive evidence chunks reconstruct large records with exact integrity',()=>{
  const dir=mkdtempSync(join(tmpdir(),'d4-evidence-'));
  try {
    const lines:string[]=[],emit=evidenceWriter(dir,line=>lines.push(line));
    const value={synthetic:true,data:randomBytes(15000).toString('hex')};
    emit('test',value);assert.ok(lines.length>1);
    const chunks=lines.map(x=>JSON.parse(x.slice(3)));
    assert.ok(chunks.every(x=>x.total===chunks.length));
    const body=inflateRawSync(Buffer.from(chunks.map(x=>x.data).join(''),'base64')).toString();
    assert.deepEqual(JSON.parse(body),value);
    assert.equal(createHash('sha256').update(body).digest('hex'),chunks[0].sha256);
    assert.ok(lines.every(line=>line.length<5400));
  } finally {rmSync(dir,{recursive:true,force:true});}
});
