import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
// @ts-expect-error This fixture creates fresh Unix-socket-only databases, never a supplied service.
import { createDisposableXeniaPostgres } from "../../script/xenia-control-postgres.mjs";
import { readControlConfig } from "../xenia-control/config";
import { ControlStore } from "../xenia-control/store";
import { prepareOffsiteJournal } from "../xenia-backup/journal";
import { backupAssessment, centralNotice, centralNoticePreview, checkCentralBackup, monitorConfig,
  readBackupSnapshot, monitorCompletionExitCode, type BackupRow, type MonitorConfig, type Snapshot } from "./control-backup-monitor";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const env = {
  XENIA_CONTROL_BACKUP_MONITOR_ENABLED: "true", XENIA_CONTROL_DATABASE_URL: "postgresql://fixture:unused@central.railway.internal/railway",
  XENIA_CONTROL_ORIGIN: "https://app.xeniapms.com", XENIA_CONTROL_BACKUP_EXPECTED_ID: randomUUID(),
  XENIA_CONTROL_BACKUP_EXPECTED_REVISION: "a".repeat(40), XENIA_CONTROL_BACKUP_MONITOR_START: "2026-12-18T06",
  XENIA_BACKUP_ENDPOINT: "https://storage.example.test", XENIA_BACKUP_BUCKET: "fixture-control",
  XENIA_OPERATIONS_ALERTS_ENABLED: "true", XENIA_OPERATIONS_ALERT_FROM: "Xenia <robot@example.test>",
  XENIA_OPERATIONS_ALERT_TO: "operator@example.test", XENIA_OPERATIONS_ALERT_API_KEY: "re_" + "x".repeat(32),
  XENIA_CONTROL_BACKUP_RECIPIENT_HASHES: hash("operator@example.test"),
};
const config = monitorConfig(env)!, runtimeId = randomUUID();
const at = (value = "2026-12-18T06:30:00Z") => new Date(value);
const row = (changes: Partial<BackupRow> = {}): BackupRow => ({ slot: "2026-12-18T06:00:00.000Z", status: "verified",
  started_at: at("2026-12-18T06:00:01Z"), verified_at: at("2026-12-18T06:00:10Z"), failure_code: null, ...changes });
const snapshot = (rows = [row()]): Snapshot => ({ controlId: config.controlId, runtimeId, ready: true, readOnly: true, rows });
const health = () => new Response(JSON.stringify({ status: "ok", controlId: config.controlId, runtimeId, revision: config.revision }));

test("disabled config is inert; private identities, endpoint, single operator and canonical start are required", () => {
  assert.equal(monitorConfig({}), undefined);
  for (const change of [
    { XENIA_CONTROL_DATABASE_URL: "postgresql://x:y@public.example.test/railway" },
    { XENIA_CONTROL_DATABASE_URL: env.XENIA_CONTROL_DATABASE_URL + "?options=-cdefault_transaction_read_only=off" },
    { XENIA_CONTROL_DATABASE_URL: env.XENIA_CONTROL_DATABASE_URL + "?host=other.railway.internal&host=bad.test" },
    { XENIA_CONTROL_ORIGIN: "https://another.example.test" }, { XENIA_BACKUP_ENDPOINT: "https://private@storage.example.test" },
    { XENIA_CONTROL_BACKUP_EXPECTED_REVISION: "main" }, { XENIA_CONTROL_BACKUP_MONITOR_START: "2026-02-31T06" },
    { XENIA_CONTROL_BACKUP_RECIPIENT_HASHES: hash("someone-else@example.test") },
    { XENIA_OPERATIONS_ALERT_TO: "operator@example.test\r\nBcc: other@example.test" },
  ]) assert.throws(() => monitorConfig({ ...env, ...change }), /central_backup_monitor_configuration/);
  assert.equal(config.destination, hash(JSON.stringify([env.XENIA_BACKUP_ENDPOINT, env.XENIA_BACKUP_BUCKET, "auto", "xenia-backups"])));
  assert.equal(centralNoticePreview(config, at()).sends, 0);
  assert.equal(monitorConfig({ ...env, XENIA_CONTROL_ORIGIN: "https://app.xeniapms.com/" })?.origin, "https://app.xeniapms.com");
  assert.throws(() => monitorConfig({ ...env, XENIA_OPERATIONS_ALERT_API_KEY: "do-not-log-this-secret" }),
    (error: any) => error.check === "notification" && !String(error).includes("do-not-log-this-secret"));
  assert.throws(() => monitorConfig({ ...env, XENIA_CONTROL_BACKUP_RECIPIENT_HASHES: hash("a-different-operator@example.test") }),
    (error: any) => error.check === "recipient" && error.recipientHash === hash(env.XENIA_OPERATIONS_ALERT_TO) &&
      !JSON.stringify(error).includes(env.XENIA_OPERATIONS_ALERT_TO));
});

test("activation, grace, midnight and the next exact 12-hour window govern overdue notices", () => {
  assert.equal(backupAssessment(config, undefined, false, at("2026-12-18T05:59:59Z")).state, "awaiting_first_window");
  assert.equal(backupAssessment(config, undefined, false, at("2026-12-18T06:29:59Z")).needsNotice, false);
  assert.equal(backupAssessment(config, undefined, false, at()).needsNotice, true);
  assert.equal(backupAssessment(config, snapshot(), true, at()).state, "current");
  assert.equal(backupAssessment(config, snapshot(), true, at("2026-12-18T18:30:00Z")).state, "missing");
  const midnight = backupAssessment(config, snapshot(), true, at("2027-01-01T02:00:00Z"));
  assert.equal(midnight.slot, "2026-12-31T18"); assert.equal(midnight.needsNotice, true);
});

test("unreadable, wrong identity, failed recheck, retention warning and future timestamps are not green", () => {
  assert.equal(backupAssessment(config, { ...snapshot(), controlId: randomUUID() }, true, at()).state, "source_unavailable");
  assert.equal(backupAssessment(config, { ...snapshot(), ready: false }, true, at()).needsNotice, true);
  assert.equal(backupAssessment(config, snapshot(), false, at()).needsNotice, true);
  assert.equal(backupAssessment(config, snapshot([row({ status: "failed" }), row()]), true, at()).state, "failed");
  assert.equal(backupAssessment(config, snapshot([row({ failure_code: "retention_failed" })]), true, at()).state, "retention_warning");
  assert.equal(backupAssessment(config, snapshot([row({ started_at: at("2026-12-19T06:00:00Z") })]), true, at()).state, "invalid_metadata");
  assert.equal(backupAssessment(config, snapshot([row({ verified_at: at("2026-12-19T06:00:00Z") })]), true, at()).state, "missing");
  assert.equal(backupAssessment(config, snapshot([row({ verified_at: at("2026-12-18T05:59:00Z") })]), true, at()).state, "missing");
});

test("healthy, pre-activation and grace checks send zero emails; mismatched health cannot pass", async () => {
  let mails = 0;
  const fetchImpl: typeof fetch = async (url) => { if (String(url).includes("resend")) mails++; return health(); };
  const good = await checkCentralBackup(config, { now: at(), read: async () => snapshot(), fetchImpl });
  assert.equal(good.state, "current"); assert.equal(good.notice, "not_needed");
  assert.equal(monitorCompletionExitCode(good), 0);
  for (const time of ["2026-12-18T05:00:00Z", "2026-12-18T06:20:00Z"])
    await checkCentralBackup(config, { now: at(time), read: async () => { throw Error("sensitive-db-url"); }, fetchImpl });
  assert.equal(mails, 0);
  const wrong = await checkCentralBackup({ ...config, notice: undefined }, { now: at(), read: async () => snapshot(),
    fetchImpl: async () => new Response(JSON.stringify({ status: "ok", controlId: config.controlId, runtimeId: randomUUID(), revision: config.revision })) });
  assert.equal(wrong.state, "source_unavailable"); assert.equal(wrong.notice, "disabled");
});

test("real transport contract is bounded and deduplicates changing failures without disclosing secrets", async () => {
  const sent: RequestInit[] = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    if (String(url).includes("resend")) { sent.push(init!); return new Response("{}", { status: 200 }); }
    return health();
  };
  const first = await checkCentralBackup(config, { now: at(), read: async () => snapshot([]), fetchImpl });
  const second = await checkCentralBackup(config, { now: at("2026-12-18T07:00:00Z"), read: async () => snapshot([row({ status: "failed", failure_code: "sensitive-value" })]), fetchImpl });
  assert.equal(first.notice, "accepted"); assert.equal(second.notice, "accepted");
  assert.equal(first.needsNotice, true); assert.equal(second.state, "failed");
  assert.equal(monitorCompletionExitCode(first), 0); assert.equal(monitorCompletionExitCode(second), 0);
  assert.equal(sent.length, 2); assert.equal(sent[0].body, sent[1].body);
  assert.equal((sent[0].headers as any)["Idempotency-Key"], (sent[1].headers as any)["Idempotency-Key"]);
  assert.notEqual(centralNotice(config, "2026-12-18T06").key, centralNotice(config, "2026-12-18T18").key);
  assert.notEqual(centralNotice(config, "2026-12-18T06").key, centralNotice({ ...config, controlId: randomUUID() }, "2026-12-18T06").key);
  for (const forbidden of [env.XENIA_OPERATIONS_ALERT_API_KEY, env.XENIA_CONTROL_DATABASE_URL, "sensitive-value", "archive_digest"])
    assert.equal(String(sent[0].body).includes(forbidden), false);
  assert.deepEqual(JSON.parse(String(sent[0].body)).to, [env.XENIA_OPERATIONS_ALERT_TO]);
  assert.equal(sent[0].redirect, "error"); assert.ok(sent[0].signal);
});

test("provider refusal, network errors and oversized health responses stay sanitized and bounded", async () => {
  for (const failed of [async () => new Response("private-provider-error", { status: 403 }), async () => { throw Error("secret-key"); }]) {
    const result = await checkCentralBackup(config, { now: at(), read: async () => { throw Error("secret-db-url"); }, fetchImpl: failed });
    assert.equal(result.notice, "failed"); assert.equal(JSON.stringify(result).includes("secret"), false);
    assert.equal(monitorCompletionExitCode(result), 1);
  }
  const result = await checkCentralBackup({ ...config, notice: undefined }, { now: at(), read: async () => snapshot(),
    fetchImpl: async () => new Response("x".repeat(4097)) });
  assert.equal(result.state, "source_unavailable");
  assert.equal(result.notice, "disabled"); assert.equal(monitorCompletionExitCode(result), 1);
});

test("a revision mismatch remains unhealthy but its accepted stable notice does not crash each scheduled check", async () => {
  const sent: RequestInit[] = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    if (String(url) === "https://api.resend.com/emails") { sent.push(init!); return new Response("{}", { status: 200 }); }
    return new Response(JSON.stringify({ status: "ok", controlId: config.controlId, runtimeId, revision: "b".repeat(40) }));
  };
  for (const time of ["2026-12-18T06:40:00Z", "2026-12-18T06:50:00Z"]) {
    const result = await checkCentralBackup(config, { now: at(time), read: async () => snapshot(), fetchImpl });
    assert.equal(result.sourceMatches, false); assert.equal(result.state, "source_unavailable");
    assert.equal(result.needsNotice, true); assert.equal(result.notice, "accepted");
    assert.equal(monitorCompletionExitCode(result), 0);
  }
  assert.equal(sent.length, 2); assert.equal(sent[0].body, sent[1].body);
  assert.equal((sent[0].headers as Record<string, string>)["Idempotency-Key"], (sent[1].headers as Record<string, string>)["Idempotency-Key"]);
});

let fixture: ReturnType<typeof createDisposableXeniaPostgres>, store: ControlStore, local: MonitorConfig;
before(async () => {
  fixture = createDisposableXeniaPostgres(); store = new ControlStore(readControlConfig(fixture.env));
  await store.initializeCentral();
  const client = await store.central.connect();
  try { await prepareOffsiteJournal(client, "xenia_control"); } finally { client.release(); }
  const state = (await store.central.query("SELECT control_id,runtime_id FROM xenia_control.recovery_state WHERE singleton")).rows[0];
  local = { ...config, databaseUrl: fixture.env.XENIA_CONTROL_DATABASE_URL, controlId: state.control_id };
  const insert = async (runtime: string, destination: string) => store.central.query(`INSERT INTO xenia_control.offsite_backups
    (run_id,slot,destination_digest,runtime_id,key_id,status,object_key,started_at,verified_at)
    VALUES($1,$2,$3,$4,$5,'verified','fictional-never-fetched',$6,$7)`,
    [randomUUID(), row().slot, destination, runtime, "b".repeat(64), row().started_at, row().verified_at]);
  await insert(state.runtime_id, local.destination); await insert(randomUUID(), local.destination); await insert(state.runtime_id, "c".repeat(64));
});
after(async () => { await store?.close(); fixture?.close(); });

test("PostgreSQL metadata read enforces READ ONLY and excludes another runtime or destination without writing", async () => {
  const beforeRows = (await store.central.query("SELECT count(*) FROM xenia_control.offsite_backups")).rows[0].count;
  const actual = await readBackupSnapshot(local);
  assert.equal(actual.readOnly, true); assert.equal(actual.controlId, local.controlId); assert.equal(actual.rows.length, 1);
  assert.deepEqual(Object.keys(actual.rows[0]).sort(), ["failure_code", "slot", "started_at", "status", "verified_at"]);
  assert.equal(backupAssessment(local, actual, true, at()).state, "current");
  assert.equal((await store.central.query("SELECT count(*) FROM xenia_control.offsite_backups")).rows[0].count, beforeRows);
});
