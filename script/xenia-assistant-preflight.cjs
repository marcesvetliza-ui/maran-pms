'use strict';
const assert = require('node:assert/strict');
const {permitted,budgetAllowed,REVISION,CONTROL_REVISION} = require('./xenia-real-assistant-acceptance.cjs');
const CONTROL='https://app.xeniapms.com', PMS='https://ensayo.qa.xeniapms.com';
const PROPERTY='d779ecbf-b470-45e3-999f-102b1e3d7c98';
let phase='disabled',checks=0,blockedWrites=0,actor,expect;
function scope(e,now=Date.now()) {
 assert.equal(e.RAILWAY_PROJECT_ID,'04d6392e-514a-4a35-963e-1322c0671eb7');
 assert.equal(e.RAILWAY_ENVIRONMENT_ID,'4d702160-f43b-4fb4-b47d-d5531cfae523');
 assert.equal(e.RAILWAY_SERVICE_ID,'4b8d9bf7-b1f3-42e6-87ab-ed53d1fd6c62');
 assert.equal(e.ENSAYO_AUTHORIZATION,'INSPECT_XENIA_ASSISTANT_PREFLIGHT_20261221');
 assert.equal(e.ENSAYO_EXPECTED_PMS_REVISION,REVISION);
 assert.equal(e.ENSAYO_EXPECTED_CONTROL_REVISION,CONTROL_REVISION);
 assert.notEqual(e.XENIA_REAL_ASSISTANT_ACCEPTANCE_ENABLED,'true');
 const expiry=Date.parse(e.ENSAYO_ACCESS_VALID_UNTIL||'');assert.ok(expiry>now&&expiry-now<=3600000);
 for(const[k,v]of Object.entries(e))if(v)assert.ok(!(/^(OPENAI_|AI_INTEGRATIONS_|OWNER_|XENIA_INITIAL_ADMIN_|SUPPORT_|RAILWAY_TOKEN$)/.test(k)||/DATABASE_URL$|ENCRYPTION_KEY$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$/.test(k)));
 assert.ok(!['ENSAYO_STAFF_PASSWORD','ENSAYO_VIEWER_PASSWORD'].some(k=>e[k]&&e[k]!=='RETIRED'));
}
function check(key,ok,observed={}) {
 checks++; console.log(JSON.stringify({status:'xenia_assistant_preflight_check',check:key,passed:!!ok,observed}));
 assert.ok(ok,key);
}
async function get(origin,path) {
 assert.ok([CONTROL,PMS].includes(origin));assert.ok(path.startsWith('/api/')||path==='/healthz');
 const r=await actor.context.request.get(origin+path,{timeout:12000});
 check(phase+':http',r.status()===200,{httpStatus:r.status()});return r.json();
}
async function run() {
 phase='scope';scope(process.env);({expect}=require('@playwright/test'));
 phase='browser-launch';const {chromium}=require('@playwright/test');
 const browser=await chromium.launch({headless:true,executablePath:'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
 actor={browser};
 const context=await browser.newContext({locale:'es-AR',timezoneId:'America/Argentina/Buenos_Aires',viewport:{width:390,height:844}});actor.context=context;
 await context.route('**/*',route=>{const r=route.request();if(permitted(r.method(),r.url()))return route.continue();if(!['GET','HEAD','OPTIONS'].includes(r.method()))blockedWrites++;return route.abort();});
 const page=await context.newPage();actor.page=page;page.setDefaultTimeout(12000);
 phase='credential-presence';check(phase,!!process.env.ENSAYO_PASSWORD&&process.env.ENSAYO_PASSWORD!=='RETIRED',{configured:!!process.env.ENSAYO_PASSWORD&&process.env.ENSAYO_PASSWORD!=='RETIRED'});
 let logged=false;
 for(const [index,username]of ['admin.ensayo.20261216','admin.ensayo.20261215'].entries()){
  phase='login-page';await page.goto(CONTROL);await page.locator('#username').fill(username);await page.locator('#password').fill(process.env.ENSAYO_PASSWORD);
  phase='login-response';const pending=page.waitForResponse(r=>r.url()===CONTROL+'/api/login'&&r.request().method()==='POST');await page.locator('#login-form .primary').click();const r=await pending;
  console.log(JSON.stringify({status:'xenia_assistant_preflight_login',accountIndex:index,httpStatus:r.status()}));
  if(r.status()===401)continue;check(phase,r.status()===200,{httpStatus:r.status()});logged=true;break;
 }
 check('fixture-authentication',logged);
 phase='workspace-visible';await expect(page.locator('#workspace')).toBeVisible();check(phase,true,{matchingElements:await page.locator('#workspace').count()});
 phase='session';const session=await get(CONTROL,'/api/session');check('session-principal',session.user?.platformAdmin===false,{userPresent:!!session.user,platformAdmin:session.user?.platformAdmin??null});
 phase='properties';const properties=await get(CONTROL,'/api/properties');check('single-property-context',Array.isArray(properties)&&properties.length===1,{isArray:Array.isArray(properties),propertyCount:Array.isArray(properties)?properties.length:null});
 check('property-identity',properties[0].id===PROPERTY,{expectedPropertyPresent:properties.some(p=>p.id===PROPERTY)});
 phase='central-health';const central=await get(CONTROL,'/healthz');check('central-revision',central.revision===CONTROL_REVISION,{revision:central.revision||null});
 phase='open-pms';await page.locator('#open-pms').click();await expect(page).toHaveURL(PMS+'/planning');check(phase,true);
 phase='pms-health';const health=await get(PMS,'/healthz');
 check('pms-identity',health.revision===REVISION&&health.propertyId===PROPERTY,{revision:health.revision,propertyMatches:health.propertyId===PROPERTY});
 check('pms-validation-mode',health.mode==='commercial_validation'&&health.readyForProduction===false&&health.capabilities?.assistant===true,{mode:health.mode,readyForProduction:health.readyForProduction,assistantEnabled:health.capabilities?.assistant});
 phase='local-role';const me=await get(PMS,'/api/auth/me');check('local-administrator',me.role==='admin',{role:me.role});
 phase='planning-visible';await expect(page.getByTestId('text-planning-title')).toBeVisible();await expect(page.getByTestId('xenia-pms-context')).toContainText('DATOS FICTICIOS');check(phase,true);
 for(const [key,path]of [['rooms','/api/rooms'],['rates','/api/rate-plans'],['reservations','/api/reservations'],['cash-shifts','/api/cash/shifts?area=reception']]){phase='operational-read-'+key;await get(PMS,path);}
 phase='usage';const usage=await get(PMS,'/api/xenia/assistant/usage');
 check('budget-ready',budgetAllowed(usage,0.20),{day:usage.day,dailyUsd:usage.dailyUsd,spentUsd:usage.spentUsd,reservedUsd:usage.reservedUsd,remainingUsd:usage.remainingUsd,paused:usage.paused,responsesUsed:usage.responsesUsed});
 phase='historical-cases';const cases=await get(PMS,'/api/xenia/assistant/cases');const failed=cases.find(c=>c.id==='8ed60845-3d7d-40e4-8571-4f04ba8a4e78');
 check('historical-failed-case',failed?.status==='failed',{present:!!failed,state:failed?.status||null});
 check('no-model-or-operational-writes',blockedWrites===0,{blockedWrites});
}
async function cleanup() {
 if(!actor?.context){await actor?.browser?.close();return !actor;}
 try{
  assert.equal((await actor.context.request.post(PMS+'/api/auth/logout',{headers:{Origin:PMS},data:{},timeout:8000})).status(),200);
  const r=await actor.context.request.get(CONTROL+'/api/session',{timeout:8000}),s=await r.json();
  if(s.user)assert.equal((await actor.context.request.post(CONTROL+'/api/logout',{headers:{Origin:CONTROL,'X-CSRF-Token':s.csrfToken},data:{},timeout:8000})).status(),200);
  assert.equal((await actor.context.request.get(PMS+'/api/auth/me',{timeout:8000})).status(),401);
  const end=await actor.context.request.get(CONTROL+'/api/session',{timeout:8000});assert.ok(!(await end.json()).user);return true;
 }finally{await actor.browser.close();}
}
async function main() {
 if(process.env.XENIA_ASSISTANT_PREFLIGHT_ENABLED!=='true'){
  console.log(JSON.stringify({status:'xenia_assistant_preflight_disabled',paidChatRequests:0,credentialsReady:!!process.env.ENSAYO_PASSWORD&&process.env.ENSAYO_PASSWORD!=='RETIRED'}));return;
 }
 let passed=false,failurePhase=null,errorName=null;
 try{await run();passed=true;}catch(e){failurePhase=phase;errorName=['AssertionError','TimeoutError','TypeError','Error'].includes(e?.name)?e.name:'Error';}
 let sessionsClosed=false;try{sessionsClosed=await cleanup();}catch{process.exitCode=1;}
 if(!sessionsClosed)process.exitCode=1;
 console.log(JSON.stringify({status:'xenia_assistant_preflight_diagnosed',preflightPassed:passed,failurePhase,errorName,checks,sessionsClosed,paidChatRequests:0,operationalWriteRequests:0,blockedWrites,revision:REVISION,controlRevision:CONTROL_REVISION}));
}
module.exports={scope};if(require.main===module)void main();
