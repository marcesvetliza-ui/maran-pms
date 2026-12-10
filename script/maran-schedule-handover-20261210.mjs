import { open } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const BASE='https://maranpms.com.ar';
const ROUTES=new Set(['GET /api/health','POST /api/auth/login','POST /api/auth/logout',
  'GET /api/admin/backup/offsite','POST /api/admin/backup/offsite/check',
  'GET /api/admin/backup/config','PUT /api/admin/backup/config']);
class Failure extends Error { constructor(code){super(code);this.code=code;} }
const stop=code=>{throw new Failure(code);};
async function body(response){
  if(response.status===204)return null;
  let size=0;const chunks=[];
  for await(const part of response.body||[]){size+=part.length;if(size>32768)stop('RESPONSE_LIMIT');chunks.push(Buffer.from(part));}
  try{return JSON.parse(Buffer.concat(chunks,size));}catch{stop('INVALID_RESPONSE');}
}
// No capture, restore, email or provider credentials. The only setting mutation
// disables the legacy SQL attachment schedule; the existing email is preserved.
export async function handover(env,{fetchImpl=fetch}={}){
  const report={kind:'maran-schedule-handover',success:false,requests:0,settingWrites:0,
    captureRequests:0,messagesSent:0,automaticBackupsActivated:false,logoutVerified:false};
  let cookie='';
  const request=async(method,route,value)=>{
    if(!ROUTES.has(method+' '+route)||++report.requests>10)stop('REQUEST_SCOPE_REJECTED');
    if(method==='PUT'&&++report.settingWrites>1)stop('SECOND_SETTING_WRITE_REJECTED');
    const response=await fetchImpl(BASE+route,{method,redirect:'error',signal:AbortSignal.timeout(route.endsWith('/check')?120000:20000),
      headers:{accept:'application/json','content-type':'application/json',origin:BASE,'sec-fetch-site':'same-origin',...(cookie?{cookie}:{})},
      body:value===undefined?undefined:JSON.stringify(value)});
    return {response,data:await body(response)};
  };
  const health=async()=>{
    const h=await request('GET','/api/health');
    if(h.response.status!==200||h.data.status!=='ok'||h.data.database!=='ok'||h.data.revision!==env.MARAN_HANDOVER_EXPECTED_REVISION)stop('EXPECTED_REVISION_NOT_HEALTHY');
  };
  try{
    if(env.MARAN_HANDOVER_AUTHORIZATION!=='maran-scheduled-handover-20261210'||env.GITHUB_RUN_ATTEMPT!=='1'||
      env.GITHUB_REF!=='refs/heads/test/maran-offsite-live-check-20261209'||env.GITHUB_EVENT_NAME!=='push'||
      !/^[a-f0-9]{40}$/.test(env.MARAN_HANDOVER_EXPECTED_REVISION||''))stop('HANDOVER_AUTHORIZATION_REQUIRED');
    if(fetchImpl!==fetch&&env.MARAN_HANDOVER_SYNTHETIC!=='invented-transport-only')stop('SYNTHETIC_TRANSPORT_REJECTED');
    if(['DATABASE_URL','RAILWAY_TOKEN','MARAN_BACKUP_ALERT_RESEND_API_KEY','MARAN_R2_SECRET_ACCESS_KEY','MARAN_BACKUP_ENCRYPTION_KEY'].some(k=>env[k]))stop('CREDENTIAL_SCOPE_REJECTED');
    if(typeof env.SMOKE_TEST_PASSWORD!=='string'||!env.SMOKE_TEST_PASSWORD||env.SMOKE_TEST_PASSWORD.length>4096)stop('EXISTING_LOGIN_UNAVAILABLE');
    await health();
    const auth=await request('POST','/api/auth/login',{username:'admin',password:env.SMOKE_TEST_PASSWORD});
    cookie=auth.response.headers.get('set-cookie')?.split(';')[0]||'';
    if(!/^[A-Za-z0-9_.-]{1,64}=[^;\r\n]+$/.test(cookie))cookie='';
    if(auth.response.status!==200||auth.data.role!=='admin'||!auth.data.id||auth.data.pending2FA||!cookie)stop('ADMIN_LOGIN_NOT_CONFIRMED');
    const state=await request('GET','/api/admin/backup/offsite'),s=state.data;
    if(state.response.status!==200||!s.available||!s.configured||s.active||s.automatic!==false||s.schedule?.enabled!==false||
      s.limits?.bucket!==5*1024**3||s.schedule?.automaticLimits?.total!==64*1024**2||s.limits?.attemptsPerDay!==3||
      !Number.isSafeInteger(s.attemptsToday)||s.attemptsToday<0||s.attemptsToday>3)stop('SOURCE_HANDOVER_STATE_REJECTED');
    report.attemptsBeforeActivation=s.attemptsToday;
    const ready=await request('POST','/api/admin/backup/offsite/check',{}),r=ready.data;
    if(ready.response.status!==200||r.ok!==true||r.automatic!==false||r.restorationVerified!==false||
      !Number.isSafeInteger(r.databaseBytes)||r.databaseBytes<0||r.databaseBytes>256*1024**2||
      !Number.isSafeInteger(r.files?.bytes)||r.files.bytes<0||r.files.bytes>32*1024**2||
      !Number.isSafeInteger(r.bucketBytes)||r.bucketBytes<0||r.bucketBytes+64*1024**2+32768>5*1024**3)stop('AUTOMATIC_CAPACITY_NOT_CONFIRMED');
    report.preflight={databaseBytes:r.databaseBytes,filesBytes:r.files.bytes,bucketBytes:r.bucketBytes};
    const before=await request('GET','/api/admin/backup/config');
    if(before.response.status!==200||typeof before.data.enabled!=='boolean'||typeof before.data.email!=='string')stop('LEGACY_STATE_NOT_CONFIRMED');
    report.legacyPreviouslyEnabled=before.data.enabled;
    if(before.data.enabled){
      const changed=await request('PUT','/api/admin/backup/config',{enabled:false});
      if(changed.response.status!==200||changed.data.success!==true)stop('LEGACY_DISABLE_NOT_ACKNOWLEDGED');
    }
    const after=await request('GET','/api/admin/backup/config');
    if(after.response.status!==200||after.data.enabled!==false||after.data.email!==before.data.email)stop('LEGACY_DISABLE_NOT_VERIFIED');
    report.legacyDisabled=true;report.legacyEmailPreserved=true;
    await health();report.sourceRevision=env.MARAN_HANDOVER_EXPECTED_REVISION;
  }catch(error){report.error=error instanceof Failure?error.code:'NETWORK_OR_PROTOCOL_FAILURE_NO_RETRY';}
  finally{
    if(cookie){try{const out=await request('POST','/api/auth/logout',{});report.logoutVerified=[200,204].includes(out.response.status);}catch{}}
    cookie='';
  }
  report.success=report.legacyDisabled===true&&report.logoutVerified&&!report.error;
  return report;
}
async function main(){
  const file=await open('maran-schedule-handover-result.json','wx',0o600);
  try{const r=await handover(process.env);await file.writeFile(JSON.stringify(r,null,2)+'\n');await file.sync();console.log(JSON.stringify(r,null,2));if(!r.success)process.exitCode=1;}
  finally{await file.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(()=>{console.error('HANDOVER_REPORT_FAILED');process.exitCode=1;});
