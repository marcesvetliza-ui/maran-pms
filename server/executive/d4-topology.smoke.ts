/** GitHub-only Docker functional test. These are NOT Railway resources. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import pg from 'pg';
import {createProfileDatabases,integrity} from './d4-coordinator';
import {provisionProfile} from './d4-bootstrap';
import {workerClient} from './d4-client';
import {startProbe} from './d4-probes';
import {fingerprint} from './d4-evidence';
import {isDeepStrictEqual} from 'node:util';

async function main() {
  if(process.env.GITHUB_ACTIONS!=='true' || process.env.GITHUB_REPOSITORY!=='marcesvetliza-ui/maran-pms' ||
    process.env.GITHUB_REF!=='refs/heads/executive/etapa-2d4' || process.env.RAILWAY_ENVIRONMENT_ID ||
    process.env.D4_ENTRY!=='false')throw Error('github_docker_test_only');
  const sourceRoot=process.env.D4_SOURCE_ADMIN_URL!,historyRoot=process.env.D4_HISTORY_ADMIN_URL!;
  console.log('D4-SMOKE begin; private Docker fixture only');
  for(const url of [sourceRoot,historyRoot]) {
    const root=new pg.Pool({connectionString:url,max:1,connectionTimeoutMillis:1000});
    try {
      let ready=false;
      for(let i=0;i<40;i++) {try {await root.query('SELECT 1');ready=true;break;}catch{await new Promise(r=>setTimeout(r,500));}}
      assert.ok(ready,'disposable PostgreSQL startup');
      console.log('D4-SMOKE disposable PostgreSQL ready');
    } finally {await root.end();}
  }
  const urls=await createProfileDatabases(sourceRoot,historyRoot,66);
  console.log('D4-SMOKE empty databases created');
  const hotel=await provisionProfile({rooms:66,...urls,schema:readFileSync('dist/xenia-pms/schema.sql','utf8'),
    transport:'railway-private',receipt:JSON.parse(process.env.D4_RECEIPT!)});
  console.log('D4-SMOKE synthetic profile prepared');
  const worker=workerClient('http://executive-worker.railway.internal:8080',process.env.D4_HTTP_SECRET!);
  for(let i=0;;i++){try{await worker.clock();break;}catch{if(i>=30)throw Error('worker_startup');await new Promise(r=>setTimeout(r,500));}}
  await worker.register(hotel);
  console.log('D4-SMOKE worker registered');
  const source=new pg.Pool({connectionString:urls.sourceUrl,max:1}),history=new pg.Pool({connectionString:urls.historyUrl,max:1});
  const probe=startProbe(urls.sourceUrl,66,'railway-private',JSON.parse(process.env.D4_RECEIPT!));
  try {
    await probe.ready;const before=await fingerprint(source);
    await integrity(hotel,source,history,worker,probe,()=>{});
    let operations:Promise<unknown>|undefined;
    const result=await worker.job({rooms:66,kind:'read',cut:'2027-03-01'},e=>{
      if(e.phase==='reading')operations=probe.call('cycle',[[
        'planning','lookup','availability','create','modify','checkIn','checkOut','cashRead','cashWrite']]);
    });
    assert.equal(result.reply.status,'observed');assert.ok(operations);await operations;
    assert.ok(isDeepStrictEqual(before,await fingerprint(source)));
    console.log('D4_DOCKER_SMOKE_PASSED '+JSON.stringify({purpose:'functional preparation only',railwayExecuted:false,
      rooms:66,dates:400,node:process.version,postgres:(await source.query('SHOW server_version')).rows[0],
      independentPostgresClusters:true,operationalWritesByExecutive:0,sourceFingerprintUnchanged:true}));
  } finally {await probe.call('stop').catch(()=>probe.kill());await source.end();await history.end();}
}
void main().catch(error=>{
  const message=error instanceof Error?error.stack??error.message:String(error);
  console.error('D4_DOCKER_SMOKE_FAILED '+message
    .replace(/postgres(?:ql)?:\/\/[^\s'"<>]+/gi,'<connection-redacted>')
    .replace(/\bPASSWORD\s+'(?:[^']|'')*'/gi,"PASSWORD '<redacted>'"));
  process.exitCode=1;
});
