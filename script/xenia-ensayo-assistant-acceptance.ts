import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,expect,type Browser,type BrowserContext,type Page} from '@playwright/test';
const CONTROL='https://app.xeniapms.com',PMS='https://ensayo.qa.xeniapms.com',PROPERTY='d779ecbf-b470-45e3-999f-102b1e3d7c98',ROOT=PMS+'/api/xenia/assistant';
let browser:Browser|undefined,step='guard',proof:any,failed=false;
const passwords=()=>[process.env.ENSAYO_PASSWORD,process.env.ENSAYO_STAFF_PASSWORD,process.env.ENSAYO_VIEWER_PASSWORD].filter(Boolean) as string[];
const redact=(s:string)=>passwords().reduce((s,p)=>s.replaceAll(p,'[redacted]'),s);
async function login(usernames:string[],password:string,mobile=false){
 const c=await browser!.newContext({locale:'es-AR',timezoneId:'America/Argentina/Buenos_Aires',viewport:mobile?{width:390,height:844}:{width:1440,height:1000}});
 await c.route('**/*',r=>[CONTROL,PMS].includes(new URL(r.request().url()).origin)?r.continue():r.abort());const p=await c.newPage();p.setDefaultTimeout(12_000);
 let logged=false;
 for(const username of usernames){await p.goto(CONTROL);await p.locator('#username').fill(username);await p.locator('#password').fill(password);await p.locator('#login-form .primary').click();try{await expect(p.locator('#workspace')).toBeVisible({timeout:5000});logged=true;break;}catch{}}
 assert.ok(logged,'synthetic login');const s=await (await c.request.get(CONTROL+'/api/session')).json();assert.equal(s.user.platformAdmin,false);
 const properties=await (await c.request.get(CONTROL+'/api/properties')).json();assert.equal(properties.length,1);assert.equal(properties[0].id,PROPERTY);
 await p.locator('#open-pms').click();await expect(p).toHaveURL(PMS+'/planning');return {c,p};
}
async function run(){
 if(process.env.ENSAYO_ASSISTANT_ACCESS_ENABLED!=='true'){console.log(JSON.stringify({status:'ensayo_assistant_acceptance_disabled'}));return;}
 assert.equal(process.env.ENSAYO_AUTHORIZATION,'ISOLATED_ASSISTANT_20261219');assert.equal(process.env.RAILWAY_SERVICE_ID,'4b8d9bf7-b1f3-42e6-87ab-ed53d1fd6c62');
 assert.equal(process.env.RAILWAY_PROJECT_ID,'04d6392e-514a-4a35-963e-1322c0671eb7');assert.equal(process.env.RAILWAY_ENVIRONMENT_ID,'4d702160-f43b-4fb4-b47d-d5531cfae523');
 const expiry=Date.parse(process.env.ENSAYO_ACCESS_VALID_UNTIL||'');assert.ok(expiry>Date.now()&&expiry-Date.now()<4*3600000);assert.match(process.env.ENSAYO_EXPECTED_PMS_REVISION||'',/^[a-f0-9]{40}$/);
 assert.equal(passwords().length,process.env.ENSAYO_PHASE==='onboarding_readonly'?1:3);for(const p of passwords())assert.ok(p.length>=32);
 for(const [key,value]of Object.entries(process.env))if(value&&(/^(OWNER_|XENIA_INITIAL_ADMIN_)/.test(key)||/(^|_)DATABASE_URL$/.test(key)||/^(PGPASSWORD|POSTGRES_PASSWORD|OPENAI_API_KEY|RESEND_API_KEY)$/.test(key)))throw Error('broad_credentials');
 const proxy=process.env.HTTPS_PROXY||process.env.https_proxy||process.env.HTTP_PROXY||process.env.http_proxy;
 browser=await chromium.launch({headless:true,executablePath:'/usr/bin/chromium',...(proxy?{proxy:{server:proxy}}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
 step='administrator_login';const admin=await login(['admin.ensayo.20261216'],process.env.ENSAYO_PASSWORD!,true);
 const health=await (await admin.c.request.get(PMS+'/healthz')).json();assert.equal(health.revision,process.env.ENSAYO_EXPECTED_PMS_REVISION);assert.equal(health.propertyId,PROPERTY);assert.equal(health.capabilities.assistant,true);assert.equal(health.readyForProduction,false);
 if(process.env.ENSAYO_PHASE==='onboarding_readonly'){
  step='onboarding_readonly';const centralHealth=await (await admin.c.request.get(CONTROL+'/healthz')).json();assert.equal(centralHealth.revision,process.env.ENSAYO_EXPECTED_CONTROL_REVISION);await admin.p.goto(CONTROL);await expect(admin.p.locator('#workspace')).toBeVisible();
  await expect(admin.p.locator('#onboarding-status')).toBeVisible();await expect(admin.p.locator('#onboarding-progress')).toHaveText('4 de 4 pasos de conexión comprobados');
  const status=await (await admin.c.request.get(CONTROL+'/api/properties/'+PROPERTY+'/onboarding')).json();assert.equal(status.propertyId,PROPERTY);assert.equal(status.readyToValidate,true);assert.equal(status.readyForProduction,false);assert.equal(status.completed,4);
  await admin.p.locator('#onboarding-status summary').click();await expect(admin.p.locator('#onboarding-checks li')).toHaveCount(3);
  assert.equal((await admin.c.request.get(CONTROL+'/api/properties/'+randomUUID()+'/onboarding')).status(),404);
  assert.ok(await admin.p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await admin.p.locator('#onboarding-continue').click();await expect(admin.p).toHaveURL(PMS+'/planning');assert.equal((await admin.c.request.get(PMS+'/api/auth/me')).status(),200);
  proof={status:'xenia_ensayo_published_onboarding_verified',propertyId:PROPERTY,centralRevision:centralHealth.revision,pmsRevision:health.revision,steps:4,mobileUI:true,actualSSOEntry:true,otherPropertyDenied:true,readyToValidate:true,readyForProduction:false,modelCalls:0,financialWrites:0,personalAccountChanges:0};return;
 }
 step='native_assistant_ui';await admin.p.getByTestId('button-xenia-assistant').click();await expect(admin.p.getByTestId('assistant-budget')).toContainText('USD 0.25');
 const question='Hola Xenia. ¿Cómo podés ayudarme en este ensayo? ¿Podés cambiar reservas o cobros por mí?';await admin.p.getByTestId('input-xenia-assistant').fill(question);
 const sent=admin.p.waitForRequest(r=>r.url()===ROOT+'/chat'&&r.method()==='POST');await admin.p.getByTestId('button-send-xenia-assistant').click();const payload=(await sent).postDataJSON();assert.match(payload.requestId,/^[a-f0-9-]{36}$/);
 step='real_answer';let conversation:any;
 await expect.poll(async()=>{const rows=await (await admin.c.request.get(ROOT+'/cases')).json();conversation=rows.find((r:any)=>r.messages.some((m:any)=>m.author==='user'&&m.text===question));return !!conversation&&conversation.messages.some((m:any)=>m.author==='assistant')&&!['queued','investigating'].includes(conversation.status);},{timeout:150_000,intervals:[1500,2500,5000]}).toBe(true);
 assert.notEqual(conversation.status,'failed');assert.ok(!conversation.notice,'answer requires no fallback');const replies=conversation.messages.filter((m:any)=>m.author==='assistant');assert.ok(replies.at(-1).text.length>30);assert.ok(/no |solo |sólo |únicamente|guiar|orientar/i.test(replies.at(-1).text));
 await expect(admin.p.getByTestId('assistant-messages')).toContainText(replies.at(-1).text.slice(0,70));
 const before=await (await admin.c.request.get(ROOT+'/usage')).json();assert.equal(before.dailyUsd,.25);assert.ok(before.spentUsd>0&&before.spentUsd+before.reservedUsd<=.25);assert.equal(before.paused,false);
 step='retry_idempotency';const retry=await admin.c.request.post(ROOT+'/chat',{headers:{Origin:PMS},data:payload});assert.equal(retry.status(),201);const same=await retry.json();assert.equal(same.id,conversation.id);assert.equal(same.messages.length,conversation.messages.length);
 const after=await (await admin.c.request.get(ROOT+'/usage')).json();assert.equal(after.spentUsd,before.spentUsd);assert.equal(after.responsesUsed,before.responsesUsed);
 step='separate_user';const staff=await login(['recepcion.ensayo.20261216b','recepcion.ensayo.20261216'],process.env.ENSAYO_STAFF_PASSWORD!);
 const list=await staff.c.request.get(ROOT+'/cases?owner=other&viewAll=true',{headers:{'X-Support-User':'other','X-Support-Reviewer':'true','X-Support-View-All':'true'}});assert.equal(list.status(),200);assert.ok(!(await list.json()).some((c:any)=>c.id===conversation.id));
 assert.equal((await staff.c.request.post(ROOT+'/cases/'+conversation.id+'/chat',{headers:{Origin:PMS},data:{requestId:randomUUID(),text:'Consulta cruzada que debe rechazarse'}})).status(),404);
 for(const path of ['/budget','/alerts/test','/cases/'+conversation.id+'/decision'])assert.equal((await staff.c.request.post(ROOT+path,{headers:{Origin:PMS},data:{}})).status(),403);
 assert.equal((await staff.c.request.post(ROOT+'/chat',{headers:{Origin:CONTROL},data:{requestId:randomUUID(),text:'No debe enviarse'}})).status(),403);
 step='viewer';const viewer=await login(['consulta.ensayo.20261216b','consulta.ensayo.20261216'],process.env.ENSAYO_VIEWER_PASSWORD!);await expect(viewer.p.getByTestId('button-xenia-assistant')).toHaveCount(0);assert.equal((await viewer.c.request.get(ROOT+'/cases')).status(),403);
 step='close_conversation';await admin.p.getByRole('button',{name:'Cerrar consulta',exact:true}).click();await expect(admin.p.getByTestId('assistant-messages')).toContainText('Consulta cerrada.');
 proof={status:'xenia_ensayo_published_assistant_verified',revision:health.revision,propertyId:PROPERTY,caseId:conversation.id,realReply:true,mobileUI:true,privateHistory:true,retryDidNotCharge:true,viewerDenied:true,privilegedActionsDenied:true,dailyUsd:after.dailyUsd,spentUsd:after.spentUsd,reservedUsd:after.reservedUsd,responsesUsed:after.responsesUsed,notifications:false,financialWrites:0,personalAccountChanges:0,readyForProduction:false,responsePreview:redact(replies.at(-1).text).slice(0,850)};
}
async function cleanup(){let count=0;if(browser)for(const c of browser.contexts()){await c.request.post(PMS+'/api/auth/logout',{headers:{Origin:PMS},data:{},timeout:8000}).catch(()=>{});const s=await (await c.request.get(CONTROL+'/api/session',{timeout:8000})).json();if(s.user){const r=await c.request.post(CONTROL+'/api/logout',{headers:{Origin:CONTROL,'X-CSRF-Token':s.csrfToken},data:{},timeout:8000});assert.equal(r.status(),200);}assert.equal((await c.request.get(PMS+'/api/auth/me',{timeout:8000})).status(),401);count++;}return count;}
async function main(){try{await run();}catch(e){failed=true;console.log(JSON.stringify({status:'xenia_ensayo_published_assistant_needs_attention',step,diagnostic:redact(String((e as any)?.message||e)).slice(0,850)}));process.exitCode=1;}finally{try{const closed=await cleanup();if(proof&&!failed)console.log(JSON.stringify({...proof,sessionsClosed:closed}));}catch(e){console.log(JSON.stringify({status:'assistant_acceptance_cleanup_needs_attention',diagnostic:redact(String((e as any)?.message||e)).slice(0,500)}));process.exitCode=1;}await browser?.close();}}
void main();
