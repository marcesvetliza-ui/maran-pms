import { open } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const MAIL = Object.freeze({
  from:'respaldos@avisos.xeniapms.com',
  to:Object.freeze(['Contacto@xeniapms.com']),
  subject:'[Maran] Prueba de avisos de respaldos',
  text:'Este es un correo de prueba para verificar el envío de avisos de respaldos de Maran.\n\n'+
    'La prueba no informa ningún incidente ni activa la programación de copias o el monitor externo.\n'+
    'No incluye adjuntos, datos del hotel ni claves.\n\n'+
    'Si recibiste este mensaje, confirmá su recepción en la conversación donde estamos configurando los respaldos.\n',
});
const AUTHORIZATION='send-one-reviewed-maran-notice-20261210';
const REF='refs/heads/test/maran-offsite-live-check-20261209';

// One fixed recipient and one POST, without retries, source access, R2 reads,
// database connections, application startup or automatic task activation.
export async function sendSingleNoticeTest(env,{fetchImpl=fetch}={}) {
  const report={kind:'maran-single-notice-test',status:'not_started',requests:0,messagesAttempted:0,
    acceptedByProvider:false,inboxReceptionConfirmed:false,retries:0,automaticBackupsActivated:false,
    externalMonitorActivated:false,sourceRequests:0,r2Requests:0};
  const synthetic=fetchImpl!==fetch;
  if(synthetic&&env.MARAN_NOTICE_TEST_SYNTHETIC!=='invented-transport-only')return {...report,error:'SYNTHETIC_TRANSPORT_REJECTED'};
  if(env.MARAN_BACKUP_NOTICE_TEST_AUTHORIZATION!==AUTHORIZATION||env.GITHUB_REF!==REF||
    env.GITHUB_RUN_ATTEMPT!=='1'||env.GITHUB_EVENT_NAME!=='push'||!/^[0-9]{1,20}$/.test(env.GITHUB_RUN_ID||'')||
    !/^[a-f0-9]{40}$/i.test(env.GITHUB_SHA||''))return {...report,error:'NOTICE_TEST_AUTHORIZATION_REQUIRED'};
  if(['DATABASE_URL','PGHOST','PGDATABASE','RAILWAY_TOKEN','MARAN_R2_ACCESS_KEY_ID','MARAN_R2_SECRET_ACCESS_KEY','MARAN_BACKUP_ENCRYPTION_KEY'].some(k=>env[k])||
    env.MARAN_OFFSITE_AUTOMATIC_ENABLED==='true'||env.MARAN_BACKUP_MONITOR_ENABLED==='true')return {...report,error:'NOTICE_TEST_SCOPE_REJECTED'};
  // Ignore no recipient override: reject it, so the reviewed message cannot be
  // redirected by repository variables, another installation or caller input.
  if((env.MARAN_BACKUP_ALERT_TO&&env.MARAN_BACKUP_ALERT_TO!==MAIL.to[0])||
    (env.MARAN_BACKUP_ALERT_FROM&&env.MARAN_BACKUP_ALERT_FROM!==MAIL.from))return {...report,error:'NOTICE_TEST_ADDRESS_OVERRIDE_REJECTED'};
  const key=env.MARAN_BACKUP_ALERT_RESEND_API_KEY;
  if(!/^re_[A-Za-z0-9_-]{16,250}$/.test(key||''))return {...report,error:'NOTICE_TEST_KEY_MISSING'};
  report.transport=synthetic?'synthetic':'provider';report.revision=env.GITHUB_SHA;report.run=env.GITHUB_RUN_ID;
  try {
    report.requests=1;report.messagesAttempted=1;
    const response=await fetchImpl('https://api.resend.com/emails',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json',
        'Idempotency-Key':'maran-notice-test-20261210-'+env.GITHUB_RUN_ID},
      body:JSON.stringify(MAIL),
    });
    if(!Number.isInteger(response.status)||response.status<100||response.status>599)throw Error('UNTRUSTED_RESPONSE');
    report.httpStatus=response.status;
    report.acceptedByProvider=response.status>=200&&response.status<300;
    report.status=report.acceptedByProvider?'accepted':'rejected';
    if(!report.acceptedByProvider)report.error='RESEND_REJECTED';
    // No raw provider text or response headers enter logs or artifacts.
    try{await response.body?.cancel();}catch{}
  }catch{
    report.status='unknown';report.error='NOTICE_TEST_NETWORK_OUTCOME_UNKNOWN';
  }
  return report;
}

async function main() {
  // Reserve the report before the POST. A second CLI invocation in the same
  // runner fails before sending, in addition to provider idempotency protection.
  const reportFile=await open('maran-notice-test-result.json','wx',0o600);
  try {
    const result=await sendSingleNoticeTest(process.env);
    await reportFile.writeFile(JSON.stringify(result,null,2)+'\n');await reportFile.sync();
    console.log(JSON.stringify(result,null,2));
    if(!result.acceptedByProvider)process.exitCode=1;
  }finally{await reportFile.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  main().catch(()=>{console.error('NOTICE_TEST_REPORT_FAILED');process.exitCode=1;});
}
