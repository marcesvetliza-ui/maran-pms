import {spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomUUID,randomBytes} from 'node:crypto';
import {redact,validateJob} from './d4-ci.mjs';

validateJob(process.env);
const out=resolve('.evidence/executive-2d4-docker');mkdirSync(out,{recursive:true});
const privateDir=mkdtempSync(join(tmpdir(),'d4-docker-private-'));
const tag=process.env.GITHUB_SHA;
if(!/^[a-f0-9]{40}$/.test(tag))throw Error('revision');
const prefix='d4-'+randomUUID().slice(0,8),network=prefix+'-network';
const names=['pms-synthetic','pms-postgres-synthetic','executive-worker','executive-postgres-historical'];
const ids=names.map(()=>randomUUID()),workspace=randomUUID(),project=randomUUID();
const receipt={firstBillableAt:new Date().toISOString(),preexisting:[],inventory:{
  workspace:{id:workspace,name:'Xenia Executive Lab 2D4',createdForD4:true},
  project:{id:project,workspaceId:workspace,name:'executive-2d4-synthetic',createdForD4:true},
  services:names.map((name,i)=>({id:ids[i],name,projectId:project,createdForD4:true,replicas:1,region:'github-docker-fixture',vCPUs:2,memoryGB:2})),
  volumes:[],buckets:[],backups:[],publicDomains:[]}};
const appImage='executive-2d4-app:'+tag,pgImage='executive-2d4-pg:'+tag;
const containers=names.map(name=>prefix+'-'+name),secret=randomBytes(32).toString('hex');
const sourcePw=randomBytes(32).toString('hex'),historyPw=randomBytes(32).toString('hex');
let n=0;
const command=(args,timeout=120000,allowFailure=false)=>{
  const r=spawnSync('docker',args,{encoding:'utf8',timeout,maxBuffer:16*1024*1024});
  const safe=redact((r.stdout??'')+(r.stderr??''));
  writeFileSync(join(out,String(++n).padStart(3,'0')+'.log'),safe);
  if(r.status!==0 && !allowFailure)console.error(safe.slice(-10000));
  if(allowFailure && args[0]==='logs')console.log('D4 container diagnostic '+args[1]+'\n'+safe.slice(-16000));
  if(!allowFailure && r.status!==0)throw Error('docker_preparation_command_'+n+'_failed');return r;
};
const file=(name,data)=>{
  const path=join(privateDir,name);writeFileSync(path,Object.entries(data).map(([k,v])=>k+'='+v).join('\n')+'\n',{mode:0o600});return path;
};
const common={NODE_ENV:'test',D4_RECEIPT:JSON.stringify(receipt),RAILWAY_PROJECT_ID:project,
  D4_EXPECTED_SHA:tag,RAILWAY_GIT_COMMIT_SHA:tag,D4_HTTP_SECRET:secret,D4_CAP_VERIFIED:'true'};
try {
  command(['build','-f','server/executive/d4-app.Dockerfile','--build-arg','RAILWAY_GIT_COMMIT_SHA='+tag,'-t',appImage,'.'],600000);
  command(['build','-f','server/executive/d4-postgres.Dockerfile','-t',pgImage,'.'],240000);
  const volumes=JSON.parse(command(['image','inspect','--format','{{json .Config.Volumes}}',pgImage]).stdout);
  if(volumes && Object.keys(volumes).length)throw Error('unexpected_volume_metadata');
  command(['network','create',network]);
  for(const i of [1,3]) {
    const pgEnv=file('pg-'+i+'.env',{RAILWAY_SERVICE_NAME:names[i],RAILWAY_PROJECT_ID:project,D4_EXPECTED_PROJECT_ID:project,
      D4_CAP_VERIFIED:'true',D4_FIRST_BILLABLE_AT:receipt.firstBillableAt,
      POSTGRES_PASSWORD:i===1?sourcePw:historyPw});
    command(['run','-d','--name',containers[i],'--network',network,'--network-alias',names[i]+'.railway.internal',
      '--cpus','2','--memory','2g','--pids-limit','128','--env-file',pgEnv,pgImage]);
  }
  const workerEnv=file('worker.env',{...common,RAILWAY_SERVICE_ID:ids[2],D4_ROLE:'worker'});
  command(['run','-d','--name',containers[2],'--network',network,'--network-alias','executive-worker.railway.internal',
    '--cpus','2','--memory','2g','--pids-limit','128','--env-file',workerEnv,appImage]);
  const pmsEnv=file('pms.env',{...common,RAILWAY_SERVICE_ID:ids[0],D4_ENTRY:'false',D4_ROLE:'pms',
    GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:process.env.GITHUB_REPOSITORY,GITHUB_REF:process.env.GITHUB_REF,
    D4_SOURCE_ADMIN_URL:'postgresql://lab_preparer:'+sourcePw+'@pms-postgres-synthetic.railway.internal:5432/xenia_lab_root',
    D4_HISTORY_ADMIN_URL:'postgresql://lab_preparer:'+historyPw+'@executive-postgres-historical.railway.internal:5432/xenia_lab_root'});
  const result=command(['run','--name',containers[0],'--network',network,'--cpus','2','--memory','2g','--pids-limit','128',
    '--env-file',pmsEnv,appImage,'node','--import','tsx','server/executive/d4-topology.smoke.ts'],180000);
  if(!result.stdout.includes('D4_DOCKER_SMOKE_PASSED'))throw Error('missing_smoke_completion');
  writeFileSync(join(out,'summary.json'),JSON.stringify({purpose:'Docker preparation only',sha:tag,passed:true,
    railwayExecuted:false,railwaySpendUSD:0,postgresImageVolumeMetadata:volumes,
    profiles:[66,150,300].map(rooms=>({rooms,railway:'NO ENSAYADO'}))},null,2));
  console.log('Docker functional preparation PASS. Railway not executed.');
} finally {
  for(const container of containers){command(['logs',container],10000,true);command(['rm','-f',container],30000,true);}
  command(['network','rm',network],30000,true);
  rmSync(privateDir,{recursive:true,force:true});
}
