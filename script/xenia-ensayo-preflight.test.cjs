"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const p = require("./xenia-ensayo-preflight.cjs");
const env = () => ({ RAILWAY_PROJECT_ID: p.TARGET.projectId, RAILWAY_ENVIRONMENT_ID: p.TARGET.environmentId,
  RAILWAY_SERVICE_NAME: "xenia-ensayo-circuito-20261216", ENSAYO_AUTHORIZATION: "XENIA_ENSAYO_20261215" });
const health = () => ({ status: "ok", propertyId: p.TARGET.propertyId, revision: p.TARGET.revision,
  mode: "commercial_validation", readyForProduction: false, template: "custom" });
const own = () => ({ id: p.TARGET.propertyId, name: p.TARGET.propertyName, status: "active" });
const rejected = (fn, code) => assert.throws(fn, error => error.code === code && error.message === "Trial preflight blocked");

test("the default phase inspects health without requiring account passwords", () => {
  assert.equal(p.assertEnvironment(env()), "inspect");
  assert.equal(p.assertEnvironment({ ...env(), ENSAYO_PHASE: "inspect" }), "inspect");
});
test("an unknown phase or a different project, environment or service cannot start", () => {
  for (const key of ["RAILWAY_PROJECT_ID", "RAILWAY_ENVIRONMENT_ID"]) rejected(() => p.assertEnvironment({ ...env(), [key]: "another-hotel" }), "ENSAYO_ENVIRONMENT");
  rejected(() => p.assertEnvironment({ ...env(), RAILWAY_SERVICE_NAME: "Maran" }), "ENSAYO_SERVICE");
  rejected(() => p.assertEnvironment({ ...env(), ENSAYO_PHASE: "renew-owner-access" }), "ENSAYO_PHASE");
  rejected(() => p.assertEnvironment({ ...env(), ENSAYO_AUTHORIZATION: "missing" }), "ENSAYO_AUTHORIZATION");
});
test("mutating phases require all three scoped test credentials", () => {
  for (const phase of ["team", "configure", "operate"]) {
    rejected(() => p.assertEnvironment({ ...env(), ENSAYO_PHASE: phase }), "ENSAYO_CREDENTIALS_MISSING");
    assert.equal(p.assertEnvironment({ ...env(), ENSAYO_PHASE: phase, ENSAYO_PASSWORD: "a".repeat(32), ENSAYO_STAFF_PASSWORD: "b".repeat(32), ENSAYO_VIEWER_PASSWORD: "c".repeat(32) }), phase);
  }
});
test("owner, database, provider and credential-file fallbacks are rejected", () => {
  for (const key of ["OWNER_USERNAME", "OWNER_PASSWORD", "XENIA_INITIAL_ADMIN_PASSWORD", "DATABASE_URL", "CONTROL_DATABASE_URL", "ASSISTANT_DATABASE_URL", "PGPASSWORD", "POSTGRES_PASSWORD", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "RESEND_API_KEY", "ENSAYO_CREDENTIALS_FILE"])
    rejected(() => p.assertEnvironment({ ...env(), [key]: "fictional-secret-not-for-logs" }), "ENSAYO_BROAD_CREDENTIALS");
});
test("turning off TLS verification cannot make a preflight pass", () => {
  rejected(() => p.assertEnvironment({ ...env(), NODE_TLS_REJECT_UNAUTHORIZED: "0" }), "ENSAYO_TLS_DISABLED");
  rejected(() => p.assertEnvironment({ ...env(), PLAYWRIGHT_IGNORE_HTTPS_ERRORS: "true" }), "ENSAYO_TLS_DISABLED");
});
test("a healthy service for another hotel or revision is refused", () => {
  p.assertHealth(200, health());
  rejected(() => p.assertHealth(200, { ...health(), propertyId: "another-hotel" }), "ENSAYO_WRONG_PROPERTY");
  rejected(() => p.assertHealth(200, { ...health(), revision: "0".repeat(40) }), "ENSAYO_WRONG_REVISION");
  rejected(() => p.assertHealth(200, { ...health(), template: "production-copy" }), "ENSAYO_WRONG_TEMPLATE");
});
test("production readiness, a changed mode or an unsuccessful health response is refused", () => {
  for (const extra of [{ readyForProduction: true }, { readyForProduction: "false" }, { mode: "live" }])
    rejected(() => p.assertHealth(200, { ...health(), ...extra }), "ENSAYO_WRONG_MODE");
  rejected(() => p.assertHealth(503, health()), "ENSAYO_HEALTH_HTTP");
  for (const invalid of [null, [], { status: "error" }]) rejected(() => p.assertHealth(200, invalid), "ENSAYO_HEALTH_INVALID");
});
test("health inspection reads only the fixed private and public endpoints", async () => {
  const calls = [];
  const result = await p.checkHealth(async (url, options) => { calls.push(url); assert.ok(options.signal instanceof AbortSignal); return { status: 200, json: async () => health() }; });
  assert.deepEqual(calls, [p.TARGET.private + "/healthz", p.TARGET.pms + "/healthz"]);
  assert.equal(result.propertyId, p.TARGET.propertyId); assert.equal(result.strictTls, true);
});
test("a malformed or wrong private health stops before reading another endpoint", async () => {
  let calls = 0;
  await assert.rejects(() => p.checkHealth(async () => { calls++; return { status: 200, json: async () => ({ ...health(), propertyId: "different" }) }; }), { code: "ENSAYO_WRONG_PROPERTY" });
  assert.equal(calls, 1);
  await assert.rejects(() => p.checkHealth(async () => ({ status: 200, json: async () => { throw Error("not-json"); } })), { code: "ENSAYO_HEALTH_INVALID" });
});
test("the account must see only its active trial and must lack global backup access", () => {
  p.assertTenantScope([own()], 403);
  for (const rows of [[], [own(), { id: "second" }], [{ ...own(), id: "another" }], [{ ...own(), status: "provisioning" }], [{ ...own(), name: "Maran" }]])
    rejected(() => p.assertTenantScope(rows, 403), "ENSAYO_SCOPE");
  rejected(() => p.assertTenantScope([own()], 200), "ENSAYO_GLOBAL_ACCESS");
});
test("an existing stay or shift prevents a blind repeat before creating a guest", () => {
  p.assertFreshOperations([], null);
  for (const [rows, shift] of [[[{}], null], [[], { id: "open-shift" }], [null, null], [[], undefined]])
    rejected(() => p.assertFreshOperations(rows, shift), "ENSAYO_EXISTING_OPERATIONS");
});
test("the browser can configure and operate the trial and create its scoped staff", () => {
  for (const path of ["/api/room-types", "/api/rooms", "/api/rate-plans", "/api/guests", "/api/reservations", "/api/charges", "/api/payments", "/api/cash/shifts/open", "/api/reservations/own-id/check-in", "/api/reservations/own-id/check-out", "/api/cash/shifts/own-id/close"])
    assert.equal(p.canBrowserRequest(p.TARGET.pms + path, "POST"), true, path);
  assert.equal(p.canBrowserRequest(p.TARGET.pms + "/api/xenia/preparation/reception-cash", "PATCH"), true);
  assert.equal(p.canBrowserRequest(p.TARGET.control + "/api/login", "POST"), true);
  assert.equal(p.canBrowserRequest(p.TARGET.control + `/api/organizations/${p.TARGET.organizationId}/users`, "POST"), true);
});
test("global administration, another tenant, providers and external origins are blocked", () => {
  for (const url of ["https://api.resend.com/emails", "https://maranpms.com.ar/api/payments", "http://ensayo.qa.xeniapms.com/api/payments", "https://secret@app.xeniapms.com/api/login", p.TARGET.control + "/api/admin/organizations/own/administrators", p.TARGET.control + "/api/organizations/other/users", p.TARGET.pms + "/api/arca/emit", p.TARGET.pms + "/api/mercadopago/preferences", p.TARGET.pms + "/api/programming-support/chat", p.TARGET.pms + "/api/reservations/own%2fid/check-in"])
    assert.equal(p.canBrowserRequest(url, "POST"), false, url);
  assert.equal(p.canBrowserRequest(p.TARGET.pms + "/api/rooms/own-id", "DELETE"), false);
  assert.equal(p.canBrowserRequest("not-a-url"), false);
});
test("diagnostics do not copy password fills, URL queries, fragments or foreign origins", () => {
  const secret = "fictitious-password-canary";
  assert.equal(p.safeFailure(Error(`fill('${secret}') timed out`)), "check_failed");
  assert.equal(p.safeFailure({ code: secret }), "check_failed");
  assert.equal(p.safeFailure({ cause: { code: "ENOTFOUND" }, message: secret }), "ENOTFOUND");
  assert.equal(p.safeFailure(Error(`net::ERR_CERT_AUTHORITY_INVALID ${secret}`)), "net::ERR_CERT_AUTHORITY_INVALID");
  assert.deepEqual(p.safeLocation(p.TARGET.pms + `/xenia/callback?code=${secret}#${secret}`), { origin: p.TARGET.pms, path: "/xenia/callback" });
  for (const url of [`https://${secret}@app.xeniapms.com/`, `https://${secret}.example/`, `data:text/plain,${secret}`])
    assert.deepEqual(p.safeLocation(url), { origin: "unavailable", path: "unavailable" });
});

test("a scoped central login must return the requested account and a valid principal UUID", () => {
  const id = "12345678-1234-4567-890a-123456789abc";
  const user = { id, username: "recepcion.ensayo.20261216b", platformAdmin: false };
  assert.equal(p.assertScopedPrincipal(user, user.username), id);
  for (const change of [{ username: "other" }, { id: "not-a-uuid" }, { id: "" }, { platformAdmin: true }, { platformAdmin: undefined }])
    rejected(() => p.assertScopedPrincipal({ ...user, ...change }, user.username), "ENSAYO_PRINCIPAL");
  rejected(() => p.assertScopedPrincipal(null, user.username), "ENSAYO_PRINCIPAL");
});
test("reception SSO must bind the exact central UUID to its native account and role", () => {
  const id = "12345678-1234-4567-890a-123456789abc";
  const actor = { username: "xenia." + id, role: "reception" };
  p.assertReceptionIdentity(actor, id);
  for (const change of [{ username: "recepcion.ensayo.20261216b" }, { username: "xenia.87654321-1234-4567-890a-123456789abc" }, { role: "admin" }, { role: "viewer" }, { role: undefined }])
    rejected(() => p.assertReceptionIdentity({ ...actor, ...change }, id), "ENSAYO_RECEPTION_IDENTITY");
  rejected(() => p.assertReceptionIdentity(actor, "not-a-uuid"), "ENSAYO_RECEPTION_IDENTITY");
  rejected(() => p.assertReceptionIdentity(null, id), "ENSAYO_RECEPTION_IDENTITY");
});
