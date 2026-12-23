import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {join} from 'node:path';
import pg from 'pg';
import {provisionProfile,type PreparedHotel} from './d4-bootstrap';
import {deadlines,d4Profiles,mayStart,profileDecision,type Finding} from './d4-authority';
import type {Receipt} from './d4-watchdog';
import {workerClient} from './d4-client';
import {startProbe} from './d4-probes';
import {analyze,agenda,paired,protocol,daily} from './d4-experiment';
import {fingerprint,postgresStats,exportHistory,tracePostgres} from './d4-evidence';

type Emit=(event:string,value:unknown)=>void;
const pause=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));

export function rootConnection(value:string,which:'source'|'history') {
  const u=new URL(value),expected=which==='source'?'pms-postgres-synthetic.railway.internal':'executive-postgres-historical.railway.internal';
  if(u.protocol!=='postgresql:' || u.hostname!==expected || u.port!=='5432' || u.username!=='lab_preparer' ||
    !u.password || u.pathname!=='/xenia_lab_root' || u.search || u.hash)throw Error('synthetic_root_required');
  return u;
}
export async function createProfileDatabases(source:string,history:string,rooms:number) {
  const suffix=({66:'a',150:'b',300:'c'} as Record<number,string>)[rooms];if(!suffix)throw Error('profile');
  const result:string[]=[];
  for(const [value,which] of [[source,'source'],[history,'history']] as const) {
    const u=rootConnection(value,which),db=new pg.Pool({connectionString:u.href,max:1,connectionTimeoutMillis:3000});
    try {
      if(!(await db.query("SELECT rolsuper FROM pg_roles WHERE rolname=current_user")).rows[0].rolsuper)throw Error('synthetic_preparer_privilege');
      if((await db.query('SELECT 1 FROM pg_database WHERE datname=$1',['xenia_hotel_'+suffix])).rowCount)throw Error('existing_profile_database');
      await db.query('CREATE DATABASE xenia_hotel_'+suffix+' OWNER lab_preparer');
      u.pathname='/xenia_hotel_'+suffix;result.push(u.href);
    } finally {await db.end();}
  }
  return {sourceUrl:result[0],historyUrl:result[1]};
}

export async function integrity(hotel:PreparedHotel,source:pg.Pool,history:pg.Pool,worker:ReturnType<typeof workerClient>,
  probe:ReturnType<typeof startProbe>,emit:Emit) {
  const {rooms}=hotel,cut='2027-03-01';
  const key={id:randomUUID(),cut,purpose:'synthetic-benchmark'};
  const first=await worker.job({rooms,kind:'cycle',key});assert.equal(first.reply.status,'calculated');
  assert.equal(first.reply.metrics.sourceClosed,true);
  assert.equal((await source.query('SELECT FROM pg_stat_activity WHERE usename=$1',[new URL(hotel.source.url).username])).rowCount,0);
  const oracle=await probe.call('oracle');
  const actual=(await history.query('SELECT result FROM executive_d4_outputs WHERE capture=$1',[key.id])).rows[0].result;
  assert.ok(isDeepStrictEqual(actual,oracle.result),'original engine equivalence');
  assert.equal(actual.days.length,400);assert.equal(actual.board.length,400);
  const repeated=await worker.job({rooms,kind:'cycle',key});assert.equal(repeated.reply.status,'duplicate');
  await worker.job({rooms,kind:'read',cut});
  const role=new URL(hotel.source.url).username;
  assert.match(role,/^lab_read_[abc]$/);
  await source.query('ALTER ROLE '+role+' NOLOGIN');
  try {
    const calc=await worker.job({rooms,kind:'calculate',captureId:key.id,revision:2});assert.equal(calc.reply.status,'calculated');
    const preserve=await worker.job({rooms,kind:'preserve',key:{...key,id:randomUUID()}});assert.equal(preserve.reply.status,'complete');
    assert.equal((await source.query('SELECT FROM pg_stat_activity WHERE usename=$1',[role])).rowCount,0);
  } finally {await source.query('ALTER ROLE '+role+' LOGIN');}
  emit('integrity',{rooms,dates:400,captureId:key.id,sourceClosed:true,oracleEquivalent:true,
    calculatedWithSourceLoginRevoked:true,duplicateRecognized:true,
    interruptionRecovery:'local regression only; remote interruption checks still pending'});
  return key.id;
}

/** Only the dedicated synthetic PMS service calls this. All long work is bounded
 * by both profile and paid-resource deadlines; cleanup lives in another process. */
export async function coordinate(options:{receipt:Receipt;sourceRoot:string;historyRoot:string;secret:string;dest:string;emit:Emit}) {
  const {receipt,sourceRoot,historyRoot,secret,dest,emit}=options;
  rootConnection(sourceRoot,'source');rootConnection(historyRoot,'history');
  const lease=deadlines(receipt.firstBillableAt),worker=workerClient('http://executive-worker.railway.internal:8080',secret);
  const protocolBytes=readFileSync(new URL('./d4-protocol.json',import.meta.url));
  emit('protocol',{protocol,sha256:createHash('sha256').update(protocolBytes).digest('hex'),
    base:'a7a635aa01f52470645fa959d5848c2976f425eb',node:process.version,
    sourceScope:'synthetic only',httpReceptionValidated:false});
  const schema=readFileSync('dist/xenia-pms/schema.sql','utf8');
  let stop=false;
  for(const rooms of d4Profiles) {
    if(stop || Date.now()+protocol.profileDeadlineMinutes*60000>=lease.loadEnds) {
      emit('profile',{rooms,status:'NO ENSAYADO',reason:stop?'prior_calibration_failed':'time_reserve'});continue;
    }
    const profileEnd=Math.min(lease.loadEnds,Date.now()+protocol.profileDeadlineMinutes*60000);
    const urls=await createProfileDatabases(sourceRoot,historyRoot,rooms);
    const source=new pg.Pool({connectionString:urls.sourceUrl,max:1,connectionTimeoutMillis:3000,application_name:'d4-monitor'});
    const history=new pg.Pool({connectionString:urls.historyUrl,max:1,connectionTimeoutMillis:3000});
    let probe:ReturnType<typeof startProbe>|undefined;
    let before:Awaited<ReturnType<typeof fingerprint>>|undefined;
    try {
      const hotel=await provisionProfile({rooms,...urls,schema,transport:'railway-private',receipt});
      before=await fingerprint(source);
      emit('prepared',{rooms,scope:hotel.scope,sourceFingerprint:before,
        postgres:(await source.query('SHOW server_version')).rows[0],
        independentClusters:(await Promise.all([source,history].map(async db=>(await db.query('SELECT system_identifier::text id FROM pg_control_system()')).rows[0].id)))});
      await worker.register(hotel);
      probe=startProbe(urls.sourceUrl,rooms,'railway-private',receipt);await probe.ready;
      const captureId=await integrity(hotel,source,history,worker,probe,emit);
      // Oracle computation is not part of the operational PMS workload. Start
      // its measurement process fresh, once, before the predefined warmup.
      await probe.call('stop');probe=startProbe(urls.sourceUrl,rooms,'railway-private',receipt);await probe.ready;
      // Warm both execution paths before measuring; do not remove later tails.
      for(let i=0;i<protocol.warmupCycles;i++)await probe.call('cycle',agenda(protocol.seed+i,1));
      emit('warm',{rooms,cycles:protocol.warmupCycles});
      const startStats=await postgresStats(source);
      const calibration=await paired({rooms,kind:'calibration',probe,worker,captureId,emit,dest,
        firstBillableAt:receipt.firstBillableAt,end:Math.min(profileEnd,Date.now()+protocol.calibrationDeadlineMinutes*60000),trace:()=>tracePostgres(source)});
      const calibrationReport=await analyze(calibration.file,join(dest,rooms+'-calibration-report.json'));
      emit('analysis',{rooms,kind:'calibration',report:calibrationReport});
      if(!calibrationReport.calibrated) {
        emit('profile',{rooms,status:'D',reason:'calibration_insufficient',performanceAccepted:false});stop=true;continue;
      }
      const reports:unknown[]=[],findings:Finding[]=[];
      for(const kind of ['idle','extract','preserve','calculate','cycle','afterClose'] as const) {
        const run=await paired({rooms,kind,probe,worker,captureId,emit,dest,firstBillableAt:receipt.firstBillableAt,end:profileEnd,
          trace:()=>tracePostgres(source)});
        const report=await analyze(run.file,join(dest,rooms+'-'+kind+'-report.json'));
        emit('analysis',{rooms,kind,report});reports.push(report);
        for(const value of report.comparisons) {
          const f=value as {operation:Finding['op'];low:number;high:number;sensitivityLow:number;sensitivityHigh:number;control:{n:number}};
          findings.push({op:f.operation,scenario:kind,low:Math.min(f.low,f.sensitivityLow),high:Math.max(f.high,f.sensitivityHigh),
            samples:f.control.n,errors:0,timeouts:0});
        }
      }
      for(const regime of ['normal','peak'] as const)await daily({rooms,regime,probe,worker,emit,end:profileEnd});
      const decision=profileDecision({executed:true,calibrated:true,findings,extractionCausallyAdverse:false,specificCorrection:false});
      emit('profile',{rooms,status:decision,scope:'synthetic storage probes; full reception HTTP workflows not tested',
        sourceStatsBefore:startStats,sourceStatsAfter:await postgresStats(source),reports,
        performanceAccepted:decision==='A',pilotAuthorized:false,independentAuditPending:true});
    } catch {
      emit('profile',{rooms,status:'D',reason:'profile_failed_or_deadline',performanceAccepted:false});stop=true;
    } finally {
      if(probe)await probe.call('stop').catch(()=>{probe!.kill();});
      if(before)await fingerprint(source).then(after=>emit('source-integrity',{rooms,unchanged:isDeepStrictEqual(before,after)}),
        ()=>emit('source-integrity',{rooms,verificationFailed:true}));
      await exportHistory(history,emit,rooms).catch(()=>emit('export-failed',{rooms}));
      await source.end();await history.end();
    }
    if(!mayStart('load',Date.now(),receipt.firstBillableAt))break;
    await pause(100);
  }
  emit('finished',{at:new Date().toISOString(),performancePilotAuthorized:false,
    billingFinalizationPending:true,subscriptionCancellationPending:true});
}
