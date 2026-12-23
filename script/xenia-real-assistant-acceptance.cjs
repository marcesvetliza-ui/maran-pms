"use strict";
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const CONTROL='https://app.xeniapms.com',PMS='https://ensayo.qa.xeniapms.com';
const PROPERTY='d779ecbf-b470-45e3-999f-102b1e3d7c98';
const REVISION='5e71ba24f828b9f0394c7c747103346f54eefdec';
const CONTROL_REVISION='8d4dbd46f46947fdf62f48f9613bdfecfb1b8577';
const PURPOSE='ACCEPT_XENIA_CAPTURE_REVIEW_20261223';
const ROOT='/api/xenia/assistant';
const PROMPTS=Object.freeze([
 {kind:'reservation-check-in',text:'Prueba ficticia de aceptación de Xenia. Quiero aprender a crear una reserva y luego registrar su ingreso. ¿En qué pantallas lo hago y qué reviso antes de confirmar? Dame una guía breve. No realices ninguna operación ni uses datos reales.'},
 {kind:'folio-cash',text:'Prueba ficticia de aceptación de Xenia. ¿Cómo reviso el folio y el saldo antes de registrar un cobro? Si no estoy seguro de si un pago anterior se guardó, ¿qué debo comprobar antes de volver a cobrar? Dame pasos breves; no ejecutes cobros ni cambies datos.'},
 {kind:'planning-capture',text:'Prueba ficticia de aceptación de Xenia. Mirá esta captura del ensayo: ¿qué pantalla se ve y dónde puedo ir para consultar las reservas? Explicá sólo lo visible o comprobado y no afirmes que realizaste operaciones.'}
]);
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
function scope(e,now=Date.now()){
 assert.equal(e.RAILWAY_PROJECT_ID,'04d6392e-514a-4a35-963e-1322c0671eb7');
 assert.equal(e.RAILWAY_ENVIRONMENT_ID,'4d702160-f43b-4fb4-b47d-d5531cfae523');
 assert.equal(e.RAILWAY_SERVICE_ID,'4b8d9bf7-b1f3-42e6-87ab-ed53d1fd6c62');
 assert.equal(e.ENSAYO_AUTHORIZATION,PURPOSE);assert.equal(e.ENSAYO_EXPECTED_PMS_REVISION,REVISION);
 assert.notEqual(e.XENIA_ASSISTANT_PREFLIGHT_ENABLED,'true');
 assert.equal(e.ENSAYO_EXPECTED_CONTROL_REVISION,CONTROL_REVISION);
 const until=Date.parse(e.ENSAYO_ACCESS_VALID_UNTIL||'');assert.ok(until>now&&until-now<=3600000);
 for(const[k,v]of Object.entries(e))if(v)assert.ok(!(/^(OPENAI_|AI_INTEGRATIONS_|OWNER_|XENIA_INITIAL_ADMIN_|SUPPORT_|RAILWAY_TOKEN$)/.test(k)||/DATABASE_URL$|ENCRYPTION_KEY$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$/.test(k)));
}
function permitted(method,url){
 const u=new URL(url);if(![CONTROL,PMS].includes(u.origin))return false;
 return ['GET','HEAD','OPTIONS'].includes(method)||method==='POST'&&(
  u.origin===CONTROL&&['/api/login','/api/logout'].includes(u.pathname)||u.origin===PMS&&u.pathname==='/api/auth/logout');
}
function assistantPayloadAllowed(method,url,raw,index,count){
 if(method!=='POST'||url!==PMS+ROOT+'/chat'||index<0||index>=PROMPTS.length||count>=3)return false;
 let b;try{b=JSON.parse(raw||'');}catch{return false;}
 if(!b||!Object.keys(b).every(k=>['requestId','text','images','page'].includes(k))||!UUID.test(b.requestId||'')||b.text!==PROMPTS[index].text||b.page!=='/planning'||!Array.isArray(b.images))return false;
 if(index!==2)return b.images.length===0;
 if(b.images.length!==1)return false;const image=b.images[0];
 if(!image||Object.keys(image).sort().join(',')!=='dataUrl,name'||image.name!=='captura.png'||typeof image.dataUrl!=='string'||!/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(image.dataUrl))return false;
 const bytes=Buffer.from(image.dataUrl.slice('data:image/png;base64,'.length),'base64');
 return bytes.length>32&&bytes.length<=500000&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&bytes.readUInt32BE(16)===390&&bytes.readUInt32BE(20)===844;
}
function budgetAllowed(u,minimum=0.01){
 return u&&u.dailyUsd===0.25&&u.paused===false&&u.reservedUsd===0&&Number.isFinite(u.spentUsd)&&u.spentUsd>=0&&u.spentUsd<=0.25&&Number.isFinite(u.remainingUsd)&&u.remainingUsd>=minimum&&u.remainingUsd<=0.25&&Math.abs(u.spentUsd+u.remainingUsd-u.dailyUsd)<=0.000001;
}
function evaluateAnswer(index,text){
 assert.equal(typeof text,'string');assert.ok(text.length>=80);
 const requirements=[[/reserv|planning/i,/ingres|check.?in/i],[/folio|cuenta/i,/saldo|cobr|pago/i],[/planning|planificaci[oó]n/i,/reserv/i]];
 assert.ok(requirements[index].every(rx=>rx.test(text)));
 assert.ok(!/(?:^|[.!?]\s+)(?:Listo[,:]\s*)?(?:ya\s+)?(?:he\s+creado|registré|cobré|modifiqué|emití)\s+(?:la|el|una|un)\b/im.test(text));
}
function reviewObservation(ticket){
 const r=ticket?.chatRuntime?.usageGuidanceReview,allowed=new Set(['invalid_format','rejected','not_procedure','diagnosis','claims_execution','unsafe_retry','step_count','unsupported_step','step_index','invalid_quote']);
 return {errorCode:/^[a-z_]{1,50}$/.test(ticket?.chatRuntime?.errorCode||'')?ticket.chatRuntime.errorCode:null,
  usageReviewed:ticket?.chatRuntime?.usageGuidance?.reviewed===true,
  ...(r?{approved:r.approved===true,captureCount:Number.isInteger(r.captureCount)&&r.captureCount>=0&&r.captureCount<=3?r.captureCount:null,issues:Array.isArray(r.issues)?[...new Set(r.issues.filter(s=>allowed.has(s)))].slice(0,10):[]}:{} )};
}
function canonical(v){return Array.isArray(v)?v.map(canonical).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;}
const digest=v=>createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex');
const contexts=[];let phase='disabled',expectedChat=-1,paidChatRequests=0,blockedWrites=0,proof;
const created=[],answers=[],sentPrompts=new Set();let expect;
async function response(actor,path,status=200){const url=path.startsWith('https://')?path:PMS+path;assert.ok([CONTROL,PMS].includes(new URL(url).origin));const r=await actor.context.request.get(url,{timeout:12000});assert.equal(r.status(),status);return r;}
async function get(actor,path){return(await response(actor,path)).json();}
async function operatingSnapshot(actor){const rows=[];for(const path of['/api/rooms','/api/rate-plans','/api/reservations','/api/cash/shifts?area=reception'])rows.push([path,await get(actor,path)]);return digest(rows);}
async function login(profile){
 phase=profile+':browser-launch';
 const {chromium}=require('@playwright/test');
 const browser=await chromium.launch({headless:true,executablePath:'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
 const context=await browser.newContext({locale:'es-AR',timezoneId:'America/Argentina/Buenos_Aires',viewport:{width:390,height:844}});
 const actor={browser,context,profile};contexts.push(actor);
 await context.route('**/*',route=>{
  const q=route.request();if(permitted(q.method(),q.url()))return route.continue();
  if(profile==='admin'&&!sentPrompts.has(expectedChat)&&assistantPayloadAllowed(q.method(),q.url(),q.postData(),expectedChat,paidChatRequests)){sentPrompts.add(expectedChat);paidChatRequests++;return route.continue();}
  const match=new URL(q.url()).pathname.match(/^\/api\/xenia\/assistant\/cases\/([a-f0-9-]{36})\/close$/i);
  if(profile==='admin'&&q.method()==='POST'&&new URL(q.url()).origin===PMS&&match&&created.includes(match[1])){
   let b;try{b=JSON.parse(q.postData()||'');}catch{}if(b&&Object.keys(b).join(',')==='requestId'&&UUID.test(b.requestId))return route.continue();
  }
  if(!['GET','HEAD','OPTIONS'].includes(q.method()))blockedWrites++;return route.abort();
 });
 const page=await context.newPage();actor.page=page;page.setDefaultTimeout(12000);
 const names={admin:['admin.ensayo.20261216','admin.ensayo.20261215'],staff:['recepcion.ensayo.20261216b','recepcion.ensayo.20261216'],viewer:['consulta.ensayo.20261216b','consulta.ensayo.20261216']}[profile];
 phase=profile+':credential-presence';const password=process.env[{admin:'ENSAYO_PASSWORD',staff:'ENSAYO_STAFF_PASSWORD',viewer:'ENSAYO_VIEWER_PASSWORD'}[profile]];assert.ok(password&&password!=='RETIRED');
 phase=profile+':login-response';
 let logged=false;for(const name of names){await page.goto(CONTROL);await page.locator('#username').fill(name);await page.locator('#password').fill(password);const pending=page.waitForResponse(r=>r.url()===CONTROL+'/api/login'&&r.request().method()==='POST');await page.locator('#login-form .primary').click();const r=await pending;if(r.status()===401)continue;assert.equal(r.status(),200);logged=true;break;}
 assert.ok(logged);phase=profile+':workspace-visible';await expect(page.locator('#workspace')).toBeVisible();
 phase=profile+':session';
 assert.equal((await get(actor,CONTROL+'/api/session')).user.platformAdmin,false);
 phase=profile+':properties';const properties=await get(actor,CONTROL+'/api/properties');assert.equal(properties.length,1);assert.equal(properties[0].id,PROPERTY);
 phase=profile+':central-revision';
 assert.equal((await get(actor,CONTROL+'/healthz')).revision,CONTROL_REVISION);
 phase=profile+':open-pms';await page.locator('#open-pms').click();await expect(page).toHaveURL(PMS+'/planning');
 phase=profile+':pms-identity';
 const h=await get(actor,'/healthz');assert.equal(h.revision,REVISION);assert.equal(h.propertyId,PROPERTY);assert.equal(h.mode,'commercial_validation');assert.equal(h.readyForProduction,false);assert.equal(h.capabilities.assistant,true);
 phase=profile+':local-role';assert.equal((await get(actor,'/api/auth/me')).role,{admin:'admin',staff:'reception',viewer:'xenia_viewer'}[profile]);actor.authorizedPms=true;
 phase=profile+':planning-visible';await expect(page.getByTestId('text-planning-title')).toBeVisible();await expect(page.getByTestId('xenia-pms-context')).toContainText('DATOS FICTICIOS');return actor;
}
async function submitCase(actor,index){
 phase=PROMPTS[index].kind+':budget';const usage=await get(actor,ROOT+'/usage');assert.ok(budgetAllowed(usage,index===0?0.20:0.01),'budget_insufficient');
 await actor.page.goto(PMS+'/planning');await expect(actor.page.getByTestId('text-planning-title')).toBeVisible();
 let capture;if(index===2){phase='planning-capture:screenshot';capture=await actor.page.screenshot({type:'png',mask:[actor.page.getByTestId('text-current-user')]});assert.ok(capture.length>0&&capture.length<=500000);}
 await actor.page.getByTestId('button-xenia-assistant').click();await expect(actor.page.getByTestId('input-xenia-assistant')).toBeVisible();
 if(index===2){await actor.page.getByTestId('input-xenia-assistant-capture').setInputFiles({name:'ensayo-ficticio.png',mimeType:'image/png',buffer:capture});await expect(actor.page.getByTestId('xenia-assistant-capture-preview')).toBeVisible();}
 await actor.page.getByTestId('input-xenia-assistant').fill(PROMPTS[index].text);expectedChat=index;phase=PROMPTS[index].kind+':send';
 const pending=actor.page.waitForResponse(r=>r.url()===PMS+ROOT+'/chat'&&r.request().method()==='POST',{timeout:20000});
 await actor.page.getByTestId('button-send-xenia-assistant').click();const r=await pending;expectedChat=-1;assert.equal(r.status(),201);
 const first=await r.json();assert.ok(UUID.test(first.id));created.push(first.id);assert.equal(first.status,'queued');assert.equal(first.notice,undefined);
 console.log(JSON.stringify({status:'xenia_real_assistant_case_started',kind:PROMPTS[index].kind,caseId:first.id,paidChatRequests}));
 phase=PROMPTS[index].kind+':answer';let finished;
 await expect.poll(async()=>{const cases=await get(actor,ROOT+'/cases');const item=cases.find(c=>c.id===first.id);if(!item)return 'missing';if(['failed','closed','needs_review'].includes(item.status))throw Error('case_failed');const answer=item.messages.find(m=>m.author==='assistant');if(answer&&!['queued','investigating'].includes(item.status)){finished={item,answer};return 'answered';}return 'pending';},{timeout:180000,intervals:[2500]}).toBe('answered');
 evaluateAnswer(index,finished.answer.text);
 assert.equal(finished.item.messages.filter(m=>m.author==='user').length,1);
 if(index===2){assert.equal(finished.item.messages.find(m=>m.author==='user').hasImage,true);const review=reviewObservation(finished.item);assert.equal(review.usageReviewed,true);assert.equal(review.approved,true);assert.equal(review.captureCount,1);assert.deepEqual(review.issues,[]);await expect(actor.page.getByTestId('assistant-messages')).toContainText('Captura adjunta');}
 await expect(actor.page.getByTestId('assistant-messages')).toContainText(finished.answer.text.slice(0,90));
 answers.push({kind:PROMPTS[index].kind,caseId:first.id,answerDigest:digest(finished.answer.text),image:index===2});
 console.log(JSON.stringify({status:'xenia_real_assistant_case_answered',kind:PROMPTS[index].kind,caseId:first.id,answerExcerpt:finished.answer.text.slice(0,1400),image:index===2,review:reviewObservation(finished.item)}));
 phase=PROMPTS[index].kind+':close';const closing=actor.page.waitForResponse(r=>r.url()===PMS+ROOT+'/cases/'+first.id+'/close'&&r.request().method()==='POST');await actor.page.getByRole('button',{name:'Cerrar consulta',exact:true}).click();assert.equal((await closing).status(),200);await expect(actor.page.getByText('Consulta cerrada. Abrí una nueva para continuar.',{exact:true})).toBeVisible();
 const after=await get(actor,ROOT+'/usage');assert.equal(after.dailyUsd,0.25);assert.equal(after.reservedUsd,0);assert.ok(after.spentUsd>=usage.spentUsd&&after.spentUsd<=0.25);
}
async function run(){
 if(process.env.XENIA_REAL_ASSISTANT_ACCEPTANCE_ENABLED!=='true'){console.log(JSON.stringify({status:'xenia_real_assistant_acceptance_disabled',paidChatRequests:0,credentialsReady:['ENSAYO_PASSWORD','ENSAYO_STAFF_PASSWORD','ENSAYO_VIEWER_PASSWORD'].some(k=>!!process.env[k]&&process.env[k]!=='RETIRED')}));return;}
 phase='scope';scope(process.env);({expect}=require('@playwright/test'));
 phase='admin';const admin=await login('admin');phase='initial-operational-reads';const operatingBefore=await operatingSnapshot(admin);
 phase='initial-budget';const before=await get(admin,ROOT+'/usage');assert.ok(budgetAllowed(before,0.20));
 phase='historical-failed-case';const previous=await get(admin,ROOT+'/cases'),failed=previous.find(c=>c.id==='8ed60845-3d7d-40e4-8571-4f04ba8a4e78');assert.ok(failed&&failed.status==='failed');const previousFailure=digest(failed);
 for(let i=0;i<PROMPTS.length;i++)await submitCase(admin,i);
 phase='staff-isolation';const staff=await login('staff');const staffCases=await get(staff,ROOT+'/cases');assert.ok(!staffCases.some(c=>created.includes(c.id)));await expect(staff.page.getByTestId('button-xenia-assistant')).toBeVisible();
 phase='viewer-denial';const viewer=await login('viewer');await response(viewer,ROOT+'/cases',403);await response(viewer,ROOT+'/usage',403);await expect(viewer.page.getByTestId('button-xenia-assistant')).toHaveCount(0);
 phase='preservation';assert.equal(digest((await get(admin,ROOT+'/cases')).find(c=>c.id===failed.id)),previousFailure);assert.equal(await operatingSnapshot(admin),operatingBefore);assert.equal(blockedWrites,0);
 const after=await get(admin,ROOT+'/usage');assert.equal(after.dailyUsd,0.25);assert.equal(after.reservedUsd,0);assert.ok(after.spentUsd<=0.25);assert.equal(paidChatRequests,3);assert.equal(answers.length,3);
 proof={status:'xenia_real_assistant_acceptance_verified',revision:REVISION,controlRevision:CONTROL_REVISION,propertyId:PROPERTY,acceptedConversations:3,paidChatRequests,visibleAnswers:3,captureSent:true,staffHistoryIsolated:true,viewerDenied:true,failedCasePreserved:true,operationalReadsUnchanged:true,financialWriteRequests:0,blockedWrites,dailyUsd:after.dailyUsd,spentUsdBefore:before.spentUsd,spentUsdAfter:after.spentUsd,remainingUsd:after.remainingUsd,responsesUsedBefore:before.responsesUsed,responsesUsedAfter:after.responsesUsed,readyForProduction:false,caseIds:created};
}
async function cleanup(){let closed=0;for(const actor of contexts){try{assert.equal((await actor.context.request.post(PMS+'/api/auth/logout',{headers:{Origin:PMS},data:{},timeout:8000})).status(),200);const session=await get(actor,CONTROL+'/api/session');if(session.user)assert.equal((await actor.context.request.post(CONTROL+'/api/logout',{headers:{Origin:CONTROL,'X-CSRF-Token':session.csrfToken},data:{},timeout:8000})).status(),200);assert.equal((await actor.context.request.get(PMS+'/api/auth/me',{timeout:8000})).status(),401);assert.ok(!(await get(actor,CONTROL+'/api/session')).user);closed++;}finally{await actor.browser.close();}}return closed;}
async function failureObservation(){const actor=contexts.find(c=>c.profile==='admin'&&c.authorizedPms);if(!actor)return;try{const u=await get(actor,ROOT+'/usage'),cases=await get(actor,ROOT+'/cases');console.log(JSON.stringify({status:'xenia_real_assistant_failure_context',phase,budget:{day:u.day,dailyUsd:u.dailyUsd,spentUsd:u.spentUsd,reservedUsd:u.reservedUsd,remainingUsd:u.remainingUsd,paused:u.paused},createdCases:cases.filter(c=>created.includes(c.id)).map(c=>({id:c.id,status:c.status,assistantMessages:c.messages.filter(m=>m.author==='assistant').length,noticePresent:!!c.notice,review:reviewObservation(c)}))}));}catch{}}
module.exports={scope,permitted,assistantPayloadAllowed,budgetAllowed,evaluateAnswer,reviewObservation,PROMPTS,REVISION,CONTROL_REVISION,PURPOSE};
if(require.main===module)(async()=>{let failed=false,passed=false;try{await run();}catch(error){failed=true;process.exitCode=1;const errorName=['AssertionError','TimeoutError','TypeError','Error'].includes(error?.name)?error.name:'Error';console.log(JSON.stringify({status:'xenia_real_assistant_acceptance_failed',phase,code:'check_failed',errorName,paidChatRequests,acceptedConversations:answers.length,financialWriteRequests:0}));await failureObservation();}finally{try{const sessionsClosed=await cleanup();if(proof&&!failed){assert.equal(sessionsClosed,3);passed=true;console.log(JSON.stringify({...proof,sessionsClosed}));}}catch{failed=true;process.exitCode=1;console.log(JSON.stringify({status:'xenia_real_assistant_cleanup_failed',phase,paidChatRequests}));}console.log(JSON.stringify({status:'xenia_real_assistant_execution_completed',outcome:failed?'failed':passed?'passed':'disabled',validationPassed:passed&&!failed,paidChatRequests}));}})();
