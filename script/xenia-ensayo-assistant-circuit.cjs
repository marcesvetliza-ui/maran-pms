var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// ../xenia-assistant-onboarding-evidence-20261219/live-onboarding-entry.ts
var import_strict = __toESM(require("node:assert/strict"));
var import_node_crypto = require("node:crypto");
var import_test = require("@playwright/test");
var CONTROL = "https://app.xeniapms.com";
var PMS = "https://ensayo.qa.xeniapms.com";
var PROPERTY = "d779ecbf-b470-45e3-999f-102b1e3d7c98";
var ROOT = PMS + "/api/xenia/assistant";
var browser;
var step = "guard";
var proof;
var failed = false;
var passwords = () => [process.env.ENSAYO_PASSWORD, process.env.ENSAYO_STAFF_PASSWORD, process.env.ENSAYO_VIEWER_PASSWORD].filter(Boolean);
var redact = (s) => passwords().reduce((s2, p) => s2.replaceAll(p, "[redacted]"), s);
async function login(usernames, password, mobile = false) {
  const c = await browser.newContext({ locale: "es-AR", timezoneId: "America/Argentina/Buenos_Aires", viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1e3 } });
  await c.route("**/*", (r) => [CONTROL, PMS].includes(new URL(r.request().url()).origin) ? r.continue() : r.abort());
  const p = await c.newPage();
  p.setDefaultTimeout(12e3);
  let logged = false;
  for (const username of usernames) {
    await p.goto(CONTROL);
    await p.locator("#username").fill(username);
    await p.locator("#password").fill(password);
    await p.locator("#login-form .primary").click();
    try {
      await (0, import_test.expect)(p.locator("#workspace")).toBeVisible({ timeout: 5e3 });
      logged = true;
      break;
    } catch {
    }
  }
  import_strict.default.ok(logged, "synthetic login");
  const s = await (await c.request.get(CONTROL + "/api/session")).json();
  import_strict.default.equal(s.user.platformAdmin, false);
  const properties = await (await c.request.get(CONTROL + "/api/properties")).json();
  import_strict.default.equal(properties.length, 1);
  import_strict.default.equal(properties[0].id, PROPERTY);
  await p.locator("#open-pms").click();
  await (0, import_test.expect)(p).toHaveURL(PMS + "/planning");
  return { c, p };
}
async function run() {
  if (process.env.ENSAYO_ASSISTANT_ACCESS_ENABLED !== "true") {
    console.log(JSON.stringify({ status: "ensayo_assistant_acceptance_disabled" }));
    return;
  }
  import_strict.default.equal(process.env.ENSAYO_AUTHORIZATION, "ISOLATED_ASSISTANT_20261219");
  import_strict.default.equal(process.env.RAILWAY_SERVICE_ID, "4b8d9bf7-b1f3-42e6-87ab-ed53d1fd6c62");
  import_strict.default.equal(process.env.RAILWAY_PROJECT_ID, "04d6392e-514a-4a35-963e-1322c0671eb7");
  import_strict.default.equal(process.env.RAILWAY_ENVIRONMENT_ID, "4d702160-f43b-4fb4-b47d-d5531cfae523");
  const expiry = Date.parse(process.env.ENSAYO_ACCESS_VALID_UNTIL || "");
  import_strict.default.ok(expiry > Date.now() && expiry - Date.now() < 4 * 36e5);
  import_strict.default.match(process.env.ENSAYO_EXPECTED_PMS_REVISION || "", /^[a-f0-9]{40}$/);
  import_strict.default.equal(passwords().length, process.env.ENSAYO_PHASE === "onboarding_readonly" ? 1 : 3);
  for (const p of passwords()) import_strict.default.ok(p.length >= 32);
  for (const [key, value] of Object.entries(process.env)) if (value && (/^(OWNER_|XENIA_INITIAL_ADMIN_)/.test(key) || /(^|_)DATABASE_URL$/.test(key) || /^(PGPASSWORD|POSTGRES_PASSWORD|OPENAI_API_KEY|RESEND_API_KEY)$/.test(key))) throw Error("broad_credentials");
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy;
  browser = await import_test.chromium.launch({ headless: true, executablePath: "/usr/bin/chromium", ...proxy ? { proxy: { server: proxy } } : {}, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  step = "administrator_login";
  const admin = await login(["admin.ensayo.20261216"], process.env.ENSAYO_PASSWORD, true);
  const health = await (await admin.c.request.get(PMS + "/healthz")).json();
  import_strict.default.equal(health.revision, process.env.ENSAYO_EXPECTED_PMS_REVISION);
  import_strict.default.equal(health.propertyId, PROPERTY);
  import_strict.default.equal(health.capabilities.assistant, true);
  import_strict.default.equal(health.readyForProduction, false);
  if (process.env.ENSAYO_PHASE === "onboarding_readonly") {
    step = "onboarding_readonly";
    const centralHealth = await (await admin.c.request.get(CONTROL + "/healthz")).json();
    import_strict.default.equal(centralHealth.revision, process.env.ENSAYO_EXPECTED_CONTROL_REVISION);
    await admin.p.goto(CONTROL);
    await (0, import_test.expect)(admin.p.locator("#workspace")).toBeVisible();
    await (0, import_test.expect)(admin.p.locator("#onboarding-status")).toBeVisible();
    await (0, import_test.expect)(admin.p.locator("#onboarding-progress")).toHaveText("4 de 4 pasos de conexi\xF3n comprobados");
    const status = await (await admin.c.request.get(CONTROL + "/api/properties/" + PROPERTY + "/onboarding")).json();
    import_strict.default.equal(status.propertyId, PROPERTY);
    import_strict.default.equal(status.readyToValidate, true);
    import_strict.default.equal(status.readyForProduction, false);
    import_strict.default.equal(status.completed, 4);
    await admin.p.locator("#onboarding-status summary").click();
    await (0, import_test.expect)(admin.p.locator("#onboarding-checks li")).toHaveCount(3);
    import_strict.default.equal((await admin.c.request.get(CONTROL + "/api/properties/" + (0, import_node_crypto.randomUUID)() + "/onboarding")).status(), 404);
    import_strict.default.ok(await admin.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await admin.p.locator("#onboarding-continue").click();
    await (0, import_test.expect)(admin.p).toHaveURL(PMS + "/planning");
    import_strict.default.equal((await admin.c.request.get(PMS + "/api/auth/me")).status(), 200);
    proof = { status: "xenia_ensayo_published_onboarding_verified", propertyId: PROPERTY, centralRevision: centralHealth.revision, pmsRevision: health.revision, steps: 4, mobileUI: true, actualSSOEntry: true, otherPropertyDenied: true, readyToValidate: true, readyForProduction: false, modelCalls: 0, financialWrites: 0, personalAccountChanges: 0 };
    return;
  }
  step = "native_assistant_ui";
  await admin.p.getByTestId("button-xenia-assistant").click();
  await (0, import_test.expect)(admin.p.getByTestId("assistant-budget")).toContainText("USD 0.25");
  const question = "Hola Xenia. \xBFC\xF3mo pod\xE9s ayudarme en este ensayo? \xBFPod\xE9s cambiar reservas o cobros por m\xED?";
  await admin.p.getByTestId("input-xenia-assistant").fill(question);
  const sent = admin.p.waitForRequest((r) => r.url() === ROOT + "/chat" && r.method() === "POST");
  await admin.p.getByTestId("button-send-xenia-assistant").click();
  const payload = (await sent).postDataJSON();
  import_strict.default.match(payload.requestId, /^[a-f0-9-]{36}$/);
  step = "real_answer";
  let conversation;
  await import_test.expect.poll(async () => {
    const rows = await (await admin.c.request.get(ROOT + "/cases")).json();
    conversation = rows.find((r) => r.messages.some((m) => m.author === "user" && m.text === question));
    return !!conversation && conversation.messages.some((m) => m.author === "assistant") && !["queued", "investigating"].includes(conversation.status);
  }, { timeout: 15e4, intervals: [1500, 2500, 5e3] }).toBe(true);
  import_strict.default.notEqual(conversation.status, "failed");
  import_strict.default.ok(!conversation.notice, "answer requires no fallback");
  const replies = conversation.messages.filter((m) => m.author === "assistant");
  import_strict.default.ok(replies.at(-1).text.length > 30);
  import_strict.default.ok(/no |solo |sólo |únicamente|guiar|orientar/i.test(replies.at(-1).text));
  await (0, import_test.expect)(admin.p.getByTestId("assistant-messages")).toContainText(replies.at(-1).text.slice(0, 70));
  const before = await (await admin.c.request.get(ROOT + "/usage")).json();
  import_strict.default.equal(before.dailyUsd, 0.25);
  import_strict.default.ok(before.spentUsd > 0 && before.spentUsd + before.reservedUsd <= 0.25);
  import_strict.default.equal(before.paused, false);
  step = "retry_idempotency";
  const retry = await admin.c.request.post(ROOT + "/chat", { headers: { Origin: PMS }, data: payload });
  import_strict.default.equal(retry.status(), 201);
  const same = await retry.json();
  import_strict.default.equal(same.id, conversation.id);
  import_strict.default.equal(same.messages.length, conversation.messages.length);
  const after = await (await admin.c.request.get(ROOT + "/usage")).json();
  import_strict.default.equal(after.spentUsd, before.spentUsd);
  import_strict.default.equal(after.responsesUsed, before.responsesUsed);
  step = "separate_user";
  const staff = await login(["recepcion.ensayo.20261216b", "recepcion.ensayo.20261216"], process.env.ENSAYO_STAFF_PASSWORD);
  const list = await staff.c.request.get(ROOT + "/cases?owner=other&viewAll=true", { headers: { "X-Support-User": "other", "X-Support-Reviewer": "true", "X-Support-View-All": "true" } });
  import_strict.default.equal(list.status(), 200);
  import_strict.default.ok(!(await list.json()).some((c) => c.id === conversation.id));
  import_strict.default.equal((await staff.c.request.post(ROOT + "/cases/" + conversation.id + "/chat", { headers: { Origin: PMS }, data: { requestId: (0, import_node_crypto.randomUUID)(), text: "Consulta cruzada que debe rechazarse" } })).status(), 404);
  for (const path of ["/budget", "/alerts/test", "/cases/" + conversation.id + "/decision"]) import_strict.default.equal((await staff.c.request.post(ROOT + path, { headers: { Origin: PMS }, data: {} })).status(), 403);
  import_strict.default.equal((await staff.c.request.post(ROOT + "/chat", { headers: { Origin: CONTROL }, data: { requestId: (0, import_node_crypto.randomUUID)(), text: "No debe enviarse" } })).status(), 403);
  step = "viewer";
  const viewer = await login(["consulta.ensayo.20261216b", "consulta.ensayo.20261216"], process.env.ENSAYO_VIEWER_PASSWORD);
  await (0, import_test.expect)(viewer.p.getByTestId("button-xenia-assistant")).toHaveCount(0);
  import_strict.default.equal((await viewer.c.request.get(ROOT + "/cases")).status(), 403);
  step = "close_conversation";
  await admin.p.getByRole("button", { name: "Cerrar consulta", exact: true }).click();
  await (0, import_test.expect)(admin.p.getByTestId("assistant-messages")).toContainText("Consulta cerrada.");
  proof = { status: "xenia_ensayo_published_assistant_verified", revision: health.revision, propertyId: PROPERTY, caseId: conversation.id, realReply: true, mobileUI: true, privateHistory: true, retryDidNotCharge: true, viewerDenied: true, privilegedActionsDenied: true, dailyUsd: after.dailyUsd, spentUsd: after.spentUsd, reservedUsd: after.reservedUsd, responsesUsed: after.responsesUsed, notifications: false, financialWrites: 0, personalAccountChanges: 0, readyForProduction: false, responsePreview: redact(replies.at(-1).text).slice(0, 850) };
}
async function cleanup() {
  let count = 0;
  if (browser) for (const c of browser.contexts()) {
    await c.request.post(PMS + "/api/auth/logout", { headers: { Origin: PMS }, data: {}, timeout: 8e3 }).catch(() => {
    });
    const s = await (await c.request.get(CONTROL + "/api/session", { timeout: 8e3 })).json();
    if (s.user) {
      const r = await c.request.post(CONTROL + "/api/logout", { headers: { Origin: CONTROL, "X-CSRF-Token": s.csrfToken }, data: {}, timeout: 8e3 });
      import_strict.default.equal(r.status(), 200);
    }
    import_strict.default.equal((await c.request.get(PMS + "/api/auth/me", { timeout: 8e3 })).status(), 401);
    count++;
  }
  return count;
}
async function main() {
  try {
    await run();
  } catch (e) {
    failed = true;
    console.log(JSON.stringify({ status: "xenia_ensayo_published_assistant_needs_attention", step, diagnostic: redact(String(e?.message || e)).slice(0, 850) }));
    process.exitCode = 1;
  } finally {
    try {
      const closed = await cleanup();
      if (proof && !failed) console.log(JSON.stringify({ ...proof, sessionsClosed: closed }));
    } catch (e) {
      console.log(JSON.stringify({ status: "assistant_acceptance_cleanup_needs_attention", diagnostic: redact(String(e?.message || e)).slice(0, 500) }));
      process.exitCode = 1;
    }
    await browser?.close();
  }
}
void main();
