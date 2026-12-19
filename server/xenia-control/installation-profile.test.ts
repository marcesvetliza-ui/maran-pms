import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
// @ts-expect-error Own disposable Unix-socket cluster; ignores operational database URLs.
import { createDisposableXeniaPostgres } from "../../script/xenia-control-postgres.mjs";
import { readControlConfig } from "./config";
import { setupControl } from "./setup";
import { createControlApp } from "./app";
import { createBaseInstallationProfile } from "../../shared/xeniaInstallationProfile";

let fixture: ReturnType<typeof createDisposableXeniaPostgres>, control: Awaited<ReturnType<typeof createControlApp>>;
let server: Server, origin: string, platform: Client, customer: Client, reception: Client, viewer: Client;
class Client {
  cookie = ""; csrf = "";
  async request(path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) {
    const response = await fetch(origin + path, { method, headers: { "Content-Type": "application/json", Origin: origin,
      Cookie: this.cookie, "X-CSRF-Token": this.csrf, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const value of response.headers.getSetCookie()) if (value.startsWith("xenia-control=")) this.cookie = value.split(";")[0];
    const data = await response.json(); if (data.csrfToken) this.csrf = data.csrfToken;
    return { status: response.status, data, headers: response.headers };
  }
  async demo(persona: string) { assert.equal((await this.request("/api/demo-login", "POST", { persona })).status, 200); return this; }
}

async function snapshotBusinessData() {
  const { rows } = await control.store.central.query<{ tablename: string }>(
    "SELECT tablename FROM pg_tables WHERE schemaname='xenia_control' AND tablename <> 'sessions' ORDER BY tablename");
  const snapshot: Record<string, string> = {};
  for (const { tablename } of rows) {
    assert.match(tablename, /^[a-z_]+$/);
    const result = await control.store.central.query(`SELECT to_jsonb(t) AS value FROM xenia_control."${tablename}" t`);
    snapshot[tablename] = createHash("sha256").update(JSON.stringify(result.rows.map(row => JSON.stringify(row.value)).sort())).digest("hex");
  }
  return snapshot;
}

before(async () => {
  fixture = createDisposableXeniaPostgres(); const config = readControlConfig(fixture.env);
  await setupControl(config); control = await createControlApp(config);
  server = control.app.listen(0, "127.0.0.1"); await new Promise<void>(resolve => server.once("listening", resolve));
  origin = config.origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  platform = await new Client().demo("owner"); reception = await new Client().demo("reception"); viewer = await new Client().demo("viewer");
  const actor = (await control.store.credentials("admin.demo"))!;
  const organizationId = (await control.store.properties(actor))[0].organizationId;
  const password = "Clave ficticia de perfil 2026";
  await control.customers.createAdministrator(actor, organizationId, { requestId: randomUUID(), username: "admin.perfil.test", name: "Administrador de cliente", password });
  customer = new Client(); assert.equal((await customer.request("/api/login", "POST", { username: "admin.perfil.test", password })).status, 200);
}, { timeout: 60000 });
after(async () => {
  if (server) await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
  if (control) await control.close(); if (fixture) fixture.close();
});

test("only the platform administrator can prepare and review a future installation", async () => {
  assert.equal((await new Client().request("/api/admin/installation-profile")).status, 401);
  for (const client of [customer, reception, viewer]) {
    assert.equal((await client.request("/api/admin/installation-profile")).status, 403);
    assert.equal((await client.request("/api/admin/installation-profile/review", "POST", createBaseInstallationProfile())).status, 403);
  }
  const response = await platform.request("/api/admin/installation-profile");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(response.data.profile.organization, { id: null, name: null });
  assert.equal(response.data.profile.installation.clientId, null);
  assert.equal(response.data.modules.length, 5);
});

test("reviewing a draft has no business side effects, binding changes or audit mutations", async () => {
  const before = await snapshotBusinessData();
  const profile = createBaseInstallationProfile("https://control.example.test");
  profile.requestedModules = ["lodging", "restaurant"]; profile.operations.staysAndCash = true;
  profile.integrations.assistant = "requested";
  for (let i = 0; i < 2; i++) {
    const response = await platform.request("/api/admin/installation-profile/review", "POST", profile);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.data.readyForProduction, false);
    assert.equal(response.data.profile.status, "draft");
    assert.equal(response.data.profile.installation.clientId, null);
    assert.equal(response.data.moduleReview[1].id, "restaurant");
    assert.match(response.data.moduleReview[1].qaScope, /Fuera del alcance/);
    assert.ok(response.data.configurationMissing.length > 0);
  }
  assert.deepEqual(await snapshotBusinessData(), before);
});

test("preview requires the existing origin and CSRF controls", async () => {
  const profile = createBaseInstallationProfile();
  assert.equal((await platform.request("/api/admin/installation-profile/review", "POST", profile, { Origin: "https://other.example.test" })).status, 403);
  assert.equal((await platform.request("/api/admin/installation-profile/review", "POST", profile, { "X-CSRF-Token": "" })).status, 403);
});

test("invalid scope, self-approval and credentials are rejected without echoing private values", async () => {
  const before = await snapshotBusinessData(), profile = createBaseInstallationProfile();
  for (const body of [
    { ...profile, readyForProduction: true },
    { ...profile, requestedModules: ["restaurant"] },
    { ...profile, installation: { ...profile.installation, clientSecret: "synthetic-private-value" } },
    { ...profile, regional: { ...profile.regional, timeZone: "Unknown/Zone" } },
  ]) {
    const response = await platform.request("/api/admin/installation-profile/review", "POST", body);
    assert.equal(response.status, 400);
    assert.ok(!JSON.stringify(response.data).includes("synthetic-private-value"));
    assert.ok(!("profile" in response.data));
  }
  assert.deepEqual(await snapshotBusinessData(), before);
});
