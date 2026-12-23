import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {deflateRawSync} from 'node:zlib';
import {decode} from './d4-export.mjs';
test('offline export refuses incomplete, altered and conflicting evidence',()=>{
  const body=JSON.stringify({synthetic:true,dates:400});
  const data=deflateRawSync(body).toString('base64');
  const x={run:randomUUID(),id:1,event:'integrity',sha256:createHash('sha256').update(body).digest('hex'),
    encoding:'deflate-raw+base64',total:2,chunk:0,data:data.slice(0,8)};
  const a='D4 '+JSON.stringify(x),b='D4 '+JSON.stringify({...x,chunk:1,data:data.slice(8)});
  assert.deepEqual(decode(a+'\n'+b)[0].body,JSON.parse(body));
  assert.equal(decode(a+'\n'+b+'\n'+a).length,1);
  assert.throws(()=>decode(a),/incomplete/);
  assert.throws(()=>decode(a+'\n'+b+'\nD4 '+JSON.stringify({...x,data:'changed'})),/conflicting/);
  assert.throws(()=>decode('D4 '+JSON.stringify({...x,total:1,data,sha256:'0'.repeat(64)})),/hash/);
});
