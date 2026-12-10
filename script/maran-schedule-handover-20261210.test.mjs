import{test}from'node:test';
import assert from'node:assert/strict';
import{handover}from'./maran-schedule-handover-20261210.mjs';
const env=()=>({MARAN_HANDOVER_AUTHORIZATION:'maran-scheduled-handover-20261210',GITHUB_RUN_ATTEMPT:'1',
 GITHUB_REF:'refs/heads/test/maran-offsite-live-check-20261209',GITHUB_EVENT_NAME:'push',
 MARAN_HANDOVER_EXPECTED_REVISION:'a'.repeat(40),MARAN_HANDOVER_SYNTHETIC:'invented-transport-only',SMOKE_TEST_PASSWORD:'invented-password-never-log'});
function fake(options={}){
 let enabled=options.enabled??true;const calls=[];
 const fetchImpl=async(url,opts)=>{
  const p=new URL(url);assert.equal(p.origin,'https://maranpms.com.ar');assert.equal(opts.redirect,'error');assert.ok(opts.signal);
  calls.push([opts.method,p.pathname,opts.body]);
  if(p.pathname.endsWith('/health'))return Response.json({status:'ok',database:'ok',revision:options.wrongRevision?'b'.repeat(40):'a'.repeat(40)});
  if(p.pathname.endsWith('/login'))return Response.json({id:'invented-id',role:'admin'},{headers:{'set-cookie':'session=invented-session; HttpOnly'}});
  if(p.pathname.endsWith('/logout'))return Response.json({ok:true});
  if(p.pathname.endsWith('/offsite'))return Response.json({available:true,configured:true,active:false,automatic:false,attemptsToday:2,
    limits:{bucket:5*1024**3,attemptsPerDay:3},schedule:{enabled:false,automaticLimits:{total:64*1024**2}}});
  if(p.pathname.endsWith('/check'))return Response.json({ok:!options.badReadiness,automatic:false,restorationVerified:false,databaseBytes:120000000,files:{bytes:1000000},bucketBytes:15000000});
  assert.equal(p.pathname,'/api/admin/backup/config');
  if(opts.method==='PUT'){assert.deepEqual(JSON.parse(opts.body),{enabled:false});if(options.uncertainWrite)throw Error('PRIVATE_ERROR_WITH_SECRET');enabled=false;return Response.json({success:true});}
  return Response.json({enabled,email:'private-destination@example.invalid'});
 };return {fetchImpl,calls};
}
test('handover makes at most one exact setting change, preserves the old recipient and never requests a copy or email',async()=>{
 const f=fake(),r=await handover(env(),f);assert.equal(r.success,true);assert.equal(r.settingWrites,1);assert.equal(r.legacyEmailPreserved,true);
 assert.equal(r.captureRequests,0);assert.equal(r.messagesSent,0);assert.equal(r.automaticBackupsActivated,false);assert.equal(r.logoutVerified,true);assert.equal(r.attemptsBeforeActivation,2);
 assert.equal(f.calls.filter(c=>c[0]==='PUT').length,1);assert.ok(f.calls.every(c=>!c[1].includes('capture')&&!c[1].includes('send-now')));
 for(const privateText of ['invented-password','invented-session','private-destination'])assert.equal(JSON.stringify(r).includes(privateText),false);
});
test('already disabled legacy configuration is verified without writing again',async()=>{
 const f=fake({enabled:false}),r=await handover(env(),f);assert.equal(r.success,true);assert.equal(r.settingWrites,0);
});
test('another revision or failed capacity checks stop before changing the old configuration',async()=>{
 for(const opt of [{wrongRevision:true},{badReadiness:true}]){const f=fake(opt),r=await handover(env(),f);assert.equal(r.success,false);assert.equal(r.settingWrites,0);}
});
test('uncertain setting writes are never retried and raw failures are omitted',async()=>{
 const f=fake({uncertainWrite:true}),r=await handover(env(),f);assert.equal(r.success,false);assert.equal(r.settingWrites,1);assert.equal(r.logoutVerified,true);
 assert.equal(f.calls.filter(c=>c[0]==='PUT').length,1);assert.equal(JSON.stringify(r).includes('PRIVATE_ERROR'),false);
});
test('reruns, other refs, missing authorization and provider credentials fail before HTTP',async()=>{
 for(const change of [{GITHUB_RUN_ATTEMPT:'2'},{GITHUB_REF:'refs/heads/main'},{GITHUB_EVENT_NAME:'workflow_dispatch'},
  {MARAN_HANDOVER_AUTHORIZATION:''},{MARAN_HANDOVER_EXPECTED_REVISION:'bad'},{SMOKE_TEST_PASSWORD:''},{RAILWAY_TOKEN:'invented'}]){
  const r=await handover({...env(),...change},{fetchImpl:()=>assert.fail('HTTP forbidden')});assert.equal(r.requests,0);assert.equal(r.success,false);
 }
});
