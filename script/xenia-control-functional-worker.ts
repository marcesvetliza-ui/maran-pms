import { randomBytes, createHash } from "node:crypto";
import { createServer } from "node:https";
import { Socket } from "node:net";
import type { AddressInfo } from "node:net";
import { readFile, mkdir } from "node:fs/promises";
import { join, resolve, basename } from "node:path";
import pg from "pg";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { createControlApp } from "../server/xenia-control/app";
import type { ControlConfig } from "../server/xenia-control/config";

export type WorkerInput = { config: ControlConfig; root: string; socket: string; runtimeId: string;
  owner: { username: string; password: string }; propertyUrl: string; propertyKey: string };
const hash = (v: string) => createHash("sha256").update(v).digest("hex");
function check(value: unknown, code: string): asserts value { if (!value) throw Error(code); }
export function localDatabase(value: string, socket: string, database: string) {
  const u = new URL(value);
  check(u.protocol === "postgresql:" && u.hostname === "localhost" && u.username === "xenia_r2_drill" && !u.password &&
    u.pathname === "/" + database && u.searchParams.get("host") === socket && u.searchParams.get("port") === "56493" &&
    [...u.searchParams.keys()].length === 2 && !u.hash, "worker_database_not_local");
}
/** Only the owned PostgreSQL Unix socket and this exact loopback HTTPS port.
 * Chromium gets its own route fence, deny proxy and denied external DNS below.
 */
export function installNetworkFence(socket: string, port: number) {
  const original = Socket.prototype.connect;
  let denied = 0;
  Socket.prototype.connect = function (this: Socket, ...args: any[]) {
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    const options = typeof first === "object" ? first : typeof first === "string" && first.startsWith("/") ? { path: first } : { port: first, host: args[1] };
    const allowed = typeof options?.path === "string" ? options.path === join(socket, ".s.PGSQL.56493") :
      options?.host === "127.0.0.1" && Number(options.port) === port;
    if (!allowed) { denied++; throw Error("worker_network_denied"); }
    return original.apply(this, args as any);
  } as typeof Socket.prototype.connect;
  return { count: () => denied, close: () => { Socket.prototype.connect = original; } };
}

export async function reviewApplication(input: WorkerInput) {
  check(resolve(input.socket) === join(resolve(input.root), "socket") && basename(input.root).startsWith("xenia-r2-restore-"), "worker_root_not_owned");
  localDatabase(input.config.controlUrl, input.socket, "review_archive");
  localDatabase(input.propertyUrl, input.socket, "functional_property");
  check(/^[a-z][a-z0-9_]{0,39}$/.test(input.propertyKey) && input.config.demo === false && input.config.production === true &&
    input.owner.password.length >= 32, "worker_configuration");
  for (const key of Object.keys(process.env)) check(!/^(?:XENIA_BACKUP_|XENIA_INITIAL_|DATABASE_URL$|RAILWAY_(?:API_)?TOKEN$|XENIA_CONTROL_(?:DATABASE_URL|SESSION_SECRET)$)/.test(key), "worker_credentials_inherited");
  const server = createServer({ key: await readFile(join(input.root, "review.key")), cert: await readFile(join(input.root, "review.crt")) });
  await new Promise<void>((done, fail) => { server.once("error", fail); server.listen(0, "127.0.0.1", done); });
  const address = server.address() as AddressInfo, origin = "https://127.0.0.1:" + address.port;
  const fence = installNetworkFence(input.socket, address.port);
  let control: Awaited<ReturnType<typeof createControlApp>> | undefined, browser: Browser | undefined;
  const contexts: BrowserContext[] = []; let blockedBrowser = 0, stage = "application_start";
  const database = new pg.Client({ connectionString: input.config.controlUrl });
  database.on("error", () => {});
  const rows = async (table: string) => {
    check(/^[a-z_]+$/.test(table), "worker_table_name");
    return (await database.query('SELECT to_jsonb(t)::text AS value FROM xenia_control."' + table + '" t')).rows.map(r => hash(r.value));
  };
  try {
    // Keep nested fixture paths below Chromium's Unix-domain socket limit.
    const browserTemp = join(input.root, "b"); await mkdir(browserTemp, { mode: 0o700 });
    process.env.TMPDIR = browserTemp;
    stage = "database_connect";
    await database.connect();
    const metadata = (await database.query("SELECT current_setting('listen_addresses') AS listen,current_database() AS database")).rows[0];
    check(metadata.listen === "" && metadata.database === "review_archive", "worker_postgres_not_isolated");
    stage = "metadata_baseline";
    const tables = (await database.query("SELECT tablename FROM pg_tables WHERE schemaname='xenia_control' ORDER BY tablename")).rows.map(r => r.tablename);
    const before: Record<string, string[]> = {};
    for (const table of tables.filter(t => !["sessions", "recovery_state"].includes(t))) before[table] = await rows(table);
    const oldUsers = (await database.query("SELECT id FROM xenia_control.principals WHERE username<>$1", [input.owner.username])).rows.map(r => r.id);
    const oldProperties = (await database.query("SELECT id FROM xenia_control.properties")).rows.map(r => r.id);
    const beforeCounts = (await database.query("SELECT (SELECT count(*) FROM xenia_control.organizations)::int AS organizations,(SELECT count(*) FROM xenia_control.properties)::int AS properties")).rows[0];
    const config: ControlConfig = { ...input.config, origin, propertyUrls: { [input.propertyKey]: input.propertyUrl }, operationsSecrets: {} };
    stage = "app_create";
    control = await createControlApp(config); server.on("request", control.app);
    const probe = new Socket(); let nodeProbe = false;
    try { probe.connect(443, "denied.invalid"); } catch { nodeProbe = true; } finally { probe.destroy(); }
    check(nodeProbe && fence.count() === 1, "worker_node_fence_unverified");
    stage = "browser_launch";
    browser = await chromium.launch({ headless: true, executablePath: process.env.XENIA_BROWSER_PATH || undefined,
      env: { PATH: process.env.PATH || "/usr/bin:/bin", LANG: "C.UTF-8", LC_ALL: "C.UTF-8", TZ: "UTC", TMPDIR: browserTemp, XDG_CACHE_HOME: join(browserTemp, "cache"), XDG_CONFIG_HOME: join(browserTemp, "config") },
      args: ["--disable-background-networking", "--disable-component-update", "--disable-sync", "--no-first-run",
        "--proxy-server=http://127.0.0.1:9", "--proxy-bypass-list=127.0.0.1;localhost", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"] });
    const context = async () => {
      const c = await browser!.newContext({ ignoreHTTPSErrors: true, locale: "es-AR", viewport: { width: 1280, height: 1000 }, serviceWorkers: "block" });
      await c.route("**/*", route => { const u = new URL(route.request().url()); if (u.origin === origin) return route.continue(); blockedBrowser++; return route.abort("blockedbyclient"); });
      contexts.push(c); return c;
    };
    const login = async (c: BrowserContext, username: string, password: string) => {
      const page = await c.newPage(); await page.goto(origin, { waitUntil: "domcontentloaded" });
      await page.locator("#username").fill(username); await page.locator("#password").fill(password);
      const response = page.waitForResponse(r => r.url() === origin + "/api/login" && r.request().method() === "POST");
      await page.locator("#login-form .primary").click(); check((await response).status() === 200, "worker_ui_login_failed");
      await page.locator("#workspace").waitFor({ state: "visible", timeout: 15000 }); return page;
    };
    const request = async (c: BrowserContext, path: string, method = "GET", body?: unknown, csrf = true) => {
      check(path.startsWith("/") && !path.startsWith("//"), "worker_request_path");
      let token: string | undefined;
      if (method !== "GET" && csrf) { const session = await c.request.get(origin + "/api/session"); token = (await session.json()).csrfToken; }
      return c.request.fetch(origin + path, { method, failOnStatusCode: false,
        headers: { Origin: origin, "Content-Type": "application/json", ...(token ? { "X-CSRF-Token": token } : {}) }, ...(body === undefined ? {} : { data: body }), maxRedirects: 0 });
    };
    const submit = async (page: Page, selector: string, path: string) => {
      const waiting = page.waitForResponse(r => r.url() === origin + path && r.request().method() === "POST");
      await page.locator(selector + " button.primary").click(); const result = await waiting;
      check(result.status() === 201, "worker_native_form_failed");
      await page.waitForFunction(s => !(document.querySelector(s + " button.primary") as HTMLButtonElement)?.disabled, selector);
      return result.json();
    };
    stage = "owner_login";
    const admin = await context(), page = await login(admin, input.owner.username, input.owner.password);
    await page.locator("#central-recovery-notice").waitFor({ state: "visible" });
    const cookies = await admin.cookies(); const cookie = cookies.find(c => c.name === "__Host-xenia-control");
    check(cookie?.secure && cookie.httpOnly && cookie.path === "/" && cookie.sameSite === "Lax", "worker_session_cookie_flags");
    const health = await request(admin, "/healthz"), h = await health.json();
    check(health.status() === 200 && h.status === "ok" && h.runtimeId === input.runtimeId && h.revision === "04c58427d484a8d48de59148f49c1fe9e57dd6e1", "worker_health_identity");
    const organizations = await (await request(admin, "/api/admin/organizations")).json();
    const properties = await (await request(admin, "/api/properties")).json();
    check(organizations.length === beforeCounts.organizations && properties.length === beforeCounts.properties, "worker_restored_catalog_missing");
    stage = "restored_catalog";
    await page.locator("#admin-tab").click(); await page.locator("#organization-form").waitFor({ state: "visible" });
    const suffix = randomBytes(6).toString("hex");
    stage = "organization_creation";
    await page.locator("#organization-name").fill("Ensayo aislado de recuperación " + suffix);
    const organization = await submit(page, "#organization-form", "/api/admin/organizations");
    await page.locator("#organization-name").fill("Segundo cliente ficticio aislado " + suffix);
    const outside = await submit(page, "#organization-form", "/api/admin/organizations");
    stage = "property_creation";
    await page.locator("#property-storage").selectOption("demo"); await page.locator("#property-client").selectOption(organization.id);
    await page.locator("#new-property-name").fill("Hotel ficticio recuperado " + suffix);
    await page.locator("#property-slug").fill("recovery-" + suffix);
    const property = await submit(page, "#property-form", "/api/admin/properties");
    check(property.status === "active" && property.storageKind === "demo", "worker_local_property_not_active");
    await page.locator("#admin-tab").click();
    stage = "viewer_creation";
    const viewer = { username: "review.viewer." + suffix, password: randomBytes(30).toString("base64url") };
    await page.locator("#new-user-name").fill("Consulta ficticia de recuperación"); await page.locator("#new-username").fill(viewer.username);
    await page.locator("#new-password").fill(viewer.password); await page.locator("#new-user-role").selectOption("viewer");
    await page.locator('#user-property-options input[value="' + property.id + '"]').check();
    await submit(page, "#user-form", "/api/admin/users");
    stage = "customer_admin_creation";
    const customer = { username: "review.customer." + suffix, password: randomBytes(30).toString("base64url") };
    await page.locator("#customer-admin-organization").selectOption(organization.id); await page.locator("#customer-admin-name").fill("Administrador ficticio de recuperación");
    await page.locator("#customer-admin-username").fill(customer.username); await page.locator("#customer-admin-password").fill(customer.password);
    await submit(page, "#customer-admin-form", "/api/admin/organizations/" + organization.id + "/administrators");
    const csrfBlocked = await request(admin, "/api/admin/organizations", "POST", { name: "Intento ficticio sin CSRF" }, false);
    check(csrfBlocked.status() === 403, "worker_csrf_not_enforced");
    stage = "network_and_review";
    const deniedPage = await admin.newPage(); await deniedPage.goto("https://denied.invalid/probe").catch(() => {}); await deniedPage.close();
    check(blockedBrowser > 0, "worker_browser_fence_unverified");
    await page.locator("#central-recovery-reviewed").click(); await page.locator("#central-recovery-notice").waitFor({ state: "hidden" });
    stage = "viewer_permissions";
    const view = await context(), viewPage = await login(view, viewer.username, viewer.password);
    const viewProperties = await (await request(view, "/api/properties")).json();
    check(viewProperties.length === 1 && viewProperties[0].id === property.id && viewProperties[0].role === "viewer", "worker_viewer_scope");
    check((await request(view, "/api/admin/organizations", "POST", { name: "Intento ficticio sin permiso" })).status() === 403, "worker_viewer_write_allowed");
    check((await request(view, "/api/admin/users")).status() === 403, "worker_viewer_admin_read_allowed");
    stage = "customer_permissions";
    const customerContext = await context(); await login(customerContext, customer.username, customer.password);
    const customerOrganizations = await (await request(customerContext, "/api/organizations")).json();
    check(customerOrganizations.length === 1 && customerOrganizations[0].id === organization.id, "worker_customer_scope");
    check((await request(customerContext, "/api/organizations/" + outside.id + "/users")).status() === 404, "worker_cross_customer_read_allowed");
    check((await request(customerContext, "/api/admin/organizations", "POST", { name: "Intento ficticio de escalada" })).status() === 403, "worker_customer_escalation_allowed");
    const logout = viewPage.waitForResponse(r => r.url() === origin + "/api/logout"); await viewPage.locator("#logout").click();
    check((await logout).status() === 200 && !(await (await request(view, "/api/session")).json()).user, "worker_logout_not_invalidated");
    stage = "retained_data_and_access";
    const inactive = (await database.query("SELECT (SELECT count(*) FROM xenia_control.principals WHERE id=ANY($1::uuid[]) AND active)::int AS old_active,(SELECT count(*) FROM xenia_control.pms_installations WHERE enabled)::int AS pms_enabled,(SELECT count(*) FROM xenia_control.properties WHERE id=ANY($2::uuid[]) AND status<>'provisioning')::int AS old_properties_open", [oldUsers, oldProperties])).rows[0];
    check(Object.values(inactive).every(v => Number(v) === 0), "worker_imported_access_revived");
    const state = (await database.query("SELECT state,review_required,runtime_id FROM xenia_control.recovery_state WHERE singleton")).rows[0];
    check(state.state === "ready" && !state.review_required && state.runtime_id === input.runtimeId, "worker_recovery_review_state");
    for (const [table, baseline] of Object.entries(before)) {
      const after = await rows(table), counts = new Map<string, number>(); for (const h of after) counts.set(h, (counts.get(h) || 0) + 1);
      for (const h of baseline) { check((counts.get(h) || 0) > 0, "worker_existing_row_changed"); counts.set(h, counts.get(h)! - 1); }
    }
    check(fence.count() === 1, "worker_unexpected_node_outbound_attempt");
    return { applicationVerified: true, status: "isolated_central_application_verified", browserVerified: true,
      httpsLoopbackOnly: true, secureSessionCookieVerified: true, recoveryNoticeVerified: true, restoredCatalogReadable: true,
      organizationCreatedViaUi: true, propertyCreatedViaUi: true, viewerCreatedViaUi: true, customerAdministratorCreatedViaUi: true,
      viewerWriteDenied: true, customerBoundaryDenied: true, csrfEnforced: true, logoutInvalidated: true,
      importedAccountsStillDisabled: true, importedPmsStillDisabled: true, importedPropertiesStillPaused: true,
      existingRowsUnchanged: true, reviewAcknowledgedWithoutRevivingAccess: true, nodeNetworkFenceVerified: true,
      browserNetworkFenceVerified: true, browserExternalRequestsBlocked: blockedBrowser, externalEffectsAllowed: 0,
      fixturePropertyOnly: true, realPropertyDatabaseRecovered: false, screenshotsWritten: 0 };
  } catch (error) {
    throw Error(error instanceof Error && /^worker_[a-z_]{1,90}$/.test(error.message) ? error.message : "worker_stage_" + stage);
  } finally {
    try {
      await Promise.allSettled(contexts.map(c => c.close())); await browser?.close().catch(() => {});
      await new Promise<void>(r => { server.close(() => r()); server.closeAllConnections(); });
      await control?.close(); await database.end().catch(() => {});
      check(!browser?.isConnected() && !server.listening, "worker_browser_cleanup_failed");
    } finally { fence.close(); }
  }
}

if (process.argv.includes("--isolated-functional-worker")) {
  let received = false;
  process.on("message", async input => {
    if (received) return; received = true;
    try { const proof = await reviewApplication(input as WorkerInput); process.send?.({ ok: true, proof }); }
    catch (error) { process.send?.({ ok: false, code: error instanceof Error && /^worker_[a-z_]{1,100}$/.test(error.message) ? error.message : "isolated_application_check_failed" }); process.exitCode = 1; }
    finally { process.disconnect?.(); }
  });
}
