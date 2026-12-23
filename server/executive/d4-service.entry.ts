import {createServer} from 'node:http';
import {fork} from 'node:child_process';
import {checkInventory,deadlines,d4ServiceNames,mayStart} from './d4-authority';
import {assertObservedProject,inventoryQuery,projectClient,type Receipt,type ObservedProject} from './d4-watchdog';
import {workerServer} from './d4-worker';
import {evidenceWriter} from './d4-evidence';
import {coordinate} from './d4-coordinator';

export function serviceGuard(env:NodeJS.ProcessEnv) {
  if(env.NODE_ENV!=='test' || !env.D4_RECEIPT || !env.RAILWAY_PROJECT_ID || !env.RAILWAY_SERVICE_ID ||
    env.RAILWAY_TOKEN || env.RAILWAY_API_TOKEN || env.DATABASE_URL || env.XENIA_PROPERTY_DATABASES ||
    !env.D4_EXPECTED_SHA || env.RAILWAY_GIT_COMMIT_SHA!==env.D4_EXPECTED_SHA || !/^[a-f0-9]{40}$/.test(env.D4_EXPECTED_SHA) ||
    !env.D4_HTTP_SECRET || env.D4_HTTP_SECRET.length<32 || env.D4_CAP_VERIFIED!=='true')throw Error('lab_service_required');
  const receipt=JSON.parse(env.D4_RECEIPT) as Receipt;
  checkInventory(receipt.inventory,receipt.preexisting);
  const service=receipt.inventory.services.find(s=>s.id===env.RAILWAY_SERVICE_ID);
  const expected=env.D4_ROLE==='pms'?'pms-synthetic':env.D4_ROLE==='worker'?'executive-worker':undefined;
  if(!expected || service?.name!==expected || receipt.inventory.project.id!==env.RAILWAY_PROJECT_ID ||
    !mayStart('load',Date.now(),receipt.firstBillableAt))throw Error('lab_service_identity_or_lease');
  if(!d4ServiceNames.includes(service.name as typeof d4ServiceNames[number]))throw Error('lab_service');
  return receipt;
}

async function main() {
  const receipt=serviceGuard(process.env),d=deadlines(receipt.firstBillableAt),secret=process.env.D4_HTTP_SECRET!;
  if(process.env.D4_ROLE==='worker') {
    if(process.env.D4_SOURCE_ADMIN_URL || process.env.D4_HISTORY_ADMIN_URL || process.env.D4_CLEANUP_TOKEN)
      throw Error('worker_administrative_credentials');
    workerServer(secret,d.loadEnds).listen(8080,'::',()=>console.log('D4-WORKER '+JSON.stringify({event:'ready',synthetic:true})));
    return;
  }
  const token=process.env.D4_CLEANUP_TOKEN;
  if(!token || token.length<20)throw Error('new_lab_cleanup_token_required');
  const client=projectClient(token,fetch,'workspace');
  const remote=await client(inventoryQuery,{id:receipt.inventory.project.id});
  assertObservedProject(receipt,remote.project as ObservedProject);
  const supervisor=fork(new URL('./d4-watchdog.entry.ts',import.meta.url),[],{
    execArgv:['--max-old-space-size=64','--import','tsx'],stdio:['ignore','inherit','inherit','ipc'],
    env:{PATH:process.env.PATH,NODE_ENV:'test'}
  });
  supervisor.send({receipt,token,kind:'workspace'});
  supervisor.once('close',code=>console.log('D4-SUPERVISOR '+JSON.stringify({event:'closed',code,
    externalInventoryVerificationRequired:true,subscriptionCancellationPending:true})));
  // Do not pass administrative/control credentials through the job environment.
  delete process.env.D4_CLEANUP_TOKEN;
  const health=createServer((req,res)=>{
    res.writeHead(req.url==='/health'?200:404,{'Content-Type':'application/json'});
    res.end(JSON.stringify({synthetic:true,role:'pms',loadEnabled:process.env.D4_RUN==='true'}));
  });
  health.listen(8080,'::');
  const emit=evidenceWriter('/tmp/d4-evidence');
  if(process.env.D4_RUN!=='true') {emit('waiting',{reason:'explicit_remote_run_flag_required',cleanupAt:d.exportEnds});return;}
  const sourceRoot=process.env.D4_SOURCE_ADMIN_URL,historyRoot=process.env.D4_HISTORY_ADMIN_URL;
  if(!sourceRoot || !historyRoot)throw Error('synthetic_preparer_connections_required');
  try {
    await coordinate({receipt,sourceRoot,historyRoot,secret,dest:'/tmp/d4-evidence',emit});
  } catch {emit('aborted',{reason:'coordinator_failed',manualReviewRequired:true});}
  finally {
    emit('export-ready',{at:new Date().toISOString(),cleanupAt:d.exportEnds,
      action:'Export logs externally and delete this disposable project early. Cancel only its subscription.'});
  }
}

// Importing guards in a unit test never starts a server or Railway operation.
if(process.env.D4_ENTRY==='true')void main().catch(()=>{
  console.error('D4-STARTUP '+JSON.stringify({event:'refused_or_failed',secretsOmitted:true}));process.exitCode=1;
});
