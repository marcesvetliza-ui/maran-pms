import assert from 'node:assert/strict';
const CASE='f608f00d-7906-432e-8ce9-9d5c42b127d7';
const PROMPT='Prueba ficticia de aceptación de Xenia. Mirá esta captura del ensayo: ¿qué pantalla se ve y dónde puedo ir para consultar las reservas? Explicá sólo lo visible o comprobado y no afirmes que realizaste operaciones.';
async function run(){
 if(process.env.XENIA_CASE_INSPECT_ENABLED!=='true'){
  console.log(JSON.stringify({status:'xenia_case_inspect_disabled',databaseAccess:false,credentialsReady:!!process.env.ASSISTANT_DATABASE_URL&&process.env.ASSISTANT_DATABASE_URL!=='RETIRED'}));return;
 }
 assert.equal(process.env.RAILWAY_PROJECT_ID,'04d6392e-514a-4a35-963e-1322c0671eb7');
 assert.equal(process.env.RAILWAY_ENVIRONMENT_ID,'4d702160-f43b-4fb4-b47d-d5531cfae523');
 assert.equal(process.env.RAILWAY_SERVICE_ID,'78a7a0bb-056e-4c9d-8597-791797ef1c2f');
 assert.equal(process.env.XENIA_CASE_INSPECT_AUTHORIZATION,'READ_OWN_FICTIONAL_CAPTURE_CASE_20261221');
 const expires=Date.parse(process.env.XENIA_CASE_INSPECT_EXPIRES||'');assert.ok(expires>Date.now()&&expires-Date.now()<=900000);
 for(const[k,v]of Object.entries(process.env))if(v)assert.ok(!/^(OPENAI_|AI_INTEGRATIONS_|OWNER_|SUPPORT_|ENSAYO_.*PASSWORD|RAILWAY_TOKEN$)/.test(k)&&!(/DATABASE_URL$/.test(k)&&k!=='ASSISTANT_DATABASE_URL'));
 const url=new URL(process.env.ASSISTANT_DATABASE_URL||'');assert.ok(['postgres:','postgresql:'].includes(url.protocol)&&url.hostname.endsWith('.railway.internal'));
 const {default:pg}=await import('pg');const client=new pg.Client({connectionString:url.href,connectionTimeoutMillis:5000,options:'-c default_transaction_read_only=on -c statement_timeout=4000 -c idle_in_transaction_session_timeout=5000'});
 try{
  await client.connect();await client.query('BEGIN READ ONLY');assert.equal((await client.query('SHOW transaction_read_only')).rows[0].transaction_read_only,'on');
  const rows=await client.query('SELECT id,data FROM support_cases WHERE id=$1',[CASE]);assert.equal(rows.rows.length,1);
  const c=rows.rows[0].data;assert.equal(c.messages?.find(m=>m.author==='user')?.text,PROMPT);
  const calls=await client.query('SELECT status,count(*)::int AS calls,sum(reserved_micros)::text AS reserved_micros,sum(actual_micros)::text AS actual_micros,min(created_at) AS first_at,max(created_at) AS last_at FROM support_provider_calls WHERE case_id=$1 GROUP BY status',[CASE]);
  const usage=await client.query("SELECT day,spent_micros::text,reserved_micros::text FROM support_usage_days WHERE day=(now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date");
  const e=c.execution||{},i=c.investigator||{};
  const safe={caseId:CASE,status:c.status,createdAt:c.createdAt,updatedAt:c.updatedAt,messageCount:c.messages?.length||0,assistantMessages:c.messages?.filter(m=>m.author==='assistant').length||0,queued:!!c.queuedTask,errorPresent:!!c.lastError,
   chatRuntime:{id:c.chatRuntime?.id,errorCode:c.chatRuntime?.errorCode,turns:c.chatRuntime?.turns,tools:c.chatRuntime?.tools,reviews:c.chatRuntime?.reviews,inputTokens:c.chatRuntime?.inputTokens,outputTokens:c.chatRuntime?.outputTokens,elapsedMs:c.chatRuntime?.elapsedMs,usageIncomplete:c.chatRuntime?.usageIncomplete},
   execution:{outcome:e.outcome,failureCode:e.failureCode,auditReason:e.auditReason,auditSchemaIssues:e.auditSchemaIssues,elapsedMs:e.elapsedMs,calls:e.calls,tokens:e.tokens,usageIncomplete:e.usageIncomplete,stages:e.stages,researchClosure:e.researchClosure},
   investigator:{status:i.status,reason:i.reason},providerCalls:calls.rows,usage:usage.rows.map(u=>({day:u.day,spentUsd:Number(u.spent_micros)/1000000,reservedUsd:Number(u.reserved_micros)/1000000}))};
  await client.query('ROLLBACK');console.log(JSON.stringify({status:'xenia_case_inspect_verified',readOnly:true,caseCount:1,databaseWrites:0,paidChatRequests:0,observation:safe}));
 }finally{await client.end().catch(()=>{});}
}
run().catch(()=>{process.exitCode=1;console.log(JSON.stringify({status:'xenia_case_inspect_failed',paidChatRequests:0,code:'check_failed'}));});
