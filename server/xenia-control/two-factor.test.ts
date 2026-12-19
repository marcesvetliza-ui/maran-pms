import { before, after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { generate } from "otplib";
// @ts-expect-error The local fixture owns fresh clusters and accepts no operational URL.
import { createDisposableXeniaPostgres } from "../../script/xenia-control-postgres.mjs";
import { readControlConfig, type ControlConfig } from "./config";
import { setupControl } from "./setup";
import { ControlStore } from "./store";
import { createControlApp } from "./app";
import { ControlTwoFactor } from "./two-factor";
import { twoFactorKeyId } from "./two-factor-crypto";
import { centralRecoveryState } from "./recovery-state";

let fixture: ReturnType<typeof createDisposableXeniaPostgres>, store: ControlStore, config: ControlConfig;
let ownerId: string, now = Date.UTC(2026, 11, 18, 15), sequence = 0;
const username = "fixture.security", password = "Only-A-Local-Security-Fixture!", key = randomBytes(32);
before(async () => {
  fixture = createDisposableXeniaPostgres();
  config = readControlConfig({ ...fixture.env, XENIA_CONTROL_DEMO: "false", XENIA_CONTROL_TOTP_ENCRYPTION_KEY: key.toString("base64") });
  await setupControl(config, { username, name: "Seguridad ficticia", password });
  store = new ControlStore(config);
  ownerId = (await store.credentials(username))!.id;
}, { timeout: 60000 });
beforeEach(async () => {
  now = Date.UTC(2026, 11, 18, 15);
  await store.central.query(`UPDATE xenia_control.principals SET active=true,totp_enabled=false,totp_secret_encrypted=NULL,
    totp_backup_hashes='{}',totp_last_step=NULL,totp_failed_attempts=0,totp_locked_until=NULL,session_version=session_version+1 WHERE id=$1`, [ownerId]);
  await store.central.query("DELETE FROM xenia_control.sessions; DELETE FROM xenia_control.offsite_backups;");
});
after(async () => { await store?.close(); fixture?.close(); });

class BrowserClient {
  cookie = ""; csrf = "";
  constructor(readonly base: string) {}
  async request(path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) {
    const response = await fetch(this.base + path, { method, redirect: "manual", headers: {
      "Content-Type": "application/json", Origin: this.base, Cookie: this.cookie, "X-CSRF-Token": this.csrf, ...headers,
    }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    for (const value of response.headers.getSetCookie()) if (value.startsWith("xenia-control=")) this.cookie = value.split(";")[0];
    const data = response.headers.get("content-type")?.includes("application/json") ? await response.json() : {};
    if (data.csrfToken) this.csrf = data.csrfToken;
    return { status: response.status, data, headers: response.headers };
  }
  login() { return this.request("/api/login", "POST", { username, password }); }
}
async function withApp(run: (base: string) => Promise<void>, overrides: Partial<ControlConfig> = {}) {
  const local = { ...config, ...overrides }, app = await createControlApp(local, { now: () => now });
  const server: Server = app.app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; local.origin = base;
  try { await run(base); }
  finally { await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }); await app.close(); }
}
/** Only synthetic key-coverage metadata: actual encrypted archive/readback is covered by recovery/offsite tests. */
async function trustSyntheticBackup() {
  const state = await centralRecoveryState(store.central);
  await store.central.query(`INSERT INTO xenia_control.offsite_backups
    (run_id,slot,destination_digest,runtime_id,key_id,status,object_key,started_at,verified_at,source_revision,security_key_id)
    VALUES($1,$2,$3,$4,$5,'verified',$6,$7,$7,$8,$9)`,
    [randomUUID(), new Date(now).toISOString(), "a".repeat(64), state.runtime_id, "b".repeat(64), "fixture-only-" + sequence++,
      new Date(now), "c".repeat(40), twoFactorKeyId(key)]);
}
async function enroll(client: BrowserClient) {
  await trustSyntheticBackup();
  assert.equal((await client.login()).status, 200);
  const setup = await client.request("/api/security/2fa/setup", "POST", { password });
  assert.equal(setup.status, 200);
  const token = await generate({ secret: setup.data.secret, epoch: now / 1000 });
  const confirmed = await client.request("/api/security/2fa/confirm", "POST", { code: token });
  assert.equal(confirmed.status, 200);
  return { secret: setup.data.secret as string, codes: confirmed.data.backupCodes as string[] };
}

test("activation requires a separately configured key and verified key coverage", async () => {
  await withApp(async base => {
    const client = new BrowserClient(base); assert.equal((await client.login()).status, 200);
    assert.equal((await client.request("/api/security/2fa")).data.setupAvailable, false);
    assert.equal((await client.request("/api/security/2fa/setup", "POST", { password })).status, 503);
    await trustSyntheticBackup();
    assert.equal((await client.request("/api/security/2fa")).data.setupAvailable, true);
    assert.equal((await client.request("/api/security/2fa/setup", "POST", { password })).status, 200);
    await client.request("/api/security/2fa/cancel", "POST", {});
    assert.equal((await client.request("/api/security/2fa/confirm", "POST", { code: "123456" })).status, 400);
  });
  await withApp(async base => {
    const client = new BrowserClient(base); await client.login();
    assert.equal((await client.request("/api/security/2fa")).data.setupAvailable, false);
  }, { twoFactorKey: undefined });
});
test("enrollment reauthenticates, stores only encrypted seed/hashes and revokes previous sessions", async () => {
  await withApp(async base => {
    const owner = new BrowserClient(base), previous = new BrowserClient(base); await trustSyntheticBackup();
    await owner.login(); await previous.login();
    assert.equal((await owner.request("/api/security/2fa/setup", "POST", { password: "wrong" })).status, 400);
    assert.equal((await owner.request("/api/security/2fa/setup", "POST", { password }, { "X-CSRF-Token": "wrong" })).status, 403);
    const setup = await owner.request("/api/security/2fa/setup", "POST", { password });
    assert.equal(setup.status, 200); assert.match(setup.data.qrCodeDataUrl, /^data:image\/png/);
    const sessions = (await store.central.query("SELECT sess FROM xenia_control.sessions")).rows;
    assert.equal(JSON.stringify(sessions).includes(setup.data.secret), false);
    const token = await generate({ secret: setup.data.secret, epoch: now / 1000 });
    const confirmed = await owner.request("/api/security/2fa/confirm", "POST", { code: token });
    assert.equal(confirmed.status, 200); assert.equal(confirmed.data.backupCodes.length, 10);
    assert.equal((await previous.request("/api/properties")).status, 401);
    const row = (await store.central.query("SELECT * FROM xenia_control.principals WHERE id=$1", [ownerId])).rows[0];
    assert.equal(row.totp_enabled, true); assert.equal(row.totp_backup_hashes.length, 10);
    assert.equal(JSON.stringify(row).includes(setup.data.secret), false);
    for (const code of confirmed.data.backupCodes) assert.equal(JSON.stringify(row).includes(code), false);
    assert.deepEqual((await owner.request("/api/security/2fa")).data, { enabled: true, recoveryCodesRemaining: 10, setupAvailable: true });
  });
});
test("password alone grants neither panel access nor SSO, and a valid factor rotates the session", async () => {
  await withApp(async base => {
    const active = new BrowserClient(base), enrolled = await enroll(active), login = new BrowserClient(base);
    const first = await login.login(); assert.equal(first.status, 202); assert.equal(first.data.user, null);
    assert.equal(first.data.requiresTwoFactor, true);
    const pendingCookie = login.cookie;
    assert.equal((await login.request("/api/session")).data.user, null);
    assert.equal((await login.request("/api/properties")).status, 401);
    assert.equal((await login.request("/api/security/2fa")).status, 401);
    const params = new URLSearchParams({ client_id: randomUUID(), state: randomBytes(32).toString("base64url"), code_challenge: randomBytes(32).toString("base64url") });
    const sso = await login.request("/pms/authorize?" + params); assert.equal(sso.status, 303); assert.equal(sso.headers.get("location"), "/");
    now += 30_000; const token = await generate({ secret: enrolled.secret, epoch: now / 1000 });
    assert.equal((await login.request("/api/mfa/verify", "POST", { code: token }, { Origin: "https://untrusted.invalid" })).status, 403);
    assert.equal((await login.request("/api/mfa/verify", "POST", { code: token }, { "X-CSRF-Token": "bad" })).status, 403);
    const completed = await login.request("/api/mfa/verify", "POST", { code: token });
    assert.equal(completed.status, 200); assert.equal(completed.data.user.id, ownerId);
    assert.notEqual(login.cookie, pendingCookie); assert.equal(completed.data.redirectTo, "/pms/authorize?" + params);
    assert.equal((await login.request("/api/properties")).status, 200);
  });
});
test("concurrent use of one recovery code succeeds once across independent challenges", async () => {
  await withApp(async base => {
    const active = new BrowserClient(base), { codes } = await enroll(active);
    const a = new BrowserClient(base), b = new BrowserClient(base); await a.login(); await b.login();
    const outcomes = await Promise.all([a.request("/api/mfa/verify", "POST", { code: codes[0] }), b.request("/api/mfa/verify", "POST", { code: codes[0] })]);
    assert.deepEqual(outcomes.map(o => o.status).sort(), [200, 401]);
    assert.equal((await active.request("/api/security/2fa")).data.recoveryCodesRemaining, 9);
    const c = new BrowserClient(base); await c.login();
    assert.equal((await c.request("/api/mfa/verify", "POST", { code: codes[0] })).status, 401);
  });
});
test("concurrent use of a TOTP step succeeds once across independent challenges", async () => {
  await withApp(async base => {
    const active = new BrowserClient(base), { secret } = await enroll(active);
    const a = new BrowserClient(base), b = new BrowserClient(base); await a.login(); await b.login();
    now += 30_000;
    const code = await generate({ secret, epoch: now / 1000 });
    const outcomes = await Promise.all([a.request("/api/mfa/verify", "POST", { code }), b.request("/api/mfa/verify", "POST", { code })]);
    assert.deepEqual(outcomes.map(o => o.status).sort(), [200, 401]);
  });
});
test("replayed TOTP and expired or revoked challenges never complete a login", async () => {
  await withApp(async base => {
    const active = new BrowserClient(base), { secret } = await enroll(active), login = new BrowserClient(base);
    await login.login(); const repeated = await generate({ secret, epoch: now / 1000 });
    assert.equal((await login.request("/api/mfa/verify", "POST", { code: repeated })).status, 401);
    now += 6 * 60_000;
    assert.equal((await login.request("/api/mfa/verify", "POST", { code: await generate({ secret, epoch: now / 1000 }) })).status, 401);
    assert.equal((await login.request("/api/session")).data.user, null);
    const changed = new BrowserClient(base); await changed.login();
    await store.central.query("UPDATE xenia_control.principals SET session_version=session_version+1 WHERE id=$1", [ownerId]);
    assert.equal((await changed.request("/api/mfa/verify", "POST", { code: await generate({ secret, epoch: now / 1000 }) })).status, 401);
  });
});
test("account-level attempt limits span challenges and expire without disabling the account", async () => {
  await withApp(async base => {
    const active = new BrowserClient(base), { codes } = await enroll(active), a = new BrowserClient(base), b = new BrowserClient(base);
    await a.login(); await b.login();
    const invalid = codes.includes("000000-000000-000000-000000") ? "111111-111111-111111-111111" : "000000-000000-000000-000000";
    for (let i = 0; i < 5; i++) assert.equal((await (i % 2 ? a : b).request("/api/mfa/verify", "POST", { code: invalid })).status, i === 4 ? 429 : 401);
    assert.equal((await a.request("/api/mfa/verify", "POST", { code: codes[0] })).status, 429);
    now += 5 * 60_000 + 1000;
    const fresh = new BrowserClient(base); await fresh.login();
    assert.equal((await fresh.request("/api/mfa/verify", "POST", { code: codes[0] })).status, 200);
    assert.equal((await store.principal(ownerId))!.active, true);
  });
});
test("regenerating and disabling require fresh proof and invalidate previous accesses and codes", async () => {
  await withApp(async base => {
    const active = new BrowserClient(base), { codes } = await enroll(active), other = new BrowserClient(base);
    await other.login(); await other.request("/api/mfa/verify", "POST", { code: codes[0] });
    assert.equal((await active.request("/api/security/2fa/disable", "POST", { password: "wrong", code: codes[1] })).status, 400);
    const replaced = await active.request("/api/security/2fa/regenerate", "POST", { password, code: codes[1] });
    assert.equal(replaced.status, 200); assert.equal(replaced.data.backupCodes.length, 10);
    assert.equal((await other.request("/api/properties")).status, 401);
    const next = new BrowserClient(base); await next.login();
    assert.equal((await next.request("/api/mfa/verify", "POST", { code: codes[2] })).status, 401);
    assert.equal((await active.request("/api/security/2fa/disable", "POST", { password, code: replaced.data.backupCodes[0] })).status, 200);
    assert.equal((await active.request("/api/security/2fa")).data.enabled, false);
    assert.equal((await new BrowserClient(base).login()).status, 200);
    const row = (await store.central.query("SELECT totp_secret_encrypted,totp_backup_hashes,totp_last_step FROM xenia_control.principals WHERE id=$1", [ownerId])).rows[0];
    assert.deepEqual(row, { totp_secret_encrypted: null, totp_backup_hashes: [], totp_last_step: null });
  });
});
test("a configured factor cannot start with a missing or different encryption key, even while inactive", async () => {
  await withApp(async base => { await enroll(new BrowserClient(base)); });
  const unconfigured = new ControlStore({ ...config, twoFactorKey: undefined });
  try { await assert.rejects(() => new ControlTwoFactor(unconfigured).assertConfiguration(), /clave/); }
  finally { await unconfigured.close(); }
  const other = new ControlStore({ ...config, twoFactorKey: randomBytes(32) });
  try { await assert.rejects(() => new ControlTwoFactor(other).assertConfiguration(), /clave/); }
  finally { await other.close(); }
  await store.central.query("UPDATE xenia_control.principals SET active=false WHERE id=$1", [ownerId]);
  const missing = new ControlStore({ ...config, twoFactorKey: undefined });
  try { await assert.rejects(() => new ControlTwoFactor(missing).assertConfiguration(), /clave/); }
  finally { await missing.close(); }
});
test("canceling a partial login clears the challenge without creating an authenticated session", async () => {
  await withApp(async base => {
    const active = new BrowserClient(base); await enroll(active);
    assert.equal((await active.request("/api/mfa/cancel", "POST", {})).status, 400);
    const pending = new BrowserClient(base); await pending.login();
    assert.equal((await pending.request("/api/mfa/cancel", "POST", {})).status, 200);
    assert.equal((await pending.request("/api/session")).data.user, null);
    assert.equal((await pending.request("/api/properties")).status, 401);
  });
});

test("rerunning preparation preserves an enabled factor, consumed TOTP steps and remaining recovery codes", async () => {
  await withApp(async base => {
    const active = new BrowserClient(base), { codes } = await enroll(active), login = new BrowserClient(base);
    await login.login();
    assert.equal((await login.request("/api/mfa/verify", "POST", { code: codes[0] })).status, 200);
    const query = "SELECT totp_enabled,totp_secret_encrypted,totp_backup_hashes,totp_last_step,session_version FROM xenia_control.principals WHERE id=$1";
    const before = (await store.central.query(query, [ownerId])).rows[0];
    assert.equal(before.totp_enabled, true); assert.equal(before.totp_backup_hashes.length, 9);
    await store.initializeCentral();
    assert.deepEqual((await store.central.query(query, [ownerId])).rows[0], before);
    assert.equal((await login.request("/api/properties")).status, 200);
    const retry = new BrowserClient(base); await retry.login();
    assert.equal((await retry.request("/api/mfa/verify", "POST", { code: codes[0] })).status, 401);
  });
});
