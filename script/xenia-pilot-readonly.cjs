"use strict";
const assert=require('node:assert/strict'),{chromium,expect}=require('@playwright/test');
const CONTROL='https://app.xeniapms.com',PMS='https://ensayo.qa.xeniapms.com',PROPERTY='d779ecbf-b470-45e3-999f-102b1e3d7c98',ROOT=PMS+'/api/xenia/assistant';
const contexts=[];let browser,step='disabled',proof;
async function get(c,url){assert.ok([CONTROL,PMS].includes(new URL(url).origin));const r=await c.request.get(url,{timeout:12000});assert.equal(r.status(),200);return r.json();}
async function login(names,password,mobile=false){
 assert.ok(password&&password!=='RETIRED');const c=await browser.newContext({locale:'es-AR',timezoneId:'America/Argentina/Buenos_Aires',viewport:mobile?{width:390,height:844}:{width:1280,height:900}});contexts.push(c);
 await c.route('**/*',r=>{const q=r.request(),u=new URL(q.url());const write=q.method()==='POST'&&
  (u.origin===CONTROL&&['/api/login','/api/logout'].includes(u.pathname)||u.origin===PMS&&u.pathname==='/api/auth/logout');
  return[CONTROL,PMS].includes(u.origin)&&(['GET','HEAD','OPTIONS'].includes(q.method())||write)?r.continue():r.abort();});
 const p=await c.newPage();p.setDefaultTimeout(12000);let ok=false;
 for(const name of names){await p.goto(CONTROL);await p.locator('#username').fill(name);await p.locator('#password').fill(password);const pending=p.waitForResponse(r=>r.url()===CONTROL+'/api/login'&&r.request().method()==='POST');await p.locator('#login-form .primary').click();const r=await pending;if(r.status()===401)continue;assert.equal(r.status(),200);ok=true;break;}
 assert.ok(ok);await expect(p.locator('#workspace')).toBeVisible();
 assert.equal((await get(c,CONTROL+'/api/session')).user.platformAdmin,false);const properties=await get(c,CONTROL+'/api/properties');assert.equal(properties.length,1);assert.equal(properties[0].id,PROPERTY);
 await p.locator('#open-pms').click();await expect(p).toHaveURL(PMS+'/planning');
 const health=await get(c,PMS+'/healthz');assert.equal(health.revision,process.env.ENSAYO_EXPECTED_PMS_REVISION);assert.equal(health.propertyId,PROPERTY);assert.equal(health.mode,'commercial_validation');assert.equal(health.readyForProduction,false);assert.equal(health.capabilities.assistant,true);
 await expect(p.getByTestId('text-planning-title')).toBeVisible();await expect(p.getByTestId('xenia-pms-context')).toContainText('DATOS FICTICIOS');return{c,p,health};
}
async function run(){
 if(process.env.XENIA_PILOT_READONLY_ENABLED!=='true'){console.log(JSON.stringify({status:'xenia_pilot_readonly_disabled',modelCalls:0}));return;}
 step='scope';assert.equal(process.env.RAILWAY_PROJECT_ID,'04d6392e-514a-4a35-963e-1322c0671eb7');assert.equal(process.env.RAILWAY_ENVIRONMENT_ID,'4d702160-f43b-4fb4-b47d-d5531cfae523');assert.equal(process.env.RAILWAY_SERVICE_ID,'4b8d9bf7-b1f3-42e6-87ab-ed53d1fd6c62');
 assert.equal(process.env.ENSAYO_AUTHORIZATION,'READ_ONLY_PUBLISHED_ENSAYO_20261220');assert.match(process.env.ENSAYO_EXPECTED_PMS_REVISION,/^[a-f0-9]{40}$/);
 const until=Date.parse(process.env.ENSAYO_ACCESS_VALID_UNTIL||'');assert.ok(until>Date.now()&&until-Date.now()<=3600000);
 assert.ok(!Object.entries(process.env).some(([k,v])=>v&&(/^(OPENAI_|OWNER_|XENIA_INITIAL_ADMIN_|SUPPORT_SHARED_SECRET$|RAILWAY_TOKEN$)/.test(k)||/DATABASE_URL$/.test(k))));
 browser=await chromium.launch({headless:true,executablePath:'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
 step='admin';const admin=await login(['admin.ensayo.20261216','admin.ensayo.20261215'],process.env.ENSAYO_PASSWORD,true);
 const before=await get(admin.c,ROOT+'/usage');assert.equal(before.dailyUsd,.25);assert.equal(before.reservedUsd,0);
 const cases=await get(admin.c,ROOT+'/cases');assert.ok(cases.some(c=>c.id==='8ed60845-3d7d-40e4-8571-4f04ba8a4e78'&&c.status==='failed'&&c.messages.filter(m=>m.author==='assistant').length===0));
 assert.ok(cases.some(c=>c.id==='4d3782f1-65dd-4839-a348-06459279a913'&&c.messages.length>=2));
 await admin.p.getByTestId('button-xenia-assistant').click();await expect(admin.p.getByTestId('assistant-budget')).toContainText('USD 0.25');
 const routes=['/api/rooms','/api/rate-plans','/api/reservations','/api/companies','/api/agencies','/api/groups','/api/presupuestos','/api/account-summary'];for(const path of routes)await get(admin.c,PMS+path);
 step='staff';const staff=await login(['recepcion.ensayo.20261216b','recepcion.ensayo.20261216'],process.env.ENSAYO_STAFF_PASSWORD);await expect(staff.p.getByTestId('button-xenia-assistant')).toBeVisible();const foreign=await get(staff.c,ROOT+'/cases?viewAll=true&owner=other');assert.ok(foreign.every(c=>!cases.some(a=>a.id===c.id)));
 step='viewer';const viewer=await login(['consulta.ensayo.20261216b','consulta.ensayo.20261216'],process.env.ENSAYO_VIEWER_PASSWORD);await expect(viewer.p.getByTestId('button-xenia-assistant')).toHaveCount(0);assert.equal((await viewer.c.request.get(ROOT+'/cases')).status(),403);
 step='budget';const after=await get(admin.c,ROOT+'/usage');assert.equal(after.dailyUsd,.25);assert.equal(after.spentUsd,before.spentUsd);assert.equal(after.responsesUsed,before.responsesUsed);assert.equal(after.reservedUsd,0);
 proof={status:'xenia_pilot_readonly_verified',revision:admin.health.revision,propertyId:PROPERTY,readRoutes:routes.length,
  oldHistoryPreserved:true,failedAcceptancePreserved:true,staffIsolated:true,viewerDenied:true,dailyUsd:after.dailyUsd,
  spentUsd:after.spentUsd,reservedUsd:after.reservedUsd,newModelCalls:0,financialWrites:0,personalAccountChanges:0,readyForProduction:false};
}
async function cleanup(){let closed=0;for(const c of contexts){await c.request.post(PMS+'/api/auth/logout',{headers:{Origin:PMS},data:{},timeout:8000}).catch(()=>{});const session=await get(c,CONTROL+'/api/session');if(session.user)assert.equal((await c.request.post(CONTROL+'/api/logout',{headers:{Origin:CONTROL,'X-CSRF-Token':session.csrfToken},data:{},timeout:8000})).status(),200);assert.equal((await c.request.get(PMS+'/api/auth/me',{timeout:8000})).status(),401);closed++;}return closed;}
(async()=>{let failed=false;try{await run();}catch{failed=true;process.exitCode=1;console.log(JSON.stringify({status:'xenia_pilot_readonly_failed',step,code:'check_failed',newModelCalls:0,financialWrites:0}));}
 finally{try{const sessionsClosed=await cleanup();if(proof&&!failed)console.log(JSON.stringify({...proof,sessionsClosed}));}catch{process.exitCode=1;console.log(JSON.stringify({status:'xenia_pilot_readonly_cleanup_failed',step}));}await browser?.close();}})();
