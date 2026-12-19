import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
// @ts-expect-error This fixture creates a private cluster and ignores supplied database URLs.
import { createDisposableXeniaPostgres } from "../../script/xenia-control-postgres.mjs";
import { readControlConfig } from "./config";
import { setupControl } from "./setup";
import { createControlApp } from "./app";
import { SIGNAL_MAX_AGE_MS, supervisionDay, summarizeSignal } from "./supervision";
import type { Principal } from "./store";

const revision = "a".repeat(40);
function signal(at = new Date()) {
  const observedAt = at.toISOString();
  return {
    databaseId: randomUUID(), runtimeId: randomUUID(), revision, observedAt,
    assistant: { state: "ready", revision: "b".repeat(40) },
    backups: {
      pms: { state: "verified", lastAttemptAt: new Date(at.getTime() - 30_000).toISOString(),
        lastVerifiedAt: new Date(at.getTime() - 10_000).toISOString(), verificationId: randomUUID(),
        archiveDigest: "c".repeat(64), archiveBytes: 12345 },
      assistant: null,
    },
    usage: { day: supervisionDay(at), spentUSD: 0, reservedUSD: 0.05, limitUSD: 1, uncertain: false },
  };
}
test("an active catalog entry without evidence cannot become a healthy signal or zero usage", () => {
  const value = summarizeSignal(null, null, null, new Date());
  assert.equal(value.signal, "missing");
  assert.equal(value.assistant.status, "unknown");
  assert.equal(value.backups.pms.status, "unknown");
  assert.equal(value.usage, null);
});
test("a current signal distinguishes reported verification, unknown coverage and known zero spend", () => {
  const now = new Date("2026-12-13T18:00:00Z"), input = signal(now);
  const value = summarizeSignal(input, now, now, now);
  assert.equal(value.assistant.status, "ready");
  assert.equal(value.backups.pms.status, "reported_verified");
  assert.equal(value.backups.assistant.status, "unknown");
  assert.equal(value.usage?.spentUSD, 0);
});
test("signals expire at fifteen minutes without turning stale observations into current usage", () => {
  const observed = new Date("2026-12-13T18:00:00Z"), input = signal(observed);
  const value = summarizeSignal(input, observed, observed, new Date(observed.getTime() + SIGNAL_MAX_AGE_MS));
  assert.equal(value.signal, "stale");
  assert.equal(value.assistant.status, "stale");
  assert.equal(value.backups.pms.status, "stale");
  assert.equal(value.usage, null);
});
test("Argentina midnight invalidates yesterday's spend while the assistant signal remains fresh", () => {
  const observed = new Date("2026-12-14T02:58:00Z"), input = signal(observed);
  const value = summarizeSignal(input, observed, observed, new Date("2026-12-14T03:01:00Z"));
  assert.equal(value.assistant.status, "ready");
  assert.equal(value.usage, null);
});
test("reserved money and uncertainty affect the displayed budget; old backups do not stay green", () => {
  const now = new Date("2026-12-13T18:00:00Z"), input = signal(now);
  input.usage.reservedUSD = 1;
  assert.equal(summarizeSignal(input, now, now, now).usage?.status, "exhausted");
  input.usage.uncertain = true;
  assert.equal(summarizeSignal(input, now, now, now).usage?.status, "uncertain");
  input.backups.pms.lastVerifiedAt = "2026-12-13T00:00:00Z";
  input.backups.pms.lastAttemptAt = "2026-12-12T23:59:00Z";
  assert.equal(summarizeSignal(input, now, now, now).backups.pms.status, "stale");
  input.backups.pms.state = "failed";
  assert.equal(summarizeSignal(input, now, now, now).backups.pms.status, "error");
  input.backups.pms.state = "running";
  assert.equal(summarizeSignal(input, now, now, now).backups.pms.status, "error");
});
test("invalid or future persisted contact timestamps never become a fresh observation", () => {
  const now = new Date("2026-12-13T18:00:00Z"), input = signal(now);
  assert.equal(summarizeSignal(input, now, new Date(now.getTime() + 1), now).signal, "missing");
  assert.equal(summarizeSignal(input, new Date(now.getTime() + 1), now, now).signal, "missing");
});

let fixture: ReturnType<typeof createDisposableXeniaPostgres>;
let control: Awaited<ReturnType<typeof createControlApp>>;
let server: ReturnType<typeof control.app.listen>, base: string;
let cookie = "", owner: Principal, organizationId: string;
let origin: string;
before(async () => {
  fixture = createDisposableXeniaPostgres();
  const config = readControlConfig(fixture.env);
  await setupControl(config);
  control = await createControlApp(config);
  server = control.app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  base = origin = config.origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const response = await fetch(base + "/api/demo-login", { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ persona: "owner" }) });
  owner = (await response.json()).user;
  cookie = response.headers.getSetCookie().find(value => value.startsWith("xenia-control="))!.split(";")[0];
  organizationId = (await control.store.organizations())[0].id;
});
after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  await control?.close();
  fixture?.close();
});
async function get(query = "", session = cookie) {
  const response = await fetch(base + "/api/admin/supervision" + query, { headers: { Cookie: session } });
  return { response, data: await response.json() };
}
let installationNumber = 0;
async function installation() {
  const number = ++installationNumber;
  const property = await control.store.createProperty(owner, {
    name: "Establecimiento ficticio " + number, slug: "signal-" + number,
    organizationId, modules: ["lodging"], storageKind: "pms", requestId: randomUUID(),
  });
  const config = await control.pms.configure(owner, property.id, "http://127.0.0.1:" + (4400 + number), "custom");
  const input = signal();
  await control.pms.ready(config.clientId, (await control.pms.authenticate(config.clientId, config.clientSecret)).credentialVersion, {
    databaseId: input.databaseId, runtimeId: input.runtimeId, propertyId: property.id,
    revision, template: "custom", mode: "qa", operationsEnabled: true,
  });
  return { ...config, input };
}
async function post(client: Awaited<ReturnType<typeof installation>>, input: unknown = client.input, secret = client.clientSecret, runtime = client.input.runtimeId) {
  const response = await fetch(base + "/api/pms/supervision", {
    method: "POST", headers: { "Content-Type": "application/json", "X-Xenia-PMS-Instance": runtime,
      Authorization: "Basic " + Buffer.from(client.clientId + ":" + secret).toString("base64") },
    body: JSON.stringify(input),
  });
  return { response, data: await response.json() };
}
test("anonymous and hotel users cannot read the fleet dashboard", async () => {
  const anonymous = await get("", "");
  assert.equal(anonymous.response.status, 401);
  assert.equal(anonymous.response.headers.get("cache-control"), "no-store");
  for (const persona of ["manager", "reception", "viewer"]) {
    const response = await fetch(base + "/api/demo-login", { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ persona }) });
    const limitedCookie = response.headers.getSetCookie().find(value => value.startsWith("xenia-control="))!.split(";")[0];
    assert.equal((await get("", limitedCookie)).response.status, 403);
  }
});
test("authenticated signals are confined to their installation and return only safe summary fields", async () => {
  const a = await installation(), b = await installation();
  assert.equal((await post(a)).response.status, 200);
  const { data } = await get();
  const first = data.items.find((p: any) => p.id === a.propertyId), second = data.items.find((p: any) => p.id === b.propertyId);
  assert.equal(first.assistant.status, "ready");
  assert.equal(second.administrativeStatus, "active");
  assert.equal(second.signal, "missing");
  assert.equal(second.usage, null);
  assert.equal(JSON.stringify(data).includes(a.clientSecret), false);
  for (const privateField of ["credential_hash", "databaseId", "archiveDigest", "payload"])
    assert.equal(JSON.stringify(data).includes(privateField), false);
  assert.equal((await post(a, { ...a.input, propertyId: b.propertyId })).response.status, 400);
  assert.equal((await post(a, b.input)).response.status, 403);
  assert.equal((await get()).data.items.find((p: any) => p.id === b.propertyId).signal, "missing");
});
test("bad credentials, runtime, revision and database identity cannot publish a signal", async () => {
  const a = await installation();
  assert.equal((await post(a, a.input, "x".repeat(43))).response.status, 401);
  assert.equal((await post(a, a.input, a.clientSecret, randomUUID())).response.status, 403);
  for (const changed of [{ revision: "d".repeat(40) }, { databaseId: randomUUID() }, { runtimeId: randomUUID() }])
    assert.equal((await post(a, { ...a.input, ...changed })).response.status, 403);
});
test("negative spend, incomplete backup evidence, private fields and impossible dates are rejected", async () => {
  const a = await installation();
  for (const body of [
    { ...a.input, usage: { ...a.input.usage, spentUSD: -1 } },
    { ...a.input, usage: { ...a.input.usage, day: "2026-02-31" } },
    { ...a.input, assistant: { ...a.input.assistant, token: "must-not-be-stored" } },
    { ...a.input, backups: { ...a.input.backups, pms: { ...a.input.backups.pms, archiveDigest: null } } },
    { ...a.input, observedAt: new Date(Date.now() + 60_000).toISOString() },
    { ...a.input, observedAt: new Date(Date.now() - 6 * 60_000).toISOString() },
    { ...a.input, backups: { ...a.input.backups, pms: { ...a.input.backups.pms, lastVerifiedAt: new Date(Date.now() + 20_000).toISOString() } } },
  ]) assert.equal((await post(a, body)).response.status, 400);
  assert.equal((await get()).data.items.find((p: any) => p.id === a.propertyId).signal, "missing");
});
test("replayed signals do not renew last contact; old and conflicting observations are refused", async () => {
  const a = await installation();
  const first = await post(a), replay = await post(a);
  assert.equal(replay.data.replayed, true);
  assert.equal(replay.data.receivedAt, first.data.receivedAt);
  assert.equal((await post(a, { ...a.input, assistant: null })).response.status, 409);
  assert.equal((await post(a, { ...a.input, observedAt: new Date(Date.parse(a.input.observedAt) - 1).toISOString() })).response.status, 409);
});
test("rotating the installation makes the previous signal and old publisher unavailable", async () => {
  const a = await installation();
  await post(a);
  await control.pms.configure(owner, a.propertyId, a.origin, "custom");
  assert.equal((await post(a)).response.status, 401);
  const row = (await get()).data.items.find((p: any) => p.id === a.propertyId);
  assert.equal(row.signal, "missing");
  assert.equal(row.assistant.status, "unknown");
});
test("central recovery fences both the report endpoint and the new table", async () => {
  const a = await installation();
  await control.store.central.query("UPDATE xenia_control.recovery_state SET state='frozen'");
  try {
    assert.equal((await post(a)).response.status, 503);
    assert.equal((await get()).response.status, 503);
    await assert.rejects(control.store.central.query("DELETE FROM xenia_control.supervision_signals"), (error: any) => error.code === "55000");
  } finally {
    await control.store.central.query("UPDATE xenia_control.recovery_state SET state='ready'");
  }
});
test("disabled installations and a changed confirmed revision invalidate former signals", async () => {
  const a = await installation();
  await post(a);
  await control.store.central.query("UPDATE xenia_control.pms_installations SET enabled=false WHERE client_id=$1", [a.clientId]);
  assert.equal((await get()).data.items.find((p: any) => p.id === a.propertyId).signal, "missing");
  assert.equal((await post(a)).response.status, 401);
  await control.store.central.query("UPDATE xenia_control.pms_installations SET enabled=true,verified_revision=$2 WHERE client_id=$1", [a.clientId, "e".repeat(40)]);
  assert.equal((await get()).data.items.find((p: any) => p.id === a.propertyId).signal, "missing");
  assert.equal((await post(a)).response.status, 403);
});
test("concurrent out-of-order delivery preserves the newest observation", async () => {
  const a = await installation();
  const older = { ...a.input, observedAt: new Date(Date.now() - 2000).toISOString() };
  const newer = { ...a.input, observedAt: new Date(Date.now() - 1000).toISOString(), usage: { ...a.input.usage, spentUSD: 0.2 } };
  const responses = await Promise.all([post(a, older), post(a, newer)]);
  assert.ok([200, 409].includes(responses[0].response.status));
  assert.equal(responses[1].response.status, 200);
  const final = (await get()).data.items.find((p: any) => p.id === a.propertyId);
  assert.equal(final.observedAt, newer.observedAt);
  assert.equal(final.usage.spentUSD, 0.2);
});
test("stable pagination is complete and rejects unbounded or malformed requests", async () => {
  const all = (await get("?limit=100")).data.items.map((p: any) => p.id), seen: string[] = [];
  let after: string | null = null;
  do {
    const { data } = await get("?limit=2" + (after ? "&after=" + after : ""));
    seen.push(...data.items.map((p: any) => p.id));
    after = data.nextCursor;
  } while (after && seen.length <= all.length);
  assert.deepEqual(seen, all);
  for (const query of ["?limit=0", "?limit=101", "?after=not-a-uuid", "?propertyId=" + randomUUID()])
    assert.equal((await get(query)).response.status, 400);
});
