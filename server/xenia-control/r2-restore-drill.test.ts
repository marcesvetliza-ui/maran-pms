import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { mkdir, readdir, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import type { AddressInfo } from "node:net";
import { Socket } from "node:net";
// @ts-expect-error This fixture owns an isolated Unix-socket-only cluster.
import { createDisposableXeniaPostgres } from "../../script/xenia-control-postgres.mjs";
import { readControlConfig } from "./config";
import { setupControl } from "./setup";
import { ControlStore } from "./store";
import { centralRecoveryState } from "./recovery-state";
import { runOffsiteBackup, type OffsiteConfig } from "../xenia-backup/offsite";
import { runRestoreDrill, DrillError, copyManifest, timestampInstant, validateReference, type Reference } from "../../script/xenia-control-r2-restore-drill";
import { functionalReview } from "../../script/xenia-control-functional-restore";
import { localDatabase, installNetworkFence } from "../../script/xenia-control-functional-worker";

const revision = "04c58427d484a8d48de59148f49c1fe9e57dd6e1", key = randomBytes(32);
const objects = new Map<string, { data: Buffer; date: Date }>();
const requests: { method: string; signed: boolean }[] = [];
let fixture: ReturnType<typeof createDisposableXeniaPostgres>, store: ControlStore, s3: Server, health: Server, storage: OffsiteConfig, reference: Reference;
const listen = async (s: Server) => { s.listen(0, "127.0.0.1"); await new Promise<void>(r => s.once("listening", r)); return "http://127.0.0.1:" + (s.address() as AddressInfo).port; };
const close = async (s?: Server) => { if (s) { await new Promise<void>(r => { s.close(() => r()); s.closeAllConnections(); }); } };
const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
before(async () => {
  fixture = createDisposableXeniaPostgres(); const config = readControlConfig(fixture.env);
  await setupControl(config); store = new ControlStore(config);
  health = createServer((_req, res) => { void (async () => { const r = await centralRecoveryState(store.central); res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ status: "ok", revision, controlId: r.control_id, runtimeId: r.runtime_id })); })().catch(() => { res.writeHead(500); res.end(); }); });
  config.origin = await listen(health);
  s3 = createServer((req, res) => { void (async () => {
    const u = new URL(req.url!, "http://localhost"), path = u.pathname.split("/").slice(2).map(decodeURIComponent).join("/");
    const signed = /^AWS4-HMAC-SHA256 /.test(req.headers.authorization || ""); requests.push({ method: req.method!, signed });
    if (!signed) { res.writeHead(403); return res.end(); }
    if (req.method === "GET" && u.searchParams.get("list-type") === "2") { res.setHeader("Content-Type", "application/xml"); return res.end('<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><IsTruncated>false</IsTruncated>' + [...objects].map(([k, v]) => `<Contents><Key>${xml(k)}</Key><LastModified>${v.date.toISOString()}</LastModified><Size>${v.data.length}</Size></Contents>`).join("") + "</ListBucketResult>"); }
    if (req.method === "PUT") { if (objects.has(path) && req.headers["if-none-match"] === "*") { res.writeHead(412); return res.end(); } const chunks: Buffer[] = []; for await (const c of req) chunks.push(Buffer.from(c)); objects.set(path, { data: Buffer.concat(chunks), date: new Date() }); res.writeHead(200); return res.end(); }
    if (req.method === "GET") { const v = objects.get(path); if (!v) { res.writeHead(404); return res.end('<Error><Code>NoSuchKey</Code></Error>'); } res.setHeader("Content-Length", v.data.length); return res.end(v.data); }
    res.writeHead(405); res.end();
  })().catch(() => { res.writeHead(500); res.end(); }); });
  storage = { endpoint: await listen(s3), bucket: "xenia-control-fixture", region: "auto", accessKeyId: "fictional-access", secretAccessKey: "fictional-secret", prefix: "xenia-backups", retentionDays: 14, maxRemoteBytes: 1073741824 };
  const files = join(fixture.base, "source-files"); await mkdir(files, { mode: 0o700 }); await writeFile(join(files, "ensayo.txt"), "Documento ficticio de recuperación", { mode: 0o600 });
  const result = await runOffsiteBackup({ profile: { kind: "control", config }, storage, key, filesRoot: files, revision, pgBin: process.env.XENIA_PG_BIN });
  assert.equal(result.status, "verified"); const objectKey = [...objects.keys()].find(k => k.endsWith(".enc"))!;
  const { receipt } = JSON.parse(objects.get(objectKey + ".receipt.json")!.data.toString("utf8"));
  reference = { installationId: receipt.installationId, runtimeId: receipt.runtimeId, objectKey, digest: receipt.archiveDigest, bytes: receipt.archiveBytes, revision, origin: config.origin };
}, { timeout: 120000 });
after(async () => { await close(s3); await close(health); if (store) await store.close(); fixture?.close(); key.fill(0); });
const drill = (r = reference, k = key, progress?: (s: string) => void) => runRestoreDrill({ storage, key: k, reference: r, pgBin: process.env.XENIA_PG_BIN!, tempParent: fixture.base, progress });
const clean = async () => assert.deepEqual((await readdir(fixture.base)).filter(n => n.startsWith("xenia-r2-restore-")), []);

test("restores the authenticated remote archive, compares COPY data, fences recovered access and removes its cluster", { timeout: 120000 }, async () => {
  const before = await centralRecoveryState(store.central), count = (await store.central.query("SELECT count(*)::int AS n FROM xenia_control.principals WHERE active")).rows[0].n;
  const start = requests.length; const result = await drill();
  assert.equal(result.status, "central_r2_restore_verified"); assert.equal(result.tables, 19); assert.equal(result.retainedTables, 15); assert.equal(result.transientTablesEmpty, 4);
  for (const field of ["dumpDataRoundtripMatches", "retainedDataHashesMatch", "constraintsValid", "oldAccountsDisabled", "pmsConnectionsDisabled", "writeFenceVerified", "temporaryPostgresRemoved", "temporaryFilesRemoved"]) assert.equal(result[field], true, field);
  assert.equal(result.sourceDatabaseConnected, false); assert.equal(result.storageWrites, 0); assert.equal(result.applicationVerified, false);
  assert.ok(requests.slice(start).length > 0); assert.ok(requests.slice(start).every(r => r.method === "GET" && r.signed));
  const afterState = await centralRecoveryState(store.central); assert.equal(afterState.state, "ready"); assert.equal(afterState.runtime_id, before.runtime_id);
  assert.equal((await store.central.query("SELECT count(*)::int AS n FROM xenia_control.principals WHERE active")).rows[0].n, count); await clean();
});
test("rejects a modified remote archive before initializing PostgreSQL", async () => {
  const v = objects.get(reference.objectKey)!, saved = v.data; v.data = Buffer.from(saved); v.data[40] ^= 1; const stages: string[] = [];
  try { await assert.rejects(drill(reference, key, s => stages.push(s)), /remote_digest_mismatch/); assert.deepEqual(stages, []); await clean(); } finally { v.data = saved; }
});
test("rejects a forged signed receipt and removes temporary ciphertext", async () => {
  const v = objects.get(reference.objectKey + ".receipt.json")!, saved = v.data, forged = JSON.parse(saved.toString("utf8")); forged.signature = "0".repeat(64); v.data = Buffer.from(JSON.stringify(forged)); const stages: string[] = [];
  try { await assert.rejects(drill(reference, key, s => stages.push(s))); assert.deepEqual(stages, []); await clean(); } finally { v.data = saved; }
});
test("rejects an incorrect private key and source runtime without restoring", async () => {
  const stages: string[] = []; await assert.rejects(drill(reference, randomBytes(32), s => stages.push(s)));
  await assert.rejects(drill({ ...reference, runtimeId: randomUUID() }, key, s => stages.push(s)), /archive_identity_mismatch/); assert.deepEqual(stages, []); await clean();
});
test("rejects cross-installation paths, oversized archives and incomplete COPY data", () => {
  assert.throws(() => validateReference({ ...reference, installationId: randomUUID() }, storage.prefix), /invalid_object_reference/);
  assert.throws(() => validateReference({ ...reference, bytes: 16 * 1024 * 1024 + 1 }, storage.prefix), /invalid_archive_size/);
  assert.throws(() => copyManifest("COPY xenia_control.audit (id) FROM stdin;\nrow"), /incomplete_copy_payload/);
  assert.throws(() => copyManifest("COPY xenia_control.audit (id) FROM stdin;\n\\.\nCOPY xenia_control.audit (id) FROM stdin;\n\\."), /unexpected_copy_table/);
});
test("compares timestamps across zones while preserving all six fractional digits", () => {
  assert.equal(timestampInstant("2026-12-17 21:00:00.123456-03"), timestampInstant("2026-12-18 00:00:00.123456+00"));
  assert.notEqual(timestampInstant("2026-12-18 00:00:00.123456+00"), timestampInstant("2026-12-18 00:00:00.123457+00"));
  assert.equal(timestampInstant("1969-12-31 23:59:59.999999+00"), "-1");
});
test("functional worker accepts only the owned local database and blocks outside sockets before connecting", () => {
  assert.throws(() => localDatabase("postgresql://owner:private@original.railway.internal/railway", "/tmp/socket", "review_archive"), /worker_database_not_local/);
  assert.throws(() => localDatabase("postgresql://xenia_r2_drill@localhost/review_archive?host=%2Ftmp%2Fother&port=56493", "/tmp/socket", "review_archive"), /worker_database_not_local/);
  const fence = installNetworkFence("/tmp/fictional-only", 41000);
  try {
    for (const args of [[443, "outside.invalid"], [{ host: "127.0.0.1", port: 5432 }], ["/tmp/other/.s.PGSQL.56493"]]) {
      const s = new Socket(); assert.throws(() => s.connect(...args), /worker_network_denied/); s.destroy();
    }
    assert.equal(fence.count(), 3);
  } finally { fence.close(); }
});
test("the real recovered application runs only on the isolated clone and keeps imported identities disabled", { timeout: 240000 }, async () => {
  // The checkout can be read-only for postgres; keep generated code in the fixture it owns.
  const buildDir = join(fixture.base, "functional-build");
  await mkdir(buildDir, { mode: 0o700 });
  await symlink(resolve("node_modules"), join(buildDir, "node_modules"), "dir");
  execFileSync(process.execPath, ["script/build-xenia-control-functional-drill.mjs", buildDir], { stdio: ["ignore", "pipe", "pipe"] });
  const sourceState = await centralRecoveryState(store.central), start = requests.length;
  const result = await runRestoreDrill({ storage, key, reference, pgBin: process.env.XENIA_PG_BIN!, tempParent: fixture.base,
    applicationReview: context => functionalReview(context, join(buildDir, "xenia-functional-worker.mjs")) });
  assert.equal(result.status, "central_r2_functional_restore_verified");
  for (const field of ["applicationVerified", "browserVerified", "secureSessionCookieVerified", "recoveryNoticeVerified", "restoredCatalogReadable",
    "organizationCreatedViaUi", "propertyCreatedViaUi", "viewerCreatedViaUi", "customerAdministratorCreatedViaUi", "viewerWriteDenied",
    "customerBoundaryDenied", "csrfEnforced", "logoutInvalidated", "importedAccountsStillDisabled", "importedPmsStillDisabled", "importedPropertiesStillPaused",
    "existingRowsUnchanged", "reviewAcknowledgedWithoutRevivingAccess", "nodeNetworkFenceVerified", "browserNetworkFenceVerified", "temporaryPostgresRemoved", "temporaryFilesRemoved"])
    assert.equal(result[field], true, field);
  assert.equal(result.activationAuthority, "simulated_local_archive_authority"); assert.equal(result.productionHandoffVerified, false);
  assert.equal(result.realSourceFrozen, false); assert.equal(result.applicationWorkerReceivedStorageCredentials, false);
  assert.equal(result.recoveryPreparationState, "restored"); assert.equal(result.recoveryPreparationFenceVerified, true);
  assert.equal(result.recoveryState, "ready"); assert.equal(result.reviewRequired, false);
  assert.equal(result.sourceDatabaseConnected, false); assert.equal(result.storageWrites, 0); assert.equal(result.externalEffectsAllowed, 0); assert.equal(result.screenshotsWritten, 0);
  assert.ok(requests.slice(start).every(r => r.method === "GET" && r.signed));
  const afterState = await centralRecoveryState(store.central); assert.equal(afterState.state, "ready"); assert.equal(afterState.runtime_id, sourceState.runtime_id);
  await clean();
});
test("a failed application review remains failed and removes the restored cluster and files", { timeout: 120000 }, async () => {
  const state = await centralRecoveryState(store.central);
  await assert.rejects(runRestoreDrill({ storage, key, reference, pgBin: process.env.XENIA_PG_BIN!, tempParent: fixture.base,
    applicationReview: async () => { throw new DrillError("worker_fixture_failure"); } }), /worker_fixture_failure/);
  await clean(); assert.equal((await centralRecoveryState(store.central)).runtime_id, state.runtime_id);
});
