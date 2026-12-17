"use strict";

const TARGET = Object.freeze({
  projectId: "04d6392e-514a-4a35-963e-1322c0671eb7",
  environmentId: "4d702160-f43b-4fb4-b47d-d5531cfae523",
  propertyId: "d779ecbf-b470-45e3-999f-102b1e3d7c98",
  organizationId: "6c84c933-e131-4e05-a3a2-8d2925767e36",
  propertyName: "Xenia Ensayo Integral",
  revision: "04c58427d484a8d48de59148f49c1fe9e57dd6e1",
  control: "https://app.xeniapms.com",
  pms: "https://ensayo.qa.xeniapms.com",
  private: "http://xenia-ensayo-pms.railway.internal:3000",
});
const SERVICES = new Set(["xenia-ensayo-validacion-20261216", "xenia-ensayo-circuito-20261216"]);
const PHASES = new Set(["inspect", "team", "configure", "operate"]);
const SECRET_NAMES = ["ENSAYO_PASSWORD", "ENSAYO_STAFF_PASSWORD", "ENSAYO_VIEWER_PASSWORD"];
const CODES = new Set(["ENSAYO_ENVIRONMENT", "ENSAYO_SERVICE", "ENSAYO_AUTHORIZATION", "ENSAYO_PHASE",
  "ENSAYO_BROAD_CREDENTIALS", "ENSAYO_TLS_DISABLED", "ENSAYO_CREDENTIALS_MISSING", "ENSAYO_HEALTH_HTTP",
  "ENSAYO_HEALTH_INVALID", "ENSAYO_WRONG_PROPERTY", "ENSAYO_WRONG_REVISION", "ENSAYO_WRONG_MODE",
  "ENSAYO_WRONG_TEMPLATE", "ENSAYO_SCOPE", "ENSAYO_GLOBAL_ACCESS", "ENSAYO_EXISTING_OPERATIONS", "ENSAYO_PRINCIPAL", "ENSAYO_RECEPTION_IDENTITY"]);
const NETWORK_CODES = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT",
  "ABORT_ERR", "UND_ERR_CONNECT_TIMEOUT", "ERR_TLS_CERT_ALTNAME_INVALID", "DEPTH_ZERO_SELF_SIGNED_CERT",
  "CERT_HAS_EXPIRED", "UNABLE_TO_VERIFY_LEAF_SIGNATURE"]);
function requireCheck(condition, code) {
  if (!condition) throw Object.assign(new Error("Trial preflight blocked"), { code });
}
function assertEnvironment(env) {
  requireCheck(env.RAILWAY_PROJECT_ID === TARGET.projectId && env.RAILWAY_ENVIRONMENT_ID === TARGET.environmentId, "ENSAYO_ENVIRONMENT");
  requireCheck(SERVICES.has(env.RAILWAY_SERVICE_NAME), "ENSAYO_SERVICE");
  requireCheck(env.ENSAYO_AUTHORIZATION === "XENIA_ENSAYO_20261215", "ENSAYO_AUTHORIZATION");
  const phase = env.ENSAYO_PHASE || "inspect";
  requireCheck(PHASES.has(phase), "ENSAYO_PHASE");
  // The trial accepts scoped accounts only. It never loads credentials from files.
  for (const [name, value] of Object.entries(env)) {
    if (value && (/^(?:OWNER_|XENIA_INITIAL_ADMIN_)/.test(name) || /(?:^|_)DATABASE_URL$/.test(name) ||
        /^(?:PGPASSWORD|POSTGRES_PASSWORD|OPENAI_API_KEY|ANTHROPIC_API_KEY|RESEND_API_KEY|ENSAYO_CREDENTIALS_FILE)$/.test(name)))
      requireCheck(false, "ENSAYO_BROAD_CREDENTIALS");
  }
  requireCheck(env.NODE_TLS_REJECT_UNAUTHORIZED !== "0" && env.PLAYWRIGHT_IGNORE_HTTPS_ERRORS !== "true", "ENSAYO_TLS_DISABLED");
  if (phase !== "inspect") for (const name of SECRET_NAMES)
    requireCheck(typeof env[name] === "string" && env[name].length >= 32, "ENSAYO_CREDENTIALS_MISSING");
  return phase;
}
function assertHealth(httpStatus, health) {
  requireCheck(httpStatus === 200, "ENSAYO_HEALTH_HTTP");
  requireCheck(health && typeof health === "object" && !Array.isArray(health) && health.status === "ok", "ENSAYO_HEALTH_INVALID");
  requireCheck(health.propertyId === TARGET.propertyId, "ENSAYO_WRONG_PROPERTY");
  requireCheck(health.revision === TARGET.revision, "ENSAYO_WRONG_REVISION");
  requireCheck(health.mode === "commercial_validation" && health.readyForProduction === false, "ENSAYO_WRONG_MODE");
  requireCheck(health.template === "custom", "ENSAYO_WRONG_TEMPLATE");
}
async function checkHealth(fetcher = globalThis.fetch) {
  for (const origin of [TARGET.private, TARGET.pms]) {
    const response = await fetcher(origin + "/healthz", { signal: AbortSignal.timeout(8000) });
    let health;
    try { health = await response.json(); } catch { requireCheck(false, "ENSAYO_HEALTH_INVALID"); }
    assertHealth(response.status, health);
  }
  return { propertyId: TARGET.propertyId, revision: TARGET.revision, mode: "commercial_validation", strictTls: true };
}
function assertTenantScope(properties, globalBackupStatus) {
  requireCheck(Array.isArray(properties) && properties.length === 1 && properties[0]?.id === TARGET.propertyId &&
    properties[0].name === TARGET.propertyName && properties[0].status === "active", "ENSAYO_SCOPE");
  requireCheck(globalBackupStatus === 403, "ENSAYO_GLOBAL_ACCESS");
}
const PRINCIPAL_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
function assertScopedPrincipal(user, expectedUsername) {
  requireCheck(user && typeof user === "object" && user.username === expectedUsername &&
    user.platformAdmin === false && typeof user.id === "string" && PRINCIPAL_ID.test(user.id), "ENSAYO_PRINCIPAL");
  return user.id;
}
function assertReceptionIdentity(actor, principalId) {
  // The PMS binds the central UUID to a native account; central login names are
  // never used as native usernames. Keep the exact identity and role checks.
  requireCheck(typeof principalId === "string" && PRINCIPAL_ID.test(principalId) &&
    actor && actor.username === "xenia." + principalId && actor.role === "reception", "ENSAYO_RECEPTION_IDENTITY");
}
function assertFreshOperations(reservations, shift) {
  requireCheck(Array.isArray(reservations) && reservations.length === 0 && shift === null, "ENSAYO_EXISTING_OPERATIONS");
}
function canBrowserRequest(value, method = "GET") {
  let url;
  try { url = new URL(value); } catch { return false; }
  if (![TARGET.control, TARGET.pms].includes(url.origin) || url.username || url.password) return false;
  if (["GET", "HEAD", "OPTIONS"].includes(method)) return true;
  const p = url.pathname;
  if (url.origin === TARGET.control) return method === "POST" &&
    (p === "/api/login" || p === `/api/organizations/${TARGET.organizationId}/users`);
  if (method === "POST") return /^\/api\/(?:room-types|rooms|rate-plans|charge-types|guests|reservations|charges|payments|cash\/shifts\/open)$/.test(p) ||
    /^\/api\/reservations\/[A-Za-z0-9_-]{1,100}\/(?:check-in|check-out)$/.test(p) ||
    /^\/api\/cash\/shifts\/[A-Za-z0-9_-]{1,100}\/close$/.test(p);
  if (method === "PATCH") return p === "/api/xenia/preparation/reception-cash" ||
    /^\/api\/charge-types\/[A-Za-z0-9_-]{1,100}$/.test(p) || /^\/api\/cash\/shifts\/[A-Za-z0-9_-]{1,100}\/tomar$/.test(p);
  return false;
}
function safeFailure(error) {
  for (const value of [error?.code, error?.cause?.code]) if (CODES.has(value) || NETWORK_CODES.has(value)) return value;
  const code = typeof error?.message === "string" ? error.message.match(/\bnet::(ERR_[A-Z0-9_]+)\b/)?.[1] : undefined;
  return code && new Set(["ERR_NAME_NOT_RESOLVED", "ERR_CERT_AUTHORITY_INVALID", "ERR_CERT_COMMON_NAME_INVALID", "ERR_CONNECTION_REFUSED", "ERR_CONNECTION_RESET", "ERR_TIMED_OUT"]).has(code)
    ? "net::" + code : "check_failed";
}
function safeLocation(value) {
  try {
    const url = new URL(value);
    if (![TARGET.control, TARGET.pms].includes(url.origin) || url.username || url.password) return { origin: "unavailable", path: "unavailable" };
    const known = new Set(["/", "/login", "/planning", "/rooms", "/rate-plans", "/reception-setup", "/guests", "/reservations", "/cash-register", "/check-in", "/xenia/start", "/xenia/callback"]);
    return { origin: url.origin, path: known.has(url.pathname) ? url.pathname : "other" };
  } catch { return { origin: "unavailable", path: "unavailable" }; }
}
module.exports = { TARGET, assertEnvironment, assertHealth, checkHealth, assertTenantScope, assertScopedPrincipal, assertReceptionIdentity, assertFreshOperations, canBrowserRequest, safeFailure, safeLocation };
