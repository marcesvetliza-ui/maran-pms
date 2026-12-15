"use strict";
const assert = require("node:assert/strict");
const { randomBytes, publicEncrypt, createCipheriv } = require("node:crypto");
const { chromium, expect } = require("@playwright/test");

const CONTROL = "https://app.xeniapms.com";
const PMS = "https://ensayo.qa.xeniapms.com";
const CUSTOMER = "Xenia Ensayo Interno";
const PROPERTY = "Xenia Ensayo Integral";
const SLUG = "xenia-ensayo-20261215";
const USER = "admin.ensayo.20261215";
let step = "preflight", browser;
function progress(name) { step = name; console.log(JSON.stringify({status:"ensayo_progress",step})); }

(async () => {
  assert.equal(process.env.ENSAYO_AUTHORIZATION, "XENIA_ENSAYO_20261215");
  assert.match(process.env.OWNER_USERNAME || "",/^[a-z0-9][a-z0-9._-]{2,59}$/);
  assert.ok(process.env.OWNER_PASSWORD?.length >= 12);
  assert.ok(process.env.ENSAYO_PASSWORD?.length >= 32);
  assert.ok(process.env.ENSAYO_PUBLIC_KEY?.startsWith("-----BEGIN PUBLIC KEY-----"));
  progress("browser_start");
  const proxy=process.env.HTTPS_PROXY||process.env.https_proxy||process.env.HTTP_PROXY||process.env.http_proxy;
  browser = await chromium.launch({headless:true,executablePath:"/usr/bin/chromium",...(proxy?{proxy:{server:proxy}}:{}),args:["--no-sandbox","--disable-dev-shm-usage"]});
  const context = await browser.newContext({locale:"es-AR",timezoneId:"America/Argentina/Buenos_Aires",viewport:{width:1440,height:1000}});
  const page = await context.newPage(); page.setDefaultTimeout(20000);
  let pageErrors = 0; page.on("pageerror", () => pageErrors++);
  await context.route("**/*", route => {
    const u = new URL(route.request().url());
    return [CONTROL,PMS].includes(u.origin) ? route.continue() : route.abort();
  });
  progress("central_health");
  const health=await context.request.get(CONTROL+"/healthz");
  console.log(JSON.stringify({status:"ensayo_central_health",http:health.status()}));
  assert.equal(health.status(),200);
  const liveRevision=(await health.json()).revision;
  console.log(JSON.stringify({status:"ensayo_central_revision",revision:/^[a-f0-9]{40}$/.test(liveRevision||"")?liveRevision:"unknown"}));
  assert.equal(liveRevision,"04c58427d484a8d48de59148f49c1fe9e57dd6e1");
  progress("owner_login_page");
  await page.goto(CONTROL,{waitUntil:"domcontentloaded",timeout:30000});
  progress("owner_username_field");
  await page.locator("#username").fill(process.env.OWNER_USERNAME);
  progress("owner_password_field");
  await page.locator("#password").fill(process.env.OWNER_PASSWORD);
  progress("owner_login_submit");
  const loginPending=page.waitForResponse(r=>r.url()===CONTROL+"/api/login" && r.request().method()==="POST");
  await page.locator("#login-form .primary").click();
  progress("owner_login_result");
  const loginResponse=await loginPending;
  console.log(JSON.stringify({status:"ensayo_login_response",http:loginResponse.status()}));
  assert.equal(loginResponse.status(),200);
  await expect(page.locator("#workspace")).toBeVisible();
  await expect(page.locator("#admin-tab")).toBeVisible();
  await page.locator("#admin-tab").click();
  progress("customer_create_from_panel");
  const organizations = await (await context.request.get(CONTROL+"/api/admin/organizations")).json();
  const found = organizations.filter(o=>o.name===CUSTOMER); assert.ok(found.length<=1);
  let organization=found[0];
  if (!organization) {
    await page.locator("#organization-name").fill(CUSTOMER);
    const pending=page.waitForResponse(r=>r.url()===CONTROL+"/api/admin/organizations" && r.request().method()==="POST");
    await page.locator("#organization-form .primary").click();
    const response=await pending; assert.equal(response.status(),201); organization=await response.json();
  }
  assert.match(organization.id,/^[a-f0-9-]{36}$/);
  progress("customer_admin_create_from_panel");
  await page.locator("#customer-admin-organization").selectOption(organization.id);
  const admins=await (await context.request.get(CONTROL+`/api/admin/organizations/${organization.id}/administrators`)).json();
  if (!admins.some(a=>a.username===USER)) {
    await page.locator("#customer-admin-name").fill("Administración del Ensayo Xenia");
    await page.locator("#customer-admin-username").fill(USER);
    await page.locator("#customer-admin-password").fill(process.env.ENSAYO_PASSWORD);
    const pending=page.waitForResponse(r=>r.url()===CONTROL+`/api/admin/organizations/${organization.id}/administrators` && r.request().method()==="POST");
    await page.locator("#customer-admin-form .primary").click();
    const response=await pending; assert.ok([200,201].includes(response.status()));
  }
  progress("property_create_from_panel");
  const catalog=await (await context.request.get(CONTROL+"/api/properties")).json();
  const existing=catalog.filter(p=>p.slug===SLUG || p.name===PROPERTY);
  assert.ok(existing.length<=1); let property=existing[0];
  if (property) {
    assert.equal(property.name,PROPERTY); assert.equal(property.organizationId,organization.id);
    assert.equal(property.status,"provisioning");
    const links=await (await context.request.get(CONTROL+"/api/pms/installations")).json();
    assert.ok(!links.some(l=>l.propertyId===property.id),"Existing connection must be resumed without rotation");
    await page.locator("#property-selector").selectOption(property.id);
  } else {
    await page.locator("#property-client").selectOption(organization.id);
    await page.locator("#property-storage").selectOption("pms");
    await page.locator("#new-property-name").fill(PROPERTY);
    await page.locator("#property-slug").fill(SLUG);
    for(const input of await page.locator('#property-form input[name="module"]').all()) await input.setChecked(await input.getAttribute("value")==="lodging");
    const pending=page.waitForResponse(r=>r.url()===CONTROL+"/api/admin/properties" && r.request().method()==="POST");
    await page.locator("#property-form .primary").click();
    const response=await pending; assert.ok([200,201].includes(response.status())); property=await response.json();
    assert.equal(property.status,"provisioning");
    await expect(page.locator("#property-form .primary")).toBeEnabled();
  }
  console.log(JSON.stringify({status:"ensayo_catalog_created",organizationId:organization.id,propertyId:property.id}));
  await expect(page.locator("#property-selector")).toHaveValue(property.id);
  await expect(page.locator("#pms-configuration-title")).toContainText(PROPERTY);
  progress("connection_sheet_from_panel");
  await page.locator("#admin-tab").click();
  await expect(page.locator("#pms-template")).toHaveValue("custom");
  await page.locator("#pms-mode").selectOption("commercial_validation");
  await page.locator("#pms-origin").fill(PMS);
  await page.locator("#pms-form .primary").click();
  await expect(page.locator("#pms-credentials")).toBeVisible();
  const sheet=await page.locator("#pms-connection-sheet").inputValue();
  const values=Object.fromEntries(sheet.split("\n").map(line=>{
    const i=line.indexOf("="); assert.ok(i>0); const v=line.slice(i+1); return [line.slice(0,i),v.startsWith('"')?JSON.parse(v):v];
  }));
  assert.equal(values.XENIA_PMS_PROPERTY_ID,property.id);
  assert.equal(values.XENIA_PMS_MODE,"commercial_validation");
  assert.equal(values.XENIA_PMS_ORIGIN,PMS);
  assert.equal(values.XENIA_CONTROL_ORIGIN,CONTROL);
  assert.equal(values.XENIA_PMS_PROPERTY_NAME,PROPERTY);
  assert.equal(values.XENIA_PMS_OPERATIONS_ENABLED,"true");
  const key=randomBytes(32), iv=randomBytes(12), cipher=createCipheriv("aes-256-gcm",key,iv);
  const data=Buffer.concat([cipher.update(JSON.stringify(values)),cipher.final()]);
  const sealedSetup={v:1,key:publicEncrypt({key:process.env.ENSAYO_PUBLIC_KEY,oaepHash:"sha256"},key).toString("base64"),iv:iv.toString("base64"),tag:cipher.getAuthTag().toString("base64"),data:data.toString("base64")};
  await page.locator("#pms-hide-credentials").click();
  await expect(page.locator("#pms-connection-sheet")).toHaveValue("");
  assert.equal(pageErrors,0);
  console.log(JSON.stringify({status:"xenia_ensayo_bootstrap_verified",organizationId:organization.id,propertyId:property.id,propertyName:PROPERTY,username:USER,mode:"commercial_validation",createdUsingNativePanel:true,existingPmsDatabaseWrites:0,providerCalls:0,secretsDisclosed:false,sealedSetup}));
})().catch(error=>{const code=String(error?.message||"").match(/\b(?:net::ERR_[A-Z0-9_]+|ECONN[A-Z]+|ENOTFOUND)\b/)?.[0]||"check_failed";console.log(JSON.stringify({status:"xenia_ensayo_bootstrap_needs_attention",step,code}));process.exitCode=1;}).finally(async()=>{await browser?.close();});
