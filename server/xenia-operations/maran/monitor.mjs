import { SaxesParser } from 'saxes';
import { TARGET, LIMITS, masterKey, hash, fail, safeError } from './policy.mjs';
import { sign, boundedBody, parseList } from './r2.mjs';
import { readManifest } from './crypto.mjs';
import { SCHEDULE, AUTOMATIC_LIMITS, expectedSlot, slotStart } from './schedule-policy.mjs';

const MANIFEST=/^backups\/\d{4}-\d{2}-\d{2}\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/manifest\.json$/;
export function parseMonitorIndex(xml) {
  const summary=parseList(xml),parser=new SaxesParser({xmlns:false}),entries=[];
  let entry,field='',value='';
  parser.on('doctype',()=>fail('MONITOR_INDEX_REJECTED'));
  parser.on('opentag',node=>{
    if(node.name==='Contents'){if(entry)fail('MONITOR_INDEX_REJECTED');entry={};}
    if(entry&&['Key','LastModified','Size'].includes(node.name)){if(Object.hasOwn(entry,node.name)||field)fail('MONITOR_INDEX_REJECTED');field=node.name;value='';}
  });
  parser.on('text',text=>{if(field){value+=text;if(value.length>8192)fail('MONITOR_INDEX_REJECTED');}});
  parser.on('closetag',node=>{
    if(node.name===field){entry[field]=value;field='';}
    if(node.name==='Contents'){
      if(!entry||typeof entry.Key!=='string'||entry.Key.length>2048||!/^\d+$/.test(entry.Size||''))fail('MONITOR_INDEX_REJECTED');
      entries.push(entry);entry=undefined;if(entries.length>1000)fail('MONITOR_INDEX_REJECTED');
    }
  });
  try{parser.write(xml).close();}catch{fail('MONITOR_INDEX_REJECTED');}
  if(entries.length!==summary.count)fail('MONITOR_INDEX_REJECTED');
  return {...summary,entries};
}
function validManifest(m,key) {
  if(m.version!==1||m.system!=='maran'||m.project!==TARGET.project||m.environment!==TARGET.environment||
    m.service!==TARGET.service||m.bucket!==TARGET.bucket||m.run!==key.match(MANIFEST)?.[1]||m.integrityVerified!==true||
    !/^[a-f0-9]{40}$/i.test(m.revision||'')||!Number.isSafeInteger(m.encryptedBytes)||m.encryptedBytes<1||m.encryptedBytes>LIMITS.total||
    !Array.isArray(m.components)||m.components.length!==3)fail('MONITOR_MANIFEST_REJECTED');
  const names={database:'database.dump.enc',files:'files.tar.gz.enc',recovery:'recovery.json.enc'};
  for(const component of Object.keys(names)){
    const matches=m.components.filter(c=>c.component===component),c=matches[0];
    if(matches.length!==1||c.objectKey!==key.slice(0,-'manifest.json'.length)+names[component]||
      !Number.isSafeInteger(c.bytes)||c.bytes<1||!/^[a-f0-9]{64}$/.test(c.sha256||''))fail('MONITOR_MANIFEST_REJECTED');
  }
  if(m.components.reduce((n,c)=>n+c.bytes,0)!==m.encryptedBytes)fail('MONITOR_MANIFEST_REJECTED');
  if(typeof m.consistentAt!=='string'||!Number.isFinite(Date.parse(m.consistentAt)))fail('MONITOR_MANIFEST_REJECTED');
}
// Read only: LIST and a single authenticated manifest. Encrypted components,
// recovery capsules and application/database connections are never requested.
export async function checkRemoteCopies(env,{fetchImpl=fetch,now=new Date()}={}) {
  const report={kind:'maran-backup-monitor',enabled:env.MARAN_BACKUP_MONITOR_ENABLED==='true',healthy:false,
    requests:0,writes:0,manifestAuthenticated:false,restorationVerified:false};
  if(!report.enabled)return {...report,state:'disabled'};
  let key;
  try {
    if(['DATABASE_URL','PGHOST','PGDATABASE','RAILWAY_TOKEN'].some(k=>env[k]))fail('MONITOR_SOURCE_ENVIRONMENT_REJECTED');
    if(!/^[A-Za-z0-9_-]{16,128}$/.test(env.MARAN_R2_ACCESS_KEY_ID||'')||!/^[-A-Za-z0-9+/=_]{32,128}$/.test(env.MARAN_R2_SECRET_ACCESS_KEY||''))fail('MONITOR_CREDENTIALS_MISSING');
    key=masterKey(env.MARAN_BACKUP_ENCRYPTION_KEY);
    const credentials={accessKeyId:env.MARAN_R2_ACCESS_KEY_ID,secretAccessKey:env.MARAN_R2_SECRET_ACCESS_KEY};
    const signal=AbortSignal.timeout(SCHEDULE.monitorDurationMs);
    const request=async(objectKey,query={},limit=32768)=>{
      if(objectKey&&!MANIFEST.test(objectKey))fail('MONITOR_OPERATION_REJECTED');
      if(++report.requests>SCHEDULE.monitorRequests)fail('MONITOR_REQUEST_LIMIT');
      const signed=sign(credentials,'GET',objectKey,hash(Buffer.alloc(0)),{},query);
      let response;try{response=await fetchImpl(signed.url,{method:'GET',headers:signed.headers,redirect:'error',signal});}catch{fail('MONITOR_NETWORK_FAILED');}
      if(response.status!==200){await response.body?.cancel();fail('MONITOR_REQUEST_FAILED');}
      return boundedBody(response,limit,signal);
    };
    let token,latest,complete=false,bytes=0;const tokens=new Set();
    for(let page=0;page<LIMITS.listPages;page++){
      const xml=await request(null,{'list-type':'2','max-keys':'1000',...(token?{'continuation-token':token}:{})},2*1024**2);
      const index=parseMonitorIndex(xml.toString('utf8'));bytes+=index.bytes;
      if(!Number.isSafeInteger(bytes))fail('MONITOR_INDEX_REJECTED');
      for(const entry of index.entries){
        if(!MANIFEST.test(entry.Key))continue;
        const stamp=Date.parse(entry.LastModified);if(!Number.isFinite(stamp)||stamp>now.getTime()+300000)fail('MONITOR_INDEX_REJECTED');
        if(!latest||stamp>latest.stamp||(stamp===latest.stamp&&entry.Key>latest.key))latest={key:entry.Key,stamp};
      }
      if(!index.truncated){complete=true;break;}
      if(tokens.has(index.token))fail('MONITOR_INDEX_REJECTED');token=index.token;tokens.add(token);
    }
    if(!complete)fail('MONITOR_INDEX_LIMIT');
    report.bucketBytes=bytes;report.slot=expectedSlot(now);
    if(!latest)return {...report,state:'attention',reason:'SCHEDULE_MISSING'};
    const manifest=readManifest(await request(latest.key),key);validManifest(manifest,latest.key);
    report.manifestAuthenticated=true;report.consistentAt=manifest.consistentAt;
    const point=Date.parse(manifest.consistentAt),age=now.getTime()-point;
    if(age < -300000)fail('MONITOR_MANIFEST_REJECTED');
    report.ageMinutes=Math.max(0,Math.floor(age/60000));
    if(age>SCHEDULE.monitorAgeMs)return {...report,state:'attention',reason:'BACKUP_STALE'};
    if(manifest.automatic!==true||manifest.scheduledSlot!==report.slot)return {...report,state:'attention',reason:'SCHEDULE_MISSING'};
    const start=slotStart(manifest.scheduledSlot).getTime();
    if(point<start||point>start+SCHEDULE.windowMs+LIMITS.durationMs||manifest.encryptedBytes>AUTOMATIC_LIMITS.total)fail('MONITOR_MANIFEST_REJECTED');
    if(bytes>=SCHEDULE.bucketWarning)return {...report,state:'attention',reason:'STORAGE_LIMIT'};
    return {...report,healthy:true,state:'current'};
  }catch(error){return {...report,state:'failed',reason:'MONITOR_FAILED',error:safeError(error)};}
  finally{key?.fill(0);}
}
