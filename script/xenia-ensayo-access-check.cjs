"use strict";
const assert = require("node:assert/strict");
const { chromium, expect } = require("@playwright/test");
const CONTROL = "https://app.xeniapms.com", PMS = "https://ensayo.qa.xeniapms.com";
const CONTROL_REVISION = "04f4ce52d97a569786fdd71f9265a75afb35bac9";
const PMS_REVISION = process.env.ENSAYO_EXPECTED_PMS_REVISION || "";
let readQuotaProof;
const PROPERTY = "d779ecbf-b470-45e3-999f-102b1e3d7c98";
const USERNAME = "admin.ensayo.20261216";
let browser, context, step = "preflight", csrf = "", loggedIn = false, enteredPms = false;
async function read(origin, path) {
  const response = await context.request.get(origin + path, { timeout: 8000 });
  assert.equal(response.status(), 200);
  return response.json();
}
async function closeOwnSessions() {
  if (!context || !loggedIn) return false;
  if (enteredPms) {
    const r = await context.request.post(PMS + "/api/auth/logout", { headers: { Origin: PMS }, data: {}, timeout: 8000 });
    assert.equal(r.status(), 200);
    enteredPms = false;
  }
  const session = await read(CONTROL, "/api/session");
  assert.equal(session.user.username, USERNAME);
  const r = await context.request.post(CONTROL + "/api/logout", {
    headers: { Origin: CONTROL, "X-CSRF-Token": session.csrfToken || csrf }, data: {}, timeout: 8000,
  });
  assert.equal(r.status(), 200);
  loggedIn = false;
  return true;
}
(async () => {
  if (process.env.ENSAYO_READONLY_ACCESS_ENABLED !== "true") {
    console.log(JSON.stringify({status:"xenia_ensayo_readonly_access_disabled"})); return;
  }
  const deadline = Date.parse(process.env.ENSAYO_ACCESS_VALID_UNTIL || "");
  assert.ok(Number.isFinite(deadline) && deadline > Date.now() && deadline - Date.now() <= 25*60*1000);
  assert.match(PMS_REVISION, /^[a-f0-9]{40}$/);
  assert.equal(process.env.RAILWAY_SERVICE_ID, "4b8d9bf7-b1f3-42e6-87ab-ed53d1fd6c62");
  assert.equal(process.env.RAILWAY_PROJECT_ID, "04d6392e-514a-4a35-963e-1322c0671eb7");
  assert.equal(process.env.RAILWAY_ENVIRONMENT_ID, "4d702160-f43b-4fb4-b47d-d5531cfae523");
  assert.equal(process.env.RAILWAY_SERVICE_NAME, "xenia-ensayo-circuito-20261216");
  assert.equal(process.env.ENSAYO_PHASE, "access");
  assert.equal(process.env.ENSAYO_READONLY_ACCESS_ENABLED, "true");
  assert.equal(process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0", false);
  assert.equal(process.env.PLAYWRIGHT_IGNORE_HTTPS_ERRORS === "true", false);
  assert.equal(typeof process.env.ENSAYO_PASSWORD, "string");
  assert.ok(process.env.ENSAYO_PASSWORD.length >= 32 && Buffer.byteLength(process.env.ENSAYO_PASSWORD) <= 72);
  for (const [name, value] of Object.entries(process.env))
    if (value && (/^(OWNER_|XENIA_INITIAL_ADMIN_)/.test(name) || /(^|_)DATABASE_URL$/.test(name) || /^(PGPASSWORD|POSTGRES_PASSWORD|OPENAI_API_KEY|ANTHROPIC_API_KEY|RESEND_API_KEY)$/.test(name)))
      throw Error("broad_credentials");
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy;
  browser = await chromium.launch({ headless: true, executablePath: "/usr/bin/chromium", ...(proxy ? { proxy: { server: proxy } } : {}), args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  context = await browser.newContext({ locale: "es-AR", timezoneId: "America/Argentina/Buenos_Aires", viewport: { width: 1280, height: 900 } });
  await context.route("**/*", route => {
    const req = route.request(), u = new URL(req.url());
    const originOk = [CONTROL, PMS].includes(u.origin) && !u.username && !u.password;
    const allowedPost = req.method() === "POST" && (u.origin === CONTROL && ["/api/login", "/api/logout"].includes(u.pathname) || u.origin === PMS && u.pathname === "/api/auth/logout");
    return originOk && (["GET", "HEAD", "OPTIONS"].includes(req.method()) || allowedPost) ? route.continue() : route.abort();
  });
  step = "control_health";
  assert.equal((await read(CONTROL, "/healthz")).revision, CONTROL_REVISION);
  step = "pms_health";
  const health = await read(PMS, "/healthz");
  console.log(JSON.stringify({ status: "xenia_ensayo_readonly_health_checked", revisionMatches: health.revision === PMS_REVISION,
    propertyMatches: health.propertyId === PROPERTY, statusOk: health.status === "ok", validationMode: health.mode === "commercial_validation",
    productionDisabled: health.readyForProduction === false, proxyConfigured: !!proxy }));
  assert.equal(health.revision, PMS_REVISION); assert.equal(health.propertyId, PROPERTY);
  assert.equal(health.status, "ok"); assert.equal(health.mode, "commercial_validation"); assert.equal(health.readyForProduction, false);
  const page = await context.newPage(); page.setDefaultTimeout(10000); page.setDefaultNavigationTimeout(20000);
  step = "synthetic_login";
  await page.goto(CONTROL, { waitUntil: "domcontentloaded" });
  await page.locator("#username").fill(USERNAME); await page.locator("#password").fill(process.env.ENSAYO_PASSWORD);
  const pending = page.waitForResponse(r => r.url() === CONTROL + "/api/login" && r.request().method() === "POST");
  await page.locator("#login-form .primary").click();
  const response = await pending; assert.equal(response.status(), 200);
  const identity = await response.json(); loggedIn = true; csrf = identity.csrfToken;
  assert.equal(identity.user.username, USERNAME); assert.equal(identity.user.platformAdmin, false);
  await expect(page.locator("#workspace")).toBeVisible();
  const properties = await read(CONTROL, "/api/properties");
  assert.equal(properties.length, 1); assert.equal(properties[0].id, PROPERTY);
  assert.equal(properties[0].status, "active");
  assert.equal((await context.request.get(CONTROL + "/api/admin/backup-status")).status(), 403);
  step = "sso";
  await expect(page.locator("#property-selector")).toHaveValue(PROPERTY);
  await page.locator("#open-pms").click();
  await expect(page).toHaveURL(PMS + "/planning"); enteredPms = true;
  await expect(page.getByTestId("xenia-pms-context")).toContainText("DATOS FICTICIOS");
  await expect(page.getByTestId("xenia-pms-context")).toContainText("Validación comercial");
  step = "authenticated_reads";
  const actor = await read(PMS, "/api/auth/me");
  assert.equal(actor.username, "xenia." + identity.user.id); assert.equal(actor.isActive, "true");
  const rooms = await read(PMS, "/api/rooms"); assert.ok(Array.isArray(rooms)); assert.ok(rooms.length > 0);
  step = "bounded_read_quota";
  await page.close();
  const quotaStart = Date.now();
  let successfulReads = 0, retryAfter = 0;
  for (let i = 0; i < 515; i++) {
    assert.ok(Date.now() - quotaStart < 55000, "quota_check_exceeded_one_window");
    const response = await context.request.get(PMS + "/api/rooms", { timeout: 8000 });
    if (response.status() === 429) {
      retryAfter = Number(response.headers()["retry-after"]);
      break;
    }
    assert.equal(response.status(), 200);
    successfulReads++;
  }
  assert.ok(successfulReads > 0 && successfulReads < 515);
  assert.ok(retryAfter > 0 && retryAfter <= 60);
  assert.equal((await context.request.get(PMS + "/api/rooms", { timeout: 8000 })).status(), 429);
  const permissions = await read(PMS, "/api/permissions/mine");
  assert.equal(permissions.role, "admin");
  assert.equal((await read(PMS, "/api/auth/me")).id, actor.id);
  readQuotaProof = { verified:true, successfulReads, retryAfter, permissionsAvailable:true };
  step = "close_synthetic_sessions";
  const sessionClosed = await closeOwnSessions();
  console.log(JSON.stringify({ status: "xenia_ensayo_readonly_access_verified", revision: PMS_REVISION, controlRevision: CONTROL_REVISION, readQuotaVerified: readQuotaProof.verified,
    readQuotaSuccessfulReads: readQuotaProof.successfulReads, readQuotaRetryAfter: readQuotaProof.retryAfter, permissionsAvailable: readQuotaProof.permissionsAvailable, propertyId: PROPERTY,
    scopedAccount: true, principalMatches: true, globalAdministrationDenied: true, authenticatedReads: true,
    sessionClosed, operationalWrites: 0, providerCalls: 0, productionReady: false }));
})().catch(async error => {
  let sessionClosed = false;
  try { sessionClosed = await closeOwnSessions(); } catch { /* Only the synthetic session is eligible for cleanup. */ }
  console.log(JSON.stringify({ status: "xenia_ensayo_readonly_access_needs_attention", step, code: "check_failed", sessionClosed,
    timedOut: typeof error?.message === "string" && /timeout/i.test(error.message) }));
  process.exitCode = 1;
}).finally(async () => { await context?.close(); await browser?.close(); });
