"use strict";
const assert=require('node:assert/strict');
const {chromium,expect}=require('@playwright/test');
const CONTROL='https://app.xeniapms.com',PMS='https://ensayo.qa.xeniapms.com';
const PROPERTY='d779ecbf-b470-45e3-999f-102b1e3d7c98',REVISION='f40a5578ad9718b291219df115a5cbad1a9dd3e3';
function scope(e,now=Date.now()){
 assert.equal(e.RAILWAY_PROJECT_ID,'04d6392e-514a-4a35-963e-1322c0671eb7');assert.equal(e.RAILWAY_ENVIRONMENT_ID,'4d702160-f43b-4fb4-b47d-d5531cfae523');assert.equal(e.RAILWAY_SERVICE_ID,'4b8d9bf7-b1f3-42e6-87ab-ed53d1fd6c62');
 assert.equal(e.ENSAYO_AUTHORIZATION,'INSPECT_RECEPTION_PLANNING_20261220');assert.equal(e.ENSAYO_EXPECTED_PMS_REVISION,REVISION);
 const until=Date.parse(e.ENSAYO_ACCESS_VALID_UNTIL||'');assert.ok(until>now&&until-now<=3600000);
 assert.ok(!Object.entries(e).some(([k,v])=>v&&(/^(OPENAI_|AI_INTEGRATIONS_|OWNER_|XENIA_INITIAL_ADMIN_|SUPPORT_SHARED_SECRET$|RAILWAY_TOKEN$)/.test(k)||/DATABASE_URL$/.test(k))));
}
function permitted(method,url){let u;try{u=new URL(url);}catch{return false;}return[CONTROL,PMS].includes(u.origin)&&(['GET','HEAD','OPTIONS'].includes(method)||method==='POST'&&(u.origin===CONTROL&&['/api/login','/api/logout'].includes(u.pathname)||u.origin===PMS&&u.pathname==='/api/auth/logout'));}
function safeLocation(url){try{const u=new URL(url);return{origin:u.origin,path:u.pathname};}catch{return{origin:'unknown',path:'unknown'};}}
function safeText(value){return String(value||'').replace(/https?:\/\/[^\s)]+/g,u=>{try{const a=new URL(u);return a.origin+a.pathname;}catch{return'[url]';}}).slice(0,700);}
async function run(){
 if(process.env.DEMO_ROLE_INSPECTION_ENABLED!=='true')return{status:'xenia_role_inspection_disabled',credentialsReady:['ENSAYO_PASSWORD','ENSAYO_STAFF_PASSWORD','ENSAYO_VIEWER_PASSWORD'].some(k=>!!process.env[k]&&process.env[k]!=='RETIRED')};
 scope(process.env);const password=process.env.ENSAYO_STAFF_PASSWORD;assert.ok(password&&password!=='RETIRED');
 let browser,c,p,stage='browser',result,cleanup=false,authenticated=false;
 const runtimeErrors=[],failedRequests=[];
 try{
  browser=await chromium.launch({headless:true,executablePath:'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
  c=await browser.newContext({locale:'es-AR',timezoneId:'America/Argentina/Buenos_Aires',viewport:{width:1280,height:900}});
  await c.route('**/*',r=>permitted(r.request().method(),r.request().url())?r.continue():r.abort());
  p=await c.newPage();p.setDefaultTimeout(12000);
  p.on('pageerror',e=>{if(safeLocation(p.url()).origin===PMS&&runtimeErrors.length<8)runtimeErrors.push({name:e.name,message:safeText(e.message)});});
  p.on('requestfailed',r=>{if(safeLocation(r.url()).origin===PMS&&failedRequests.length<12)failedRequests.push({...safeLocation(r.url()),method:r.method(),reason:safeText(r.failure()?.errorText)});});
  const get=async(origin,path)=>{const r=await c.request.get(origin+path,{timeout:12000});assert.equal(r.status(),200);return r.json();};
  stage='central-login';let ok=false;
  for(const name of ['recepcion.ensayo.20261216b','recepcion.ensayo.20261216']){
   await p.goto(CONTROL);await p.locator('#username').fill(name);await p.locator('#password').fill(password);
   const waiting=p.waitForResponse(r=>r.url()===CONTROL+'/api/login'&&r.request().method()==='POST');await p.locator('#login-form .primary').click();const r=await waiting;if(r.status()===401)continue;assert.equal(r.status(),200);ok=true;break;
  }
  assert.ok(ok);await expect(p.locator('#workspace')).toBeVisible();
  assert.equal((await get(CONTROL,'/api/session')).user.platformAdmin,false);
  const properties=await get(CONTROL,'/api/properties');assert.equal(properties.length,1);assert.equal(properties[0].id,PROPERTY);
  stage='sso';await p.locator('#open-pms').click();await expect(p).toHaveURL(PMS+'/planning');
  const health=await get(PMS,'/healthz');assert.equal(health.revision,REVISION);assert.equal(health.propertyId,PROPERTY);assert.equal(health.mode,'commercial_validation');assert.equal(health.readyForProduction,false);assert.equal(health.capabilities.commercialReports,true);
  const me=await get(PMS,'/api/auth/me');authenticated=true;
  stage='planning-title';let planningTitleVisible=false,bannerFictional=false,failedExpectation=null;
  try{await expect(p.getByTestId('text-planning-title')).toBeVisible();planningTitleVisible=true;}catch(e){failedExpectation={stage,message:safeText(e.message)};}
  stage='fictional-banner';try{await expect(p.getByTestId('xenia-pms-context')).toContainText('DATOS FICTICIOS');bannerFictional=true;}catch(e){failedExpectation||={stage,message:safeText(e.message)};}
  stage='read-diagnostic';const visibleTestIds=await p.locator('[data-testid]').evaluateAll(nodes=>nodes.filter(n=>{const s=getComputedStyle(n),r=n.getBoundingClientRect();return s.visibility!=='hidden'&&s.display!=='none'&&r.width>0&&r.height>0;}).map(n=>n.getAttribute('data-testid')).filter(Boolean));
  const errorViewVisible=await p.getByTestId('button-error-retry').isVisible();
  const headings=(await p.getByRole('heading').allTextContents()).map(safeText).slice(0,8);
  const detail=errorViewVisible?await p.locator('main details pre').allTextContents():[];
  result={status:'xenia_role_inspection_completed',profile:'reception',revision:REVISION,propertyId:PROPERTY,localRole:me.role||me.user?.role||null,location:safeLocation(p.url()),planningTitleVisible,bannerFictional,errorViewVisible,headings,errorDetails:detail.map(safeText),failedExpectation,runtimeErrors,failedRequests,visibleTestIds:visibleTestIds.slice(0,90),financialWrites:0,modelCalls:0};
 }catch(e){result={status:'xenia_role_inspection_needs_attention',stage,authenticated,code:e?.code==='ERR_ASSERTION'?'assertion_failed':'inspection_failed',location:p?safeLocation(p.url()):null,runtimeErrors,failedRequests,financialWrites:0,modelCalls:0};}
 finally{
  if(c){
   try{
    await c.request.post(PMS+'/api/auth/logout',{headers:{Origin:PMS},data:{},timeout:8000});
    const sessionResponse=await c.request.get(CONTROL+'/api/session',{timeout:8000});assert.equal(sessionResponse.status(),200);const s=await sessionResponse.json();
    if(s.user)assert.equal((await c.request.post(CONTROL+'/api/logout',{headers:{Origin:CONTROL,'X-CSRF-Token':s.csrfToken},data:{},timeout:8000})).status(),200);
    assert.equal((await c.request.get(PMS+'/api/auth/me',{timeout:8000})).status(),401);cleanup=true;
   }catch{cleanup=false;}
  }
  await browser?.close();
 }
 return{...result,sessionsClosed:cleanup};
}
module.exports={scope,permitted,safeLocation};
if(require.main===module)run().then(proof=>console.log(JSON.stringify(proof))).catch(()=>{console.log(JSON.stringify({status:'xenia_role_inspection_needs_attention',stage:'scope',financialWrites:0,modelCalls:0}));process.exitCode=1;});
