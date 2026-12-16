"use strict";
const assert=require("node:assert/strict");
const {chromium,expect}=require("@playwright/test");
const CONTROL="https://app.xeniapms.com", PMS="https://ensayo.qa.xeniapms.com";
const ORG="6c84c933-e131-4e05-a3a2-8d2925767e36", PROPERTY="d779ecbf-b470-45e3-999f-102b1e3d7c98";
const USER="admin.ensayo.20261216";
let browser,step="guard";
const mark=s=>{step=s;console.log(JSON.stringify({status:"ensayo_access_progress",step}));};
async function session(username,password){
 const context=await browser.newContext({locale:"es-AR",timezoneId:"America/Argentina/Buenos_Aires",viewport:{width:1440,height:1000}});
 await context.route("**/*",route=>[CONTROL,PMS].includes(new URL(route.request().url()).origin)?route.continue():route.abort());
 const page=await context.newPage();page.setDefaultTimeout(20000);
 await page.goto(CONTROL,{waitUntil:"domcontentloaded",timeout:30000});
 await page.locator("#username").fill(username);await page.locator("#password").fill(password);
 const pending=page.waitForResponse(r=>r.url()===CONTROL+"/api/login"&&r.request().method()==="POST");
 await page.locator("#login-form .primary").click();assert.equal((await pending).status(),200);
 await expect(page.locator("#workspace")).toBeVisible();return {page,context};
}
(async()=>{
 assert.equal(process.env.RAILWAY_SERVICE_NAME,"xenia-ensayo-validacion-20261216");
 assert.equal(process.env.ENSAYO_AUTHORIZATION,"XENIA_ENSAYO_20261215");
 assert.ok(process.env.ENSAYO_PASSWORD?.length>=32);assert.ok(process.env.OWNER_USERNAME&&process.env.OWNER_PASSWORD);
 const response=await fetch(PMS+"/healthz",{signal:AbortSignal.timeout(10000)});assert.equal(response.status,200);
 const health=await response.json();assert.equal(health.propertyId,PROPERTY);assert.equal(health.mode,"commercial_validation");assert.equal(health.readyForProduction,false);
 assert.equal(health.revision,"04c58427d484a8d48de59148f49c1fe9e57dd6e1");
 mark("strict_https_verified");
 const proxy=process.env.HTTPS_PROXY||process.env.https_proxy||process.env.HTTP_PROXY||process.env.http_proxy;
 browser=await chromium.launch({headless:true,executablePath:"/usr/bin/chromium",...(proxy?{proxy:{server:proxy}}:{}),args:["--no-sandbox","--disable-dev-shm-usage"]});
 mark("owner_access_renewal");
 const owner=await session(process.env.OWNER_USERNAME,process.env.OWNER_PASSWORD);
 const properties=await (await owner.context.request.get(CONTROL+"/api/properties")).json();
 const property=properties.find(p=>p.id===PROPERTY);assert.equal(property?.name,"Xenia Ensayo Integral");assert.equal(property.organizationId,ORG);
 await owner.page.locator("#admin-tab").click();
 await owner.page.locator("#customer-admin-organization").selectOption(ORG);
 const admins=await (await owner.context.request.get(CONTROL+"/api/admin/organizations/"+ORG+"/administrators")).json();
 assert.ok(!admins.some(a=>a.username===USER),"Inspect an existing renewal instead of changing its credentials blindly");
 await owner.page.locator("#customer-admin-name").fill("Administración del Ensayo Xenia");
 await owner.page.locator("#customer-admin-username").fill(USER);
 await owner.page.locator("#customer-admin-password").fill(process.env.ENSAYO_PASSWORD);
 const creation=owner.page.waitForResponse(r=>new URL(r.url()).pathname==="/api/admin/organizations/"+ORG+"/administrators"&&r.request().method()==="POST");
 await owner.page.locator("#customer-admin-form .primary").click();assert.equal((await creation).status(),201);
 await expect(owner.page.locator("#customer-admin-form .primary")).toBeEnabled();
 mark("new_scoped_admin_validation");
 const admin=await session(USER,process.env.ENSAYO_PASSWORD);
 const ownProperties=await (await admin.context.request.get(CONTROL+"/api/properties")).json();
 assert.equal(ownProperties.length,1);assert.equal(ownProperties[0].id,PROPERTY);
 assert.equal((await admin.context.request.get(CONTROL+"/api/admin/backup-status")).status(),403);
 mark("retire_previous_trial_staff");
 await admin.page.locator("#team-tab").click();
 await expect(admin.page.locator("#team-organization")).toHaveValue(ORG);
 for(const username of ["recepcion.ensayo.20261216","consulta.ensayo.20261216"]){
  const card=admin.page.locator("#team-list section.card").filter({hasText:username});assert.equal(await card.count(),1);
  const button=card.getByRole("button",{name:"Suspender en este cliente",exact:true});
  if(await button.count()){
   admin.page.once("dialog",d=>{assert.ok(d.message().startsWith("¿Suspender a "));void d.accept();});
   await button.click();await expect(admin.page.locator("#team-list section.card").filter({hasText:username})).toContainText("Suspendido en este cliente");
  }
 }
 mark("retire_previous_trial_admin");
 const previous=admins.find(a=>a.username==="admin.ensayo.20261215");
 if(previous){
  const row=owner.page.locator("#customer-admin-list .compact-row").filter({hasText:"admin.ensayo.20261215"});
  await expect(row).toBeVisible();
  owner.page.once("dialog",d=>{assert.ok(d.message().startsWith("¿Retirar a "));void d.accept();});
  await row.getByRole("button",{name:"Retirar administración del cliente",exact:true}).click();await expect(row).toHaveCount(0);
 }
 const verified=await (await owner.context.request.get(CONTROL+"/api/admin/organizations/"+ORG+"/administrators")).json();
 assert.equal(verified.filter(a=>a.username===USER).length,1);assert.ok(!verified.some(a=>a.username==="admin.ensayo.20261215"));
 const staff=await (await admin.context.request.get(CONTROL+"/api/organizations/"+ORG+"/users")).json();
 for(const username of ["recepcion.ensayo.20261216","consulta.ensayo.20261216"])assert.equal(staff.find(u=>u.username===username)?.active,false);
 console.log(JSON.stringify({status:"ensayo_access_renewed",propertyId:PROPERTY,organizationId:ORG,adminUsername:USER,onePropertyOnly:true,previousTrialAdminRevoked:true,previousTrialStaffSuspended:2,strictTls:true,providerCalls:0,credentialCustody:"own_trial_service_variables"}));
 await admin.context.close();await owner.context.close();
})().catch(e=>{const code=String(e?.message||"").match(/\b(?:net::ERR_[A-Z0-9_]+|ECONN[A-Z]+|ENOTFOUND)\b/)?.[0]||"check_failed";console.log(JSON.stringify({status:"ensayo_access_needs_attention",step,code}));process.exitCode=1;}).finally(async()=>{await browser?.close()});