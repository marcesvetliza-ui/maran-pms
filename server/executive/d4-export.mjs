/** Reconstruct and verify progressively exported log chunks, offline. */
import {createHash} from 'node:crypto';
import {inflateRawSync} from 'node:zlib';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
export function decode(raw) {
  const groups=new Map();
  for(const line of raw.split('\n')) {
    const at=line.indexOf('D4 {');if(at<0)continue;
    const x=JSON.parse(line.slice(at+3));
    if(!/^[a-f0-9-]{36}$/.test(x.run) || !/^[a-z-]+$/.test(x.event) || !Number.isSafeInteger(x.id) || x.id<1 ||
      !/^[a-f0-9]{64}$/.test(x.sha256) || x.encoding!=='deflate-raw+base64' ||
      !Number.isSafeInteger(x.total) || x.total<1 || x.total>8192 ||
      !Number.isSafeInteger(x.chunk) || x.chunk<0 || x.chunk>=x.total ||
      typeof x.data!=='string' || x.data.length>5000)throw Error('malformed_evidence');
    const key=x.run+':'+x.id;
    if(!groups.has(key))groups.set(key,{...x,parts:new Map()});
    const g=groups.get(key);
    if(g.sha256!==x.sha256 || g.event!==x.event || g.total!==x.total ||
      (g.parts.has(x.chunk) && g.parts.get(x.chunk)!==x.data))throw Error('conflicting_evidence');
    g.parts.set(x.chunk,x.data);
  }
  if(!groups.size)throw Error('no_evidence');
  const rows=[];
  for(const g of groups.values()) {
    if(g.parts.size!==g.total)throw Error('incomplete_evidence');
    const body=inflateRawSync(Buffer.from(Array.from({length:g.total},(_,i)=>g.parts.get(i)).join(''),'base64'),
      {maxOutputLength:64*1024*1024}).toString();
    if(createHash('sha256').update(body).digest('hex')!==g.sha256)throw Error('evidence_hash_mismatch');
    rows.push({run:g.run,id:g.id,event:g.event,sha256:g.sha256,body:JSON.parse(body)});
  }
  return rows;
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const [file,dest]=process.argv.slice(2);if(!file || !dest)throw Error('usage: d4-export.mjs logs.txt output-directory');
  const rows=decode(readFileSync(file,'utf8'));mkdirSync(dest,{recursive:true});
  for(const row of rows)writeFileSync(join(dest,row.run+'-'+row.id+'-'+row.event+'.json'),JSON.stringify(row,null,2)+'\n');
  writeFileSync(join(dest,'manifest.json'),JSON.stringify({verifiedRecords:rows.length,rows:rows.map(({body,...row})=>row)},null,2)+'\n');
}
