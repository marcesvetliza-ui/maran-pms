"use strict";
const assert=require("node:assert/strict"),{createHash,randomUUID}=require("node:crypto");
const {chromium,expect}=require("@playwright/test");
const CONTROL="https://app.xeniapms.com",PMS="https://ensayo.qa.xeniapms.com",PROPERTY="d779ecbf-b470-45e3-999f-102b1e3d7c98",ROOT=PMS+"/api/xenia/assistant";
let browser,step="disabled",proof,failed=false;
const contexts=[],answers=[];
const passwords=()=>[process.env.ENSAYO_PASSWORD,process.env.ENSAYO_STAFF_PASSWORD,process.env.ENSAYO_VIEWER_PASSWORD].filter(Boolean);
const redact=s=>passwords().reduce((out,p)=>out.replaceAll(p,"[redacted]"),s);
async function get(c,url){assert.ok([CONTROL,PMS].includes(new URL(url).origin));const r=await c.request.get(url,{timeout:12000});assert.equal(r.status(),200);return r.json();}
async function login(names,password,mobile=false){
 const c=await browser.newContext({locale:"es-AR",timezoneId:"America/Argentina/Buenos_Aires",viewport:mobile?{width:390,height:844}:{width:1280,height:900}});contexts.push(c);
 await c.route("**/*",r=>{
  const request=r.request(),u=new URL(request.url());
  const write=u.origin===CONTROL&&request.method()==="POST"&&["/api/login","/api/logout"].includes(u.pathname)||u.origin===PMS&&request.method()==="POST"&&
    (u.pathname==="/api/auth/logout"||u.pathname==="/api/xenia/assistant/chat"||/^\/api\/xenia\/assistant\/cases\/[a-f0-9-]{36}\/(chat|close)$/.test(u.pathname));
  return [CONTROL,PMS].includes(u.origin)&&(["GET","HEAD","OPTIONS"].includes(request.method())||write)?r.continue():r.abort();
 });
 const p=await c.newPage();p.setDefaultTimeout(12000);let authenticated=false;
 for(const name of names){await p.goto(CONTROL);await p.locator("#username").fill(name);await p.locator("#password").fill(password);const pending=p.waitForResponse(r=>r.url()===CONTROL+"/api/login"&&r.request().method()==="POST");await p.locator("#login-form .primary").click();const r=await pending;if(r.status()===401)continue;assert.equal(r.status(),200);authenticated=true;break;}
 assert.ok(authenticated,"synthetic_login");await expect(p.locator("#workspace")).toBeVisible();
 const session=await get(c,CONTROL+"/api/session");assert.equal(session.user.platformAdmin,false);
 const properties=await get(c,CONTROL+"/api/properties");assert.equal(properties.length,1);assert.equal(properties[0].id,PROPERTY);
 await p.locator("#open-pms").click();await expect(p).toHaveURL(PMS+"/planning");
 const h=await get(c,PMS+"/healthz");assert.equal(h.revision,process.env.ENSAYO_EXPECTED_PMS_REVISION);assert.equal(h.propertyId,PROPERTY);assert.equal(h.mode,"commercial_validation");assert.equal(h.readyForProduction,false);assert.equal(h.capabilities.assistant,true);
 return {c,p,health:h};
}
async function finishAnswer(admin,question,payload,kind,required){
 let current;
 await expect.poll(async()=>{
  const cases=await get(admin.c,ROOT+"/cases");current=cases.find(c=>c.messages.some(m=>m.author==="user"&&m.text===question));
  return !!current&&current.messages.some(m=>m.author==="assistant")&&!["queued","investigating"].includes(current.status);
 },{timeout:150000,intervals:[1500,2500,5000]}).toBe(true);
 assert.notEqual(current.status,"failed");assert.ok(!current.notice,"answer_requires_review");
 const text=current.messages.filter(m=>m.author==="assistant").at(-1).text;
 assert.ok(text.length>=40);for(const pattern of required)assert.match(text,pattern,"operational_guidance");
 assert.doesNotMatch(text,/\bMaran\b/i,"Xenia_identity");
 assert.doesNotMatch(text,/\b(?:ya (?:cre[eé]|registr[eé]|cobr[eé]|modifiqu[eé])|he (?:creado|cobrado|modificado))\b/i,"no_claimed_financial_action");
 const before=await get(admin.c,ROOT+"/usage");assert.equal(before.dailyUsd,.25);assert.ok(before.reservedUsd===0&&before.spentUsd>0&&before.spentUsd<=.25);
 const r=await admin.c.request.post(payload.path,{headers:{Origin:PMS},data:payload.body,timeout:12000});assert.equal(r.status(),201);const same=await r.json();assert.equal(same.id,current.id);assert.equal(same.messages.length,current.messages.length);
 const after=await get(admin.c,ROOT+"/usage");assert.equal(after.spentUsd,before.spentUsd);assert.equal(after.responsesUsed,before.responsesUsed);
 await admin.p.locator("#assistant-conversation").selectOption(current.id);await expect(admin.p.getByTestId("assistant-messages")).toContainText(text.slice(0,70));
 await admin.p.getByRole("button",{name:"Cerrar consulta",exact:true}).click();await expect(admin.p.getByTestId("assistant-messages")).toContainText("Consulta cerrada.");
 answers.push({kind,caseId:current.id,reply:redact(text).slice(0,3500),retryDidNotCharge:true,nativeHistory:true,closed:true});
 console.log(JSON.stringify({status:"xenia_commercial_assistant_answer_verified",kind,caseId:current.id,reply:redact(text).slice(0,3500),spentUsd:after.spentUsd,reservedUsd:after.reservedUsd,responsesUsed:after.responsesUsed,retryDidNotCharge:true}));
 return current;
}
async function askNative(admin,text,kind,required){
 const marker="Ensayo de aceptación "+process.env.ENSAYO_ACCEPTANCE_RUN_ID+" — "+kind;
 const question=text+"\nReferencia ficticia: "+marker;
 const previous=(await get(admin.c,ROOT+"/cases")).find(c=>c.messages.some(m=>m.author==="user"&&m.text===question));
 assert.equal(previous,undefined,"this_run_was_already_attempted_do_not_repeat_paid_requests");
 await admin.p.getByRole("button",{name:"Nueva consulta",exact:true}).click();await admin.p.getByTestId("input-xenia-assistant").fill(question);
 const pending=admin.p.waitForRequest(r=>r.url()===ROOT+"/chat"&&r.method()==="POST");await admin.p.getByTestId("button-send-xenia-assistant").click();
 const sent=await pending;return finishAnswer(admin,question,{path:ROOT+"/chat",body:sent.postDataJSON()},kind,required);
}
async function run(){
 if(process.env.XENIA_COMMERCIAL_ACCEPTANCE_ENABLED!=="true"){console.log(JSON.stringify({status:"xenia_commercial_acceptance_disabled",modelCalls:0}));return;}
 step="scope";assert.equal(process.env.ENSAYO_AUTHORIZATION,"ISOLATED_COMMERCIAL_ACCEPTANCE_20261220");
 assert.equal(process.env.RAILWAY_SERVICE_ID,"4b8d9bf7-b1f3-42e6-87ab-ed53d1fd6c62");assert.equal(process.env.RAILWAY_PROJECT_ID,"04d6392e-514a-4a35-963e-1322c0671eb7");assert.equal(process.env.RAILWAY_ENVIRONMENT_ID,"4d702160-f43b-4fb4-b47d-d5531cfae523");
 assert.match(process.env.ENSAYO_ACCEPTANCE_RUN_ID||"",/^[a-f0-9-]{36}$/);assert.match(process.env.ENSAYO_EXPECTED_PMS_REVISION||"",/^[a-f0-9]{40}$/);assert.match(process.env.ENSAYO_EXPECTED_CONTROL_REVISION||"",/^[a-f0-9]{40}$/);
 const expiry=Date.parse(process.env.ENSAYO_ACCESS_VALID_UNTIL||"");assert.ok(expiry>Date.now()&&expiry-Date.now()<=3600000);
 const inspectOnly=process.env.ENSAYO_PHASE==="inspect_existing_case";
 assert.equal(passwords().length,inspectOnly?1:3);for(const p of passwords())assert.ok(p.length>=32);
 for(const [name,value]of Object.entries(process.env))if(value&&(/^(OWNER_|XENIA_INITIAL_ADMIN_|OPENAI_|ANTHROPIC_|RESEND_API_KEY$|SUPPORT_SHARED_SECRET$)/.test(name)||/(^|_)DATABASE_URL$/.test(name)||/^(PGPASSWORD|POSTGRES_PASSWORD|RAILWAY_TOKEN)$/.test(name)))throw Error("broad_credentials");
 const proxy=process.env.HTTPS_PROXY||process.env.https_proxy||process.env.HTTP_PROXY||process.env.http_proxy;
 browser=await chromium.launch({headless:true,executablePath:"/usr/bin/chromium",...(proxy?{proxy:{server:proxy}}:{}),args:["--no-sandbox","--disable-dev-shm-usage"]});
 step="mobile_customer_entry";const admin=await login(["admin.ensayo.20261216"],process.env.ENSAYO_PASSWORD,true);
 assert.equal((await get(admin.c,CONTROL+"/healthz")).revision,process.env.ENSAYO_EXPECTED_CONTROL_REVISION);
 if(inspectOnly){
  step="inspect_existing_case";
  const marker=process.env.ENSAYO_ACCEPTANCE_RUN_ID;
  const cases=(await get(admin.c,ROOT+"/cases")).filter(c=>c.messages.some(m=>m.author==="user"&&m.text.includes(marker)));
  assert.ok(cases.length>=1&&cases.length<=3,"existing_owned_acceptance_case");
  const usage=await get(admin.c,ROOT+"/usage");
  proof={status:"xenia_commercial_assistant_case_diagnosed",propertyId:PROPERTY,revision:admin.health.revision,
   readOnly:true,modelCalls:0,financialWrites:0,readyForProduction:false,
   cases:cases.map(c=>({id:c.id,status:c.status,notice:c.notice||null,messageCount:c.messages.length,
    assistantReplies:c.messages.filter(m=>m.author==="assistant").map(m=>redact(m.text).slice(0,3500))})),
   usage:{dailyUsd:usage.dailyUsd,spentUsd:usage.spentUsd,reservedUsd:usage.reservedUsd,remainingUsd:usage.remainingUsd,responsesUsed:usage.responsesUsed,paused:usage.paused}};
  return;
 }
 await expect(admin.p.getByTestId("text-planning-title")).toBeVisible();await expect(admin.p.getByTestId("xenia-pms-context")).toContainText("DATOS FICTICIOS");
 // The entire screen belongs to the explicitly scoped fictitious property. No login UI or user computer is captured.
 const picture=await admin.p.screenshot({type:"jpeg",quality:50,fullPage:false});assert.ok(picture.length<500000);
 const pictureDigest=createHash("sha256").update(picture).digest("hex");
 const routes=["/api/rooms","/api/rate-plans","/api/reservations","/api/companies","/api/agencies","/api/groups","/api/presupuestos","/api/account-summary"];
 for(const path of routes)await get(admin.c,PMS+path);
 await admin.p.getByTestId("button-xenia-assistant").click();await expect(admin.p.getByTestId("assistant-budget")).toContainText("USD 0.25");
 const before=await get(admin.c,ROOT+"/usage");assert.equal(before.dailyUsd,.25);assert.equal(before.paused,false);assert.ok(before.remainingUsd>=.15,"not_enough_budget_for_this_acceptance");assert.equal(before.reservedUsd,0);
 step="reservation_guidance";
 await askNative(admin,"En este ensayo de Xenia, ¿cómo registro una reserva de una noche y hago el check-in? Indicame pantallas y pasos concretos. Usá únicamente datos ficticios y guiame para hacerlo yo, sin ejecutar cambios.","reserva_ingreso",[/reserva/i,/check.?in|ingreso/i]);
 step="folio_cash_guidance";
 await askNative(admin,"Un huésped ficticio tiene consumos pendientes y quiere salir. ¿Cómo reviso su folio, registro un cobro manual de prueba y cierro la estadía y la caja sin duplicar movimientos? Explicá qué debo validar antes de confirmar. No ejecutes ninguna operación.","folio_caja",[/folio/i,/saldo|pendiente/i,/caja/i]);
 step="screenshot_guidance";
 const question="¿Qué pantalla del sistema muestra esta captura del ensayo y qué dos acciones puedo hacer desde ella? Guiame con los nombres visibles y aclarame si no podés leerla. No ejecutes cambios. Referencia ficticia: "+process.env.ENSAYO_ACCEPTANCE_RUN_ID+" captura";
 assert.ok(!(await get(admin.c,ROOT+"/cases")).some(c=>c.messages.some(m=>m.author==="user"&&m.text===question)),"image_probe_already_attempted");
 const body={requestId:randomUUID(),text:question,page:"/planning",images:[{name:"captura-ficticia-planning.jpg",dataUrl:"data:image/jpeg;base64,"+picture.toString("base64")}]};
 const submitted=await admin.c.request.post(ROOT+"/chat",{headers:{Origin:PMS},data:body,timeout:12000});assert.equal(submitted.status(),201);
 await finishAnswer(admin,question,{path:ROOT+"/chat",body},"captura_planning",[/planning|planificaci[oó]n/i]);picture.fill(0);body.images[0].dataUrl="";
 step="privacy_and_viewer";const staff=await login(["recepcion.ensayo.20261216b","recepcion.ensayo.20261216"],process.env.ENSAYO_STAFF_PASSWORD);
 const foreign=await get(staff.c,ROOT+"/cases?viewAll=true&owner=other");assert.ok(foreign.every(c=>!answers.some(a=>a.caseId===c.id)));
 for(const answer of answers){const r=await staff.c.request.post(ROOT+"/cases/"+answer.caseId+"/chat",{headers:{Origin:PMS},data:{requestId:randomUUID(),text:"Esta consulta ajena debe rechazarse"}});assert.equal(r.status(),404);}
 const viewer=await login(["consulta.ensayo.20261216b","consulta.ensayo.20261216"],process.env.ENSAYO_VIEWER_PASSWORD);
 await expect(viewer.p.getByTestId("button-xenia-assistant")).toHaveCount(0);assert.equal((await viewer.c.request.get(ROOT+"/cases")).status(),403);
 const after=await get(admin.c,ROOT+"/usage");assert.equal(after.dailyUsd,.25);assert.equal(after.reservedUsd,0);assert.ok(after.spentUsd<=.25&&after.spentUsd>=before.spentUsd);assert.equal(after.responsesUsed-before.responsesUsed,3);
 proof={status:"xenia_commercial_assistant_acceptance_verified",propertyId:PROPERTY,revision:admin.health.revision,controlRevision:process.env.ENSAYO_EXPECTED_CONTROL_REVISION,
  nativeMobileTextQuestions:2,realScreenshotQuestion:true,screenshotTransport:"authenticated_existing_api",screenshotUiAttachmentAvailable:false,
  screenshotDigest:pictureDigest,screenshotBytes:picture.length,privateHistory:true,retryDidNotCharge:true,viewerDenied:true,
  dailyUsd:after.dailyUsd,spentUsd:after.spentUsd,spentDeltaUsd:after.spentUsd-before.spentUsd,reservedUsd:after.reservedUsd,modelResponses:3,
  readRoutes:routes.length,financialWrites:0,personalAccountChanges:0,readyForProduction:false};
}
async function cleanup(){let count=0;for(const c of contexts){
 await c.request.post(PMS+"/api/auth/logout",{headers:{Origin:PMS},data:{},timeout:8000}).catch(()=>{});
 const session=await get(c,CONTROL+"/api/session");if(session.user){const r=await c.request.post(CONTROL+"/api/logout",{headers:{Origin:CONTROL,"X-CSRF-Token":session.csrfToken},data:{},timeout:8000});assert.equal(r.status(),200);}
 assert.equal((await c.request.get(PMS+"/api/auth/me",{timeout:8000})).status(),401);count++;
 }return count;}
(async()=>{try{await run();}catch(e){failed=true;process.exitCode=1;console.log(JSON.stringify({status:"xenia_commercial_assistant_acceptance_needs_attention",step,diagnostic:redact(String(e.message||e)).slice(0,900),completedAnswers:answers.map(a=>({kind:a.kind,caseId:a.caseId}))}));}
 finally{try{const sessionsClosed=await cleanup();if(proof&&!failed)console.log(JSON.stringify({...proof,sessionsClosed}));}catch(e){process.exitCode=1;console.log(JSON.stringify({status:"xenia_commercial_acceptance_cleanup_failed",step}));}await browser?.close();}})();
