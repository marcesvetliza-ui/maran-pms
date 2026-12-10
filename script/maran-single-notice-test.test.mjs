import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAIL, sendSingleNoticeTest } from './maran-single-notice-test.mjs';

const environment=()=>({MARAN_NOTICE_TEST_SYNTHETIC:'invented-transport-only',
  MARAN_BACKUP_NOTICE_TEST_AUTHORIZATION:'send-one-reviewed-maran-notice-20261210',
  GITHUB_REF:'refs/heads/test/maran-offsite-live-check-20261209',GITHUB_RUN_ATTEMPT:'1',
  GITHUB_EVENT_NAME:'push',GITHUB_RUN_ID:'1234567890',GITHUB_SHA:'1'.repeat(40),
  MARAN_BACKUP_ALERT_RESEND_API_KEY:'re_'+'INVENTED_PRIVATE_KEY_'.repeat(3)});
test('exactly one bounded POST sends only the fixed reviewed message; acceptance does not claim inbox delivery',async()=>{
  const env=environment();let calls=0;
  const result=await sendSingleNoticeTest(env,{fetchImpl:async(url,opts)=>{
    calls++;assert.equal(url,'https://api.resend.com/emails');assert.equal(opts.method,'POST');
    assert.equal(opts.redirect,'error');assert.ok(opts.signal);assert.deepEqual(JSON.parse(opts.body),MAIL);
    assert.deepEqual(JSON.parse(opts.body).to,['Contacto@xeniapms.com']);
    assert.equal(Object.hasOwn(JSON.parse(opts.body),'attachments'),false);
    assert.equal(opts.headers.Authorization,'Bearer '+env.MARAN_BACKUP_ALERT_RESEND_API_KEY);
    return new Response('{"private-provider-data":"never recorded"}',{status:200});
  }});
  assert.equal(calls,1);assert.equal(result.requests,1);assert.equal(result.acceptedByProvider,true);
  assert.equal(result.inboxReceptionConfirmed,false);assert.equal(result.sourceRequests,0);assert.equal(result.r2Requests,0);
  assert.equal(result.automaticBackupsActivated,false);assert.equal(result.externalMonitorActivated,false);
  assert.equal(JSON.stringify(result).includes('INVENTED_PRIVATE_KEY'),false);
  assert.equal(JSON.stringify(result).includes('private-provider-data'),false);
});
test('provider rejection and ambiguous network outcomes are never retried or copied into reports',async()=>{
  for(const mode of ['rejection','network']){
    let calls=0;const result=await sendSingleNoticeTest(environment(),{fetchImpl:async()=>{
      calls++;if(mode==='network')throw Error('PRIVATE_ERROR_WITH_CREDENTIAL');
      return new Response('PRIVATE_PROVIDER_ERROR',{status:403});
    }});
    assert.equal(calls,1);assert.equal(result.retries,0);assert.equal(result.acceptedByProvider,false);
    assert.equal(result.status,mode==='network'?'unknown':'rejected');
    assert.equal(JSON.stringify(result).includes('PRIVATE_'),false);
  }
});
test('absent authorization, another ref, reruns, missing keys and recipient changes stop before network',async()=>{
  const changes=[{MARAN_BACKUP_NOTICE_TEST_AUTHORIZATION:''},{GITHUB_REF:'refs/heads/main'},
    {GITHUB_RUN_ATTEMPT:'2'},{GITHUB_EVENT_NAME:'workflow_dispatch'},{GITHUB_RUN_ID:'bad'},
    {GITHUB_SHA:'bad'},{MARAN_BACKUP_ALERT_RESEND_API_KEY:''},
    {MARAN_BACKUP_ALERT_TO:'different@example.invalid'},{MARAN_BACKUP_ALERT_FROM:'different@example.invalid'},
    {MARAN_NOTICE_TEST_SYNTHETIC:''}];
  for(const change of changes){
    const result=await sendSingleNoticeTest({...environment(),...change},{fetchImpl:()=>assert.fail('network forbidden')});
    assert.equal(result.requests,0);assert.equal(result.status,'not_started');
  }
});
test('source credentials, R2 credentials or active schedule flags reject the entire test scope',async()=>{
  for(const name of ['DATABASE_URL','PGHOST','PGDATABASE','RAILWAY_TOKEN','MARAN_R2_ACCESS_KEY_ID',
    'MARAN_R2_SECRET_ACCESS_KEY','MARAN_BACKUP_ENCRYPTION_KEY','MARAN_OFFSITE_AUTOMATIC_ENABLED','MARAN_BACKUP_MONITOR_ENABLED']){
    const result=await sendSingleNoticeTest({...environment(),[name]:'true'},{fetchImpl:()=>assert.fail('network forbidden')});
    assert.equal(result.error,'NOTICE_TEST_SCOPE_REJECTED');assert.equal(result.requests,0);
  }
});
test('the idempotency key is stable for the same execution and contains no secret',async()=>{
  const keys=[];const env=environment();
  const fake=async(_url,opts)=>{keys.push(opts.headers['Idempotency-Key']);return new Response('',{status:200});};
  await sendSingleNoticeTest(env,{fetchImpl:fake});await sendSingleNoticeTest(env,{fetchImpl:fake});
  assert.equal(keys.length,2);assert.equal(keys[0],keys[1]);assert.equal(keys[0].includes('PRIVATE'),false);
});
test('a second CLI invocation cannot send or overwrite a report that is already reserved',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'maran-notice-cli-unit-'));
  try{
    const preload=path.join(root,'block-network.mjs'),marker=path.join(root,'unexpected-network');
    await writeFile(preload,"import{writeFileSync}from'node:fs';globalThis.fetch=async()=>{writeFileSync(process.env.NOTICE_TEST_FETCH_MARKER,'blocked');throw Error('NETWORK_FORBIDDEN');};");
    const script=fileURLToPath(new URL('./maran-single-notice-test.mjs',import.meta.url));
    const run=extra=>spawnSync(process.execPath,['--import',preload,script],{cwd:root,encoding:'utf8',timeout:5000,
      env:{PATH:process.env.PATH,LANG:'C.UTF-8',NOTICE_TEST_FETCH_MARKER:marker,...extra}});
    const first=run({});assert.equal(first.status,1);assert.equal(JSON.parse(first.stdout).requests,0);
    const before=await readFile(path.join(root,'maran-notice-test-result.json'),'utf8');
    const second=run(environment());assert.equal(second.status,1);assert.match(second.stderr,/NOTICE_TEST_REPORT_FAILED/);
    assert.equal(await readFile(path.join(root,'maran-notice-test-result.json'),'utf8'),before);
    await assert.rejects(readFile(marker),error=>error.code==='ENOENT');
  }finally{await rm(root,{recursive:true,force:true});}
});
