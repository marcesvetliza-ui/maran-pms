import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash, createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import pg from "pg";
// @ts-expect-error Owns a newly created Unix-socket-only cluster; no operational URL is consumed.
import { createDisposableXeniaPostgres } from "../../script/xenia-control-postgres.mjs";
// @ts-expect-error Exports SQL locally, without connecting to a configured database.
import { exportXeniaPmsSchema } from "../../script/xenia-pms-schema.mjs";
import { readControlConfig } from "../xenia-control/config";
import { setupControl } from "../xenia-control/setup";
import { createControlApp } from "../xenia-control/app";
import { Supervision } from "../xenia-control/supervision";
import { supervisionDay } from "../../shared/xeniaSupervision";
import { readXeniaPmsConfig, type XeniaPmsConfig } from "./config";
import { setupXeniaPms } from "./setup";
import { recoveryState, RECOVERY_LOCK } from "./recovery-state";
import { publishPmsSupervision, SupervisionPublishError, type SupervisionSources } from "./supervision";
import { assistantSupervisionSource } from "./supervision-assistant";
import { assistantBackupSupervisionSource, type SignedAssistantEvidence } from "./supervision-evidence";
import { runSupervisionCommand } from "./supervision-cli";

const revision = "a".repeat(40), assistantRevision = "b".repeat(40);
const assistantInstallation = "assistant-fixture-only", assistantToken = randomBytes(32).toString("hex");
const key = randomBytes(32);
let fixture: ReturnType<typeof createDisposableXeniaPostgres>;
let control: Awaited<ReturnType<typeof createControlApp>>, centralServer: Server, assistantServer: Server;
let assistantOrigin: string, owner: any;
type Installation = { config: XeniaPmsConfig; pool: pg.Pool; reader: pg.Pool; runtime: string; env: NodeJS.ProcessEnv };
const installations: Installation[] = [];
const requests: { path: string; method: string; authorization?: string; installation?: string; reviewer?: string }[] = [];
let healthPatch: Record<string, unknown> = {}, usagePatch: Record<string, unknown> = {}, mode = "ok";
const health = () => ({ status: "ok", mode: "pilot", configured: true, conversational: true,
  version: assistantRevision, engine: "simulation", workflowSimulation: true,
  chatRuntime: { id: "fixture-runtime", dailyCapUsd: 1 }, ...healthPatch });
const usage = () => ({ day: supervisionDay(new Date()), spentUsd: 0.12, reservedUsd: 0.03, dailyUsd: 2,
  reason: null, chatEnabled: true, notificationRecipient: "private@example.invalid", conversations: "NEVER-COPY", ...usagePatch });

async function listen(server: Server) {
  server.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
async function close(server?: Server) {
  if (!server) return;
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
}
before(async () => {
  fixture = createDisposableXeniaPostgres();
  const config = readControlConfig(fixture.env);
  await setupControl(config);
  control = await createControlApp(config);
  centralServer = createServer(control.app);
  config.origin = await listen(centralServer);
  owner = (await control.store.credentials("admin.demo"))!;
  const organizationId = (await control.store.organizations())[0].id;
  await control.store.central.query("CREATE ROLE supervision_reader NOSUPERUSER NOCREATEDB NOCREATEROLE LOGIN");
  const urls = JSON.parse(fixture.env.XENIA_PROPERTY_DATABASES), schema = exportXeniaPmsSchema();
  await control.store.central.query("CREATE DATABASE xenia_supervision_second");
  for (let index = 0; index < 2; index++) {
    const property = await control.store.createProperty(owner, {
      name: `Hotel ficticio ${index}`, slug: `publisher-${index}`, organizationId,
      modules: ["lodging"], storageKind: "pms", requestId: randomUUID(),
    });
    const profile = await control.pms.configure(owner, property.id, `http://127.0.0.1:${5100 + index}`, "custom");
    const url = new URL(urls.extra);
    if (index) url.pathname = "/xenia_supervision_second";
    const env: NodeJS.ProcessEnv = {
      XENIA_PMS_MODE: "qa", DATABASE_URL: url.href, SESSION_SECRET: randomBytes(40).toString("hex"),
      XENIA_PMS_ORIGIN: profile.origin, XENIA_CONTROL_ORIGIN: config.origin,
      XENIA_PMS_PROPERTY_ID: property.id, XENIA_PMS_CLIENT_ID: profile.clientId, XENIA_PMS_CLIENT_SECRET: profile.clientSecret,
      XENIA_PMS_TEMPLATE: "custom", XENIA_PMS_PROPERTY_NAME: property.name, NODE_ENV: "test",
    };
    const pms = readXeniaPmsConfig(env)!;
    await setupXeniaPms(pms, schema);
    const pool = new pg.Pool({ connectionString: pms.databaseUrl });
    const runtime = (await recoveryState(pool)).runtime_id;
    const databaseId = (await pool.query("SELECT database_instance_id FROM xenia_pms.installation WHERE singleton")).rows[0].database_instance_id;
    const credential = (await control.pms.authenticate(pms.clientId, pms.clientSecret)).credentialVersion;
    await control.pms.ready(pms.clientId, credential, { databaseId, runtimeId: runtime, propertyId: property.id,
      revision, template: "custom", mode: "qa", operationsEnabled: false });
    await pool.query("GRANT USAGE ON SCHEMA xenia_pms TO supervision_reader; GRANT SELECT ON ALL TABLES IN SCHEMA xenia_pms TO supervision_reader");
    url.username = "supervision_reader";
    const reader = new pg.Pool({ connectionString: url.href, max: 1, connectionTimeoutMillis: 2000,
      options: "-c default_transaction_read_only=on" });
    installations.push({ config: pms, pool, reader, runtime, env });
  }
  assistantServer = createServer((req, res) => {
    requests.push({ path: req.url!, method: req.method!, authorization: req.headers.authorization,
      installation: req.headers["x-support-installation"] as string, reviewer: req.headers["x-support-reviewer"] as string });
    if (req.url === "/usage" && (req.headers.authorization !== "Bearer " + assistantToken || req.headers["x-support-installation"] !== assistantInstallation)) {
      res.writeHead(403).end("PRIVATE-ERROR"); return;
    }
    if (mode === "redirect") { res.writeHead(302, { Location: "/must-not-follow" }).end(); return; }
    if (mode === "oversized") { res.end(JSON.stringify({ private: "x".repeat(17000) })); return; }
    if (req.url !== "/health" && req.url !== "/usage") { res.writeHead(404).end(); return; }
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(req.url === "/health" ? health() : usage()));
  });
  assistantOrigin = await listen(assistantServer);
}, { timeout: 60_000 });
after(async () => {
  await close(assistantServer); await close(centralServer);
  for (const i of installations) { await i.reader.end(); await i.pool.end(); }
  await control?.close(); fixture?.close(); key.fill(0);
});
const assistantSource = (overrides = {}) => assistantSupervisionSource({ origin: assistantOrigin,
  installation: assistantInstallation, revision: assistantRevision, token: assistantToken, fixture: true, ...overrides });
async function summary(index = 0) {
  const value = await new Supervision(control.store).list(owner, {});
  return value.items.find(item => item.id === installations[index].config.propertyId)!;
}
const publish = (index = 0, sources: SupervisionSources = {}, extra = {}) => publishPmsSupervision({
  pool: installations[index].reader, config: installations[index].config, revision, sources, ...extra,
});
function signed(data: unknown) {
  const signature = createHmac("sha256", createHmac("sha256", key).update("xenia-assistant-receipt-v1").digest())
    .update(JSON.stringify(data)).digest("hex");
  return Buffer.from(JSON.stringify({ data, signature }));
}
function evidence(now: Date) {
  // Receipts use the exact wire format of the existing assistant backup worker.
  const hour = new Date(now);
  if (now.getUTCHours() < 6) { hour.setUTCDate(hour.getUTCDate() - 1); hour.setUTCHours(18, 0, 0, 0); }
  else hour.setUTCHours(now.getUTCHours() >= 18 ? 18 : 6, 0, 0, 0);
  const slot = hour.toISOString().slice(0, 13), objectKey = `assistant/${assistantInstallation}/archives/${slot}-${randomUUID()}.xab`;
  const owner = { format: 1, profile: "xenia-assistant", installation: assistantInstallation, mode: "fixture",
    keyId: createHash("sha256").update(key).digest("hex"), files: "database-only-v1" };
  const attempt = { format: 1, slot, objectKey, startedAt: hour.toISOString() };
  const receipt = { format: 1, profile: "xenia-assistant", installation: assistantInstallation, revision: assistantRevision,
    pointId: randomUUID(), slot, objectKey, digest: "c".repeat(64), bytes: 2048, createdAt: hour.toISOString() };
  return { owner, attempt, receipt };
}
function backupSource(value: ReturnType<typeof evidence>, raw?: Partial<SignedAssistantEvidence>) {
  return assistantBackupSupervisionSource({ installation: assistantInstallation, revision: assistantRevision, mode: "fixture", key,
    readLatest: async () => ({ owner: signed(value.owner), attempt: signed(value.attempt), receipt: signed(value.receipt), ...raw }) });
}

test("disabled and offline configuration checks do not acquire a connection or read secrets", async () => {
  assert.deepEqual(await runSupervisionCommand("send-once", { DATABASE_URL: "invalid", XENIA_SUPERVISION_ENABLED: "false" }), { status: "publisher_disabled" });
  assert.deepEqual(await runSupervisionCommand("send-once", {}), { status: "publisher_disabled" });
  await assert.rejects(runSupervisionCommand("send-once", { XENIA_SUPERVISION_ENABLED: "yes" }), /invalid_configuration/);
  const result = await runSupervisionCommand("check", { ...installations[0].env, DATABASE_URL: "postgresql://nobody@unreachable.invalid/db",
    XENIA_SUPERVISION_ENABLED: "true" }, revision);
  assert.equal(result.status, "publisher_configuration_valid");
  assert.equal(requests.length, 0);
});
test("assistant sources pin private origins and require explicit loopback fixtures", () => {
  for (const origin of ["https://example.invalid", "http://169.254.169.254", assistantOrigin + "/health", assistantOrigin + "?token=private", "http://user:secret@svc.railway.internal"]) {
    assert.throws(() => assistantSource({ origin }));
  }
  assert.throws(() => assistantSource({ fixture: false }));
  assert.doesNotThrow(() => assistantSource({ origin: "http://assistant.railway.internal:3000", fixture: false }));
});
test("assistant observations use authenticated GETs and expose only aggregate usage", async () => {
  requests.length = 0;
  const result = await assistantSource().read(AbortSignal.timeout(1000), new Date());
  assert.equal(result.assistant?.state, "ready");
  assert.equal(result.usage?.spentUSD, 0.12);
  assert.equal(result.usage?.reservedUSD, 0.03);
  assert.equal(result.usage?.limitUSD, 1);
  assert.deepEqual(requests.map(req => [req.path, req.method]).sort(), [["/health", "GET"], ["/usage", "GET"]]);
  assert.equal(requests.find(req => req.path === "/health")!.authorization, undefined);
  assert.equal(requests.find(req => req.path === "/usage")!.reviewer, undefined);
  for (const privateValue of [assistantToken, "private@example.invalid", "NEVER-COPY"])
    assert.equal(JSON.stringify(result).includes(privateValue), false);
  healthPatch = { engine: "codex", workflowSimulation: false };
  assert.equal((await assistantSource().read(AbortSignal.timeout(1000), new Date())).assistant?.state, "ready");
  healthPatch = {};
});
test("wrong identities, revisions, redirect responses and oversized bodies cannot report a ready assistant", async () => {
  for (const source of [assistantSource({ token: "wrong".repeat(10) }), assistantSource({ installation: "another-fixture" })])
    assert.equal((await source.read(AbortSignal.timeout(1000), new Date())).assistant?.state, "error");
  for (const patch of [{ version: "d".repeat(40) }, { workflowSimulation: false }, { chatRuntime: null }]) {
    healthPatch = patch;
    assert.equal((await assistantSource().read(AbortSignal.timeout(1000), new Date())).usage, null);
  }
  healthPatch = {};
  for (const failure of ["redirect", "oversized"]) {
    mode = failure; requests.length = 0;
    assert.equal((await assistantSource().read(AbortSignal.timeout(1000), new Date())).assistant?.state, "error");
    assert.equal(requests.some(req => req.path === "/must-not-follow"), false);
  }
  mode = "ok";
});
test("uncertain and estimated costs stay uncertain, and yesterday is never today's known zero", async () => {
  for (const patch of [{ reason: "unreconciled" }, { consumptionIsEstimate: true }]) {
    usagePatch = patch;
    assert.equal((await assistantSource().read(AbortSignal.timeout(1000), new Date())).usage?.uncertain, true);
  }
  usagePatch = { day: "2000-01-01", spentUsd: 0 };
  const previousDay = await assistantSource().read(AbortSignal.timeout(1000), new Date());
  assert.equal(previousDay.assistant?.state, "ready"); assert.equal(previousDay.usage, null);
  usagePatch = {};
});
test("signed backup evidence checks owner, latest claim, revision and the matching receipt", async () => {
  const now = new Date(), value = evidence(now);
  const result = await backupSource(value).read(AbortSignal.timeout(1000), now);
  assert.equal(result.backup?.state, "verified"); assert.equal(result.backup?.archiveBytes, 2048);
  assert.equal(result.backup?.verificationId, value.receipt.pointId);
  assert.equal(JSON.stringify(result).includes("objectKey"), false);
  const invalid = [
    { ...value, owner: { ...value.owner, installation: "another-fixture" } },
    { ...value, owner: { ...value.owner, mode: "live" } },
    { ...value, receipt: { ...value.receipt, revision: "d".repeat(40) } },
    { ...value, receipt: { ...value.receipt, objectKey: value.receipt.objectKey + "wrong" } },
    { ...value, attempt: { ...value.attempt, startedAt: new Date(now.getTime() + 60_000).toISOString() } },
  ];
  for (const changed of invalid) await assert.rejects(backupSource(changed).read(AbortSignal.timeout(1000), now));
  await assert.rejects(backupSource(value, { receipt: Buffer.from("unsigned") }).read(AbortSignal.timeout(1000), now));
  const altered = JSON.parse(signed(value.receipt).toString()); altered.data.bytes++;
  await assert.rejects(backupSource(value, { receipt: Buffer.from(JSON.stringify(altered)) }).read(AbortSignal.timeout(1000), now));
  await assert.rejects(backupSource(value, { attempt: null }).read(AbortSignal.timeout(1000), now));
});
test("an incomplete latest attempt does not inherit an earlier successful verification", async () => {
  const now = new Date("2026-12-13T18:01:00Z"), value = evidence(now);
  const source = backupSource(value, { receipt: null });
  const running = await source.read(AbortSignal.timeout(1000), now);
  assert.equal(running.backup?.state, "running"); assert.equal(running.backup?.lastVerifiedAt, null);
  const failed = await source.read(AbortSignal.timeout(1000), new Date("2026-12-13T18:30:00Z"));
  assert.equal(failed.backup?.state, "failed");
  assert.equal((await backupSource(value, { attempt: null, receipt: null }).read(AbortSignal.timeout(1000), now)).backup?.state, "unverified");
});
test("a SELECT-only PMS publishes through the real authenticated channel into its own dashboard row", async () => {
  const a = installations[0], now = new Date(), run = randomUUID();
  await assert.rejects(a.reader.query("INSERT INTO xenia_pms.offsite_backups(run_id) VALUES($1)", [randomUUID()]));
  await a.pool.query(`INSERT INTO xenia_pms.offsite_backups(run_id,slot,destination_digest,runtime_id,key_id,status,object_key,archive_digest,archive_bytes,started_at,verified_at)
    VALUES($1,'fixture','hidden-destination',$2,'hidden-key','verified','private-object','cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',12345,$3,$4)`,
    [run, a.runtime, new Date(now.getTime() - 30_000), new Date(now.getTime() - 10_000)]);
  const beforeRows = (await a.pool.query("SELECT to_jsonb(b) AS row FROM xenia_pms.offsite_backups b")).rows;
  assert.equal((await publish(0, { assistant: assistantSource(), assistantBackup: backupSource(evidence(now)) })).status, "signal_sent");
  const first = await summary(0), second = await summary(1);
  assert.equal(first.signal, "fresh"); assert.equal(first.assistant.status, "ready");
  assert.equal(first.backups.pms.status, "reported_verified"); assert.equal(first.backups.assistant.status, "reported_verified");
  assert.equal(first.usage?.spentUSD, 0.12); assert.equal(first.usage?.reservedUSD, 0.03);
  assert.equal(second.signal, "missing"); assert.equal(second.usage, null);
  assert.deepEqual((await a.pool.query("SELECT to_jsonb(b) AS row FROM xenia_pms.offsite_backups b")).rows, beforeRows);
  const payload = (await control.store.central.query("SELECT payload FROM xenia_control.supervision_signals WHERE client_id=$1", [a.config.clientId])).rows[0].payload;
  for (const privateValue of [assistantToken, "hidden-destination", "hidden-key", "private-object", "NEVER-COPY"])
    assert.equal(JSON.stringify(payload).includes(privateValue), false);
});
test("missing optional sources still deliver PMS coverage without inventing assistant usage", async () => {
  await publish(1);
  const result = await summary(1);
  assert.equal(result.signal, "fresh"); assert.equal(result.assistant.status, "unknown"); assert.equal(result.usage, null);
  assert.equal(result.backups.pms.status, "unverified"); assert.equal(result.backups.assistant.status, "unknown");
});
test("the explicit CLI sends one bounded observation and leaves assistant backup coverage unknown", async () => {
  const a = installations[0], url = new URL(a.config.databaseUrl);
  url.username = "supervision_reader";
  const result = await runSupervisionCommand("send-once", { ...a.env, DATABASE_URL: url.href,
    XENIA_SUPERVISION_ENABLED: "true", XENIA_SUPERVISION_ASSISTANT_ORIGIN: assistantOrigin,
    SUPPORT_INSTALLATION_ID: assistantInstallation, SUPPORT_APP_VERSION: assistantRevision, SUPPORT_SHARED_SECRET: assistantToken,
  }, revision);
  assert.equal(result.status, "signal_sent");
  const row = await summary(0);
  assert.equal(row.assistant.status, "ready"); assert.equal(row.usage?.spentUSD, 0.12);
  assert.equal(row.backups.assistant.status, "unknown");
});
test("stale, foreign or malformed source observations become unknown instead of valid telemetry", async () => {
  const source = assistantSource();
  const base = await source.read(AbortSignal.timeout(1000), new Date());
  for (const changed of [
    { ...base, installation: "another-fixture" },
    { ...base, observedAt: new Date(Date.now() - 61_000).toISOString() },
    { ...base, assistant: { state: "ready" as const, revision: "d".repeat(40) } },
    { ...base, privateConversation: "NEVER-COPY" },
  ]) {
    await publish(1, { assistant: { ...source, read: async () => changed } });
    assert.equal((await summary(1)).assistant.status, "unknown"); assert.equal((await summary(1)).usage, null);
  }
  await assert.rejects(publish(1, { assistant: source, assistantBackup: { ...backupSource(evidence(new Date())), installation: "another-fixture" } }), /invalid_configuration/);
});
test("failed and interrupted PMS attempts cannot stay green because an older backup succeeded", async () => {
  const a = installations[0], now = new Date();
  await a.pool.query(`INSERT INTO xenia_pms.offsite_backups(run_id,slot,destination_digest,runtime_id,key_id,status,object_key,started_at)
    VALUES($1,'fixture-later','hidden',$2,'hidden','failed','hidden',$3)`, [randomUUID(), a.runtime, now]);
  await publish(0);
  assert.equal((await summary(0)).backups.pms.status, "error");
});
test("missing evidence, retention failure and a replaced runtime do not report verified PMS coverage", async () => {
  const a = installations[0];
  await a.pool.query("UPDATE xenia_pms.offsite_backups SET status='verified',verified_at=started_at,archive_digest=NULL,archive_bytes=NULL");
  await publish(0);
  assert.equal((await summary(0)).backups.pms.status, "unknown");
  await a.pool.query("UPDATE xenia_pms.offsite_backups SET archive_digest=$1,archive_bytes=2048,failure_code='retention_failed'", ["c".repeat(64)]);
  await publish(0);
  assert.equal((await summary(0)).backups.pms.status, "error");
  const previous = a.runtime;
  await a.pool.query("UPDATE xenia_pms.offsite_backups SET runtime_id=$1", [randomUUID()]);
  await publish(0);
  assert.equal((await summary(0)).backups.pms.status, "unverified");
  await a.pool.query("UPDATE xenia_pms.offsite_backups SET runtime_id=$1", [previous]);
});
test("the configured database and credentials must belong to the same PMS before any probe", async () => {
  let probes = 0;
  await assert.rejects(publish(0, { assistant: { ...assistantSource(), read: async () => { probes++; throw Error(); } } },
    { config: installations[1].config }), /source_not_ready/);
  assert.equal(probes, 0);
});
test("a frozen local source is blocked before probes; failure messages contain no local secrets", async () => {
  const a = installations[0]; let probes = 0;
  await a.pool.query("UPDATE xenia_pms.recovery_state SET state='frozen'");
  try {
    await assert.rejects(publish(0, { assistant: { ...assistantSource(), read: async () => { probes++; throw Error(assistantToken); } } }),
      (error: unknown) => error instanceof SupervisionPublishError && error.code === "source_not_ready" && !error.message.includes(assistantToken));
    assert.equal(probes, 0);
  } finally { await a.pool.query("UPDATE xenia_pms.recovery_state SET state='ready'"); }
});
test("a freeze that completes before the shared fence is acquired cannot emit an old ready snapshot", async () => {
  const a = installations[0], lock = await a.pool.connect(); let probes = 0;
  try {
    await lock.query("BEGIN"); await lock.query(`SELECT pg_advisory_xact_lock(${RECOVERY_LOCK})`);
    const sending = publish(0, { assistant: { ...assistantSource(), read: async () => { probes++; throw Error(); } } });
    // Wait until the publisher's actual advisory lock is queued, not a timing guess.
    for (let i = 0; i < 100; i++) {
      if ((await lock.query("SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted LIMIT 1")).rowCount) break;
      await new Promise(resolve => setTimeout(resolve, 5));
      if (i === 99) throw Error("publisher did not queue for the fence");
    }
    await lock.query("UPDATE xenia_pms.recovery_state SET state='frozen'"); await lock.query("COMMIT");
    await assert.rejects(sending, /source_not_ready/); assert.equal(probes, 0);
  } finally {
    await lock.query("ROLLBACK"); lock.release();
    await a.pool.query("UPDATE xenia_pms.recovery_state SET state='ready'");
  }
});
test("a deadline cancels a source that ignores its signal and releases the local connection", async () => {
  await assert.rejects(publish(0, { assistant: { ...assistantSource(), read: async () => new Promise(() => {}) } },
    { signal: AbortSignal.timeout(50) }), /source_not_ready/);
  assert.equal((await installations[0].reader.query("SELECT 1 AS ok")).rows[0].ok, 1);
});
test("rotation rejects old credentials and central recovery rejects the sender without writing a new observation", async () => {
  await control.store.central.query("UPDATE xenia_control.recovery_state SET state='frozen'");
  try { await assert.rejects(publish(0), /signal_rejected/); }
  finally { await control.store.central.query("UPDATE xenia_control.recovery_state SET state='ready'"); }
  const b = installations[1];
  await control.pms.configure(owner, b.config.propertyId, b.config.origin, "custom");
  await assert.rejects(publish(1), error => error instanceof SupervisionPublishError && error.code === "signal_rejected");
  assert.equal((await summary(1)).signal, "missing");
});
