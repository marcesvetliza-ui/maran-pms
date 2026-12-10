import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm, symlink, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { TARGET, LIMITS } from '../server/maran-offsite/policy.mjs';
import { SCHEDULE, AUTOMATIC_LIMITS, currentSlot, expectedSlot, scheduleConfig, checkAutomaticSource } from '../server/maran-offsite/schedule-policy.mjs';
import { claimScheduledSlot } from '../server/maran-offsite/state.mjs';
import { scheduledController } from '../server/maran-offsite/scheduler.mjs';
import { sendBackupNotice } from '../server/maran-offsite/notices.mjs';
import { checkRemoteCopies, parseMonitorIndex } from '../server/maran-offsite/monitor.mjs';
import { sealManifest } from '../server/maran-offsite/crypto.mjs';
import { createR2 } from '../server/maran-offsite/r2.mjs';

const env=()=>({MARAN_OFFSITE_AUTOMATIC_ENABLED:'true',MARAN_OFFSITE_BACKUP_ENABLED:'true',
 RAILWAY_PROJECT_ID:TARGET.project,RAILWAY_ENVIRONMENT_ID:TARGET.environment,RAILWAY_SERVICE_ID:TARGET.service,
 HR_BACKUP_DIRECTORY:TARGET.files,HR_BACKUP_STORAGE_DURABLE:'true',MARAN_BACKUP_ALERT_ENABLED:'true',
 MARAN_BACKUP_ALERT_TO:'owner@example.invalid',MARAN_BACKUP_ALERT_FROM:'backups@example.invalid',MARAN_BACKUP_ALERT_RESEND_API_KEY:'re_'+'invented'.repeat(5),
 MARAN_BACKUP_MONITOR_ENABLED:'true',MARAN_R2_ACCESS_KEY_ID:'a'.repeat(32),MARAN_R2_SECRET_ACCESS_KEY:'b'.repeat(64),
 MARAN_BACKUP_ENCRYPTION_KEY:randomBytes(32).toString('base64')});
async function temporary(fn){const root=await mkdtemp('/tmp/maran-schedule-test-');try{return await fn(root);}finally{await rm(root,{recursive:true,force:true});}}

test('Argentina slots admit exactly the reviewed windows, including date boundaries',()=>{
 for(const [instant,slot] of [['2026-12-10T05:59:59Z',null],['2026-12-10T06:00:00Z','2026-12-10@03'],
 ['2026-12-10T06:59:59Z','2026-12-10@03'],['2026-12-10T07:00:00Z',null],['2026-12-10T18:00:00Z','2026-12-10@15'],['2026-12-10T19:00:00Z',null]])assert.equal(currentSlot(new Date(instant)),slot);
 assert.equal(expectedSlot(new Date('2026-12-10T02:30:00Z')),'2026-12-09@15');
 assert.equal(expectedSlot(new Date('2026-12-10T07:20:00Z')),'2026-12-10@03');
});
test('automatic mode is closed by default and requires the exact installation and usable notice configuration',()=>{
 assert.equal(scheduleConfig({}).enabled,false);
 for(const change of [{RAILWAY_PROJECT_ID:'xenia'},{MARAN_OFFSITE_BACKUP_ENABLED:'false'},{HR_BACKUP_STORAGE_DURABLE:'false'},
 {MARAN_BACKUP_ALERT_ENABLED:'false'},{MARAN_BACKUP_ALERT_TO:'owner@example.invalid\r\nBcc:outside@example.invalid'},{MARAN_BACKUP_ALERT_RESEND_API_KEY:''}])assert.throws(()=>scheduleConfig({...env(),...change}));
 assert.equal(scheduleConfig(env()).enabled,true);
 assert.equal(AUTOMATIC_LIMITS.total,64*1024**2);assert.equal(LIMITS.total,4*1024**3);
 assert.throws(()=>checkAutomaticSource(256*1024**2+1,0),/AUTOMATIC_SOURCE_LIMIT/);
 assert.throws(()=>checkAutomaticSource(1,32*1024**2+1),/AUTOMATIC_SOURCE_LIMIT/);
});
test('exclusive slot claims survive competing workers and a process restart; failed copies and notices are not retried',async()=>temporary(async root=>{
 let copies=0,notices=0;
 const deps={root,capture:async()=>{copies++;return {state:'failed',error:'BUCKET_LIMIT_EXCEEDED'};},notice:async(_e,event)=>{notices++;assert.equal(event.reason,'STORAGE_LIMIT');return {ok:false};}};
 const a=scheduledController(env(),deps),b=scheduledController(env(),deps),date=new Date('2026-12-10T06:00:00Z');
 await Promise.all([a(date),b(date)]);assert.equal(copies,1);assert.equal(notices,1);
 await a(date);await scheduledController(env(),deps)(date);assert.equal(copies,1);assert.equal(notices,1);
 await a(new Date('2026-12-10T18:00:00Z'));assert.equal(copies,2);assert.equal(notices,2);
 await a(new Date('2026-12-10T19:00:00Z'));assert.equal(copies,2);
}));
test('disabled schedule and hostile state paths have no provider or copy effects',async()=>temporary(async root=>{
 const tick=scheduledController({}, {root:'/not/a/real/path',capture:()=>assert.fail('must not capture'),notice:()=>assert.fail('must not send')});
 assert.equal((await tick()).state,'disabled');
 const other=path.join(root,'outside');await mkdir(other);await symlink(other,path.join(root,'.maran-offsite-state'));
 await assert.rejects(claimScheduledSlot('2026-12-10@03',root),/STATE_DIRECTORY_INVALID/);
}));
test('an unexpected notice transport failure is recorded without calling it twice',async()=>temporary(async root=>{
 let calls=0;const tick=scheduledController(env(),{root,capture:async()=>({state:'failed'}),notice:async()=>{calls++;throw Error('invented transport exception');}});
 assert.equal((await tick(new Date('2026-12-10T06:00:00Z'))).state,'failed');assert.equal(calls,1);
 await scheduledController(env(),{root,capture:()=>assert.fail(),notice:()=>assert.fail()})(new Date('2026-12-10T06:00:00Z'));
 assert.equal(calls,1);
}));
test('email notices have no attachments or operational payloads, use stable idempotency and make only one bounded attempt',async()=>{
 let calls=0,first;
 const settings=env(),event={slot:'2026-12-10@03',channel:'origin',reason:'BACKUP_FAILED',sql:'DO-NOT-INCLUDE',credentials:'DO-NOT-INCLUDE'};
 const fake=async(url,opts)=>{calls++;assert.equal(url,'https://api.resend.com/emails');assert.equal(opts.method,'POST');assert.equal(opts.redirect,'error');assert.ok(opts.signal);
   const b=JSON.parse(opts.body);assert.equal(Object.hasOwn(b,'attachments'),false);assert.deepEqual(b.to,[settings.MARAN_BACKUP_ALERT_TO]);assert.equal(opts.body.includes('DO-NOT-INCLUDE'),false);
   if(first)assert.equal(opts.headers['Idempotency-Key'],first);first=opts.headers['Idempotency-Key'];return new Response('PRIVATE-PROVIDER-ERROR',{status:400});};
 const result=await sendBackupNotice(settings,event,fake);assert.equal(result.ok,false);assert.equal(calls,1);assert.equal(JSON.stringify(result).includes('PRIVATE'),false);
 await sendBackupNotice(settings,event,fake);assert.equal(calls,2);
 await sendBackupNotice(settings,{...event,reason:'DO-NOT-INCLUDE'},()=>assert.fail());
 await sendBackupNotice({...settings,MARAN_BACKUP_ALERT_ENABLED:'false'},event,()=>assert.fail());
});
function remoteFixture({modify=()=>{},tamper=false,bytes=128,morePages=false}={}){
 const settings=env(),run=randomUUID(),prefix='backups/2026-12-10/'+run+'/';
 const names={database:'database.dump.enc',files:'files.tar.gz.enc',recovery:'recovery.json.enc'};
 const manifest={version:1,system:'maran',project:TARGET.project,environment:TARGET.environment,service:TARGET.service,bucket:TARGET.bucket,
 run,revision:'1'.repeat(40),integrityVerified:true,automatic:true,scheduledSlot:'2026-12-10@03',consistentAt:'2026-12-10T06:01:00.000Z',encryptedBytes:90,
 components:Object.entries(names).map(([component,name])=>({component,objectKey:prefix+name,bytes:30,sha256:'a'.repeat(64)}))};
 modify(manifest);const encoded=sealManifest(manifest,Buffer.from(settings.MARAN_BACKUP_ENCRYPTION_KEY,'base64'));
 if(tamper)encoded[encoded.length-3]^=1;
 let calls=0;
 const fetchImpl=async(url,opts)=>{calls++;assert.equal(url.origin,TARGET.endpoint);assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');
 if(url.searchParams.get('list-type')==='2')return new Response(`<ListBucketResult><IsTruncated>${morePages?'true':'false'}</IsTruncated>${morePages?'<NextContinuationToken>repeated</NextContinuationToken>':''}<Contents><Key>${prefix}manifest.json</Key><Size>${bytes}</Size><LastModified>2026-12-10T06:02:00.000Z</LastModified></Contents></ListBucketResult>`);
 assert.equal(url.pathname,'/'+TARGET.bucket+'/'+prefix+'manifest.json');assert.equal(url.search,'');return new Response(encoded);};
 return {settings,fetchImpl,calls:()=>calls};
}
test('external monitor authenticates metadata with the origin unavailable and never downloads a component or writes to R2',async()=>{
 const f=remoteFixture(),result=await checkRemoteCopies(f.settings,{fetchImpl:f.fetchImpl,now:new Date('2026-12-10T07:20:00Z')});
 assert.equal(result.healthy,true);assert.equal(result.manifestAuthenticated,true);assert.equal(result.requests,2);assert.equal(result.writes,0);assert.equal(result.restorationVerified,false);
});
test('monitor catches stale data, missing automatic slots, wrong hotel, tampering and capacity before reporting healthy',async()=>{
 for(const [options,reason] of [[{modify:m=>m.consistentAt='2026-12-09T06:00:00.000Z'},'BACKUP_STALE'],
 [{modify:m=>m.automatic=false},'SCHEDULE_MISSING'],[{modify:m=>m.service='other-hotel'},'MONITOR_FAILED'],
 [{tamper:true},'MONITOR_FAILED'],[{bytes:SCHEDULE.bucketWarning},'STORAGE_LIMIT']]){
 const f=remoteFixture(options),r=await checkRemoteCopies(f.settings,{fetchImpl:f.fetchImpl,now:new Date('2026-12-10T07:20:00Z')});assert.equal(r.healthy,false);assert.equal(r.reason,reason);
 }
});
test('monitor stops pagination loops and malformed XML; disabled mode and source secrets stop before network',async()=>{
 assert.throws(()=>parseMonitorIndex('<!DOCTYPE x><ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>'));
 const f=remoteFixture({morePages:true}),r=await checkRemoteCopies(f.settings,{fetchImpl:f.fetchImpl,now:new Date('2026-12-10T07:20:00Z')});assert.equal(r.healthy,false);assert.equal(f.calls(),2);
 const n=()=>assert.fail('network must not run');
 assert.equal((await checkRemoteCopies({}, {fetchImpl:n})).state,'disabled');
 assert.equal((await checkRemoteCopies({...env(),DATABASE_URL:'invented-source-never-connect'}, {fetchImpl:n})).error,'MONITOR_SOURCE_ENVIRONMENT_REJECTED');
});
test('the unattended R2 budget stops before an extra provider request',async()=>{
 let calls=0;const client=createR2({accessKeyId:'a'.repeat(32),secretAccessKey:'b'.repeat(64)},undefined,async()=>{calls++;return new Response('<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>');},1);
 await client.usage();await assert.rejects(client.usage(),/R2_REQUEST_LIMIT/);assert.equal(calls,1);
});
