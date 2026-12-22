// Opt-in only. Never accept connection settings or a path to a source database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { statSync, statfsSync, mkdtempSync, createReadStream, appendFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
// @ts-expect-error Private socket fixture
import { createDisposableXeniaPostgres } from "../../script/xenia-control-postgres.mjs";
// @ts-expect-error Offline schema
import { exportXeniaPmsSchema } from "../../script/xenia-pms-schema.mjs";
// @ts-expect-error Existing offsite policies
import { AUTOMATIC_LIMITS, checkAutomaticSource } from "../maran-offsite/schedule-policy.mjs";
// @ts-expect-error Existing local envelope
import { encryptFile, verifyFile } from "../maran-offsite/crypto.mjs";
// @ts-expect-error Envelope metadata only
import { TARGET } from "../maran-offsite/policy.mjs";
import { setupXeniaPms } from "../xenia-pms/setup";
import { backupOnline, readRecoveryArchive, restoreRecovery, RECOVERY_LIMITS } from "../xenia-pms/recovery";
import { prepareExecutive, validateSchema, executiveIdentity, type Context } from "./base";
import { prepareCapture, verifyCapture, requireFixture, captureTables } from "./capture-schema";
import { tick, type Lab } from "./capture";
import { addCalendarDays } from "@shared/nightAuditDate";

const rooms = Number(process.env.EXECUTIVE_VOLUME);
const categories = rooms === 24 ? 4 : rooms === 72 ? 8 : 12;
const xenia = rooms !== 24;
const start = "2027-03-01", day = (i: number) => addCalendarDays(start, i);
const now = () => performance.now();
const emit = (event: string, details: object) => console.log("LAB", JSON.stringify({ rooms, event, ...details }));
const own = ["executive_control", "executive_permissions", "executive_identity", ...captureTables];
const operational = ["rooms", "room_types", "reservations", "cash_movements", "maintenance_blocks", "rate_plans", "group_reservation_links", "group_room_blocks", "group_charges"];
const MiB = 1024 ** 2;
function guard(bytes = 0) {
  const fs = statfsSync("/tmp");
  assert.ok(fs.bavail * fs.bsize > 6144 * MiB && process.resourceUsage().maxRSS < 3072 * 1024 && bytes < 1024 * MiB, "laboratory ceiling");
}
function stats(a: number[]) {
  const sorted = a.slice().sort((a, b) => a - b);
  const p = (q: number) => Number(sorted[Math.ceil(q * a.length) - 1].toFixed(3));
  return { n: a.length, p50: p(.5), p95: p(.95), p99: p(.99), max: p(1) };
}

// Synthetic preparer. No future booking is exposed before its arrival in the system.
async function populate(db: pg.Pool) {
  await db.query(`UPDATE rooms SET is_active=false;
 INSERT INTO room_types(id,code,name) SELECT 't'||i,'QA'||i,'Clase '||i FROM generate_series(1,${categories})i;
 INSERT INTO rooms(id,room_number,room_type_id) SELECT 'lab'||i,'L'||i,'t'||(1+(i-1)%${categories}) FROM generate_series(1,${rooms})i;
 INSERT INTO rate_plans(id,name,room_type_id,base_rate,currency) VALUES('usd','QA','t1',125,'USD');
 INSERT INTO maintenance_blocks(room_id,block_from,block_to,blocked_by)
 SELECT 'lab'||(1+i%${rooms}),date '2027-03-01'+i*7,date '2027-03-04'+i*7,'qa' FROM generate_series(0,108)i;
 INSERT INTO cash_movements(area,source_type,payment_method,amount) SELECT 'lab','qa','cash',i*7.31 FROM generate_series(1,${rooms * 20})i`);
  let seed = 78123;
  const rand = (n: number) => { seed = seed * 16807 % 2147483647; return seed % n };
  const events: Array<object[]> = Array.from({ length: 365 }, () => []);
  for (let r = 1; r <= rooms; r++) {
    for (let i = rand(5) - 4; i < 764;) {
      const n = 2 + rand(9), type = 1 + (r - 1) % categories, mode = rand(20);
      const arrival = Math.max(0, i - 1 - rand(rand(10) ? 150 : 399));
      const season = 1 + 0.23 * Math.cos(i / 58);
      const usd = type === 1 && rand(3) === 0;
      const prices = Array.from({ length: n }, (_, k) => ({ date: day(i + k), rateCents: Math.round((8000 + type * 920 + rand(3200)) * season) * (usd ? 1 : 800), discountCents: rand(4) ? 0 : rand(650) }));
      if (arrival < 365) events[arrival].push({
        id: `s${r}_${i}`, room: 'lab' + r, cat: 't' + type, ci: day(i), co: day(i + n), n,
        state: ["pending", "reserved", "tentative"][rand(9)] ?? "confirmed", mode, usd, prices: mode < 6 ? null : prices,
        total: mode === 0 || mode === 2 ? null : mode === 1 ? 0 : prices.reduce((a, p) => a + p.rateCents - p.discountCents, 0) / 100
      });
      i += n + rand(season > 1 ? 3 : 6);
    }
  }
  return async (i: number) => {
    await db.query(`INSERT INTO reservations(created_at,id,reservation_code,guest_id,room_type_id,room_id,check_in_date,check_out_date,
    nights,status,total_room_amount,pricing_scheme,nightly_pricing,special_rate_reason,rate_plan_id)
    SELECT $1::date,id,id,'qa',cat,room,ci,co,n,state,total,CASE WHEN mode<6 THEN 'legacy' ELSE 'nightly_v1' END,prices,
       CASE WHEN mode=1 THEN 'gift' END,CASE WHEN usd THEN 'usd' END
    FROM jsonb_to_recordset($2) AS e(id text,room text,cat text,ci date,co date,n int,state text,mode int,usd boolean,prices jsonb,total numeric)`, [day(i), JSON.stringify(events[i])]);
    await db.query(`INSERT INTO group_reservation_links(group_id,reservation_id)
    SELECT 'g'||id,id FROM reservations WHERE created_at=$1::date AND total_room_amount IS NULL AND length(id)%2=0`, [day(i)]);
    await db.query(`INSERT INTO group_room_blocks(group_id,room_type_id,quantity,agreed_rate,block_check_in_date,block_check_out_date)
   SELECT 'g'||reservations.id,room_type_id,1,55000+17*$2,check_in_date,check_out_date FROM reservations JOIN group_reservation_links l ON l.reservation_id=reservations.id WHERE reservations.created_at=$1::date`, [day(i), i]);
    await db.query(`UPDATE reservations SET status=CASE WHEN check_in_date=$1::date+8 THEN 'cancelled' ELSE 'confirmed' END
    WHERE (check_in_date=$1::date+8 AND room_id='lab'||$2::text) OR (check_in_date=$1::date+4 AND status='pending')`, [day(i), 1 + i % rooms]);
  };
}

async function digest(db: pg.Pool) {
  const result: Record<string, string> = {};
  for (const table of [...own, ...operational]) {
    const rows = await db.query(`SELECT md5(to_jsonb(r)::text) h FROM ${table} r ORDER BY h`);
    result[table] = createHash("sha256").update(JSON.stringify(rows.rows)).digest("hex");
  }
  return result;
}
async function size(db: pg.Pool) {
  const { rows: [s] } = await db.query(`SELECT pg_database_size(current_database())::int bytes,temp_bytes,deadlocks,
   pg_current_wal_insert_lsn() lsn,(SELECT count(*) FROM reservations) stays FROM pg_stat_database WHERE datname=current_database()`);
  guard(s.bytes);
  return s;
}

type Config = Parameters<typeof backupOnline>[0]["config"];
const revision = "392b8d12288e34096e7c888acd66f53d663d2766";
async function recover(db: pg.Pool, config: Config, context: Context, root: string, n: number, bytes: number) {
  const key = randomBytes(32), pgBin = process.env.XENIA_PG_BIN!;
  const folder = mkdtempSync(join(root, "round-"));
  const archive = join(folder, "copy.enc"), dump = join(folder, "plain"), checked = join(folder, "verified");
  const opts = { config, revision, key, pgBin, archive, filesRoot: mkdtempSync(join(folder, "files-")) };
  const begin = now();
  let raw: number;
  if (xenia) {
    await backupOnline(opts);
    raw = Buffer.byteLength((await readRecoveryArchive(opts)).bundle.database.data, "base64");
    assert.ok(raw <= RECOVERY_LIMITS.database && statSync(archive).size <= RECOVERY_LIMITS.archive);
  } else {
    checkAutomaticSource(bytes, 0);
    execFileSync(join(pgBin, "pg_dump"), ["--format=custom", "--compress=gzip:6", "--no-password", "--lock-wait-timeout=5s", "-f", dump, config.databaseUrl], { timeout: 120000 });
    raw = statSync(dump).size;
    const meta = { system: "maran", project: TARGET.project, bucket: TARGET.bucket, component: "database", run: randomUUID(), keyVersion: "lab" };
    const limit = AUTOMATIC_LIMITS.database;
    const proof = await encryptFile(createReadStream(dump), archive, key, meta, limit);
    await verifyFile(archive, key, { ...meta, ...proof }, limit, undefined, (chunk: Buffer) => appendFileSync(checked, chunk, { mode: 0o600 }));
    assert.equal(raw, statSync(checked).size);
  }
  const backupMs = now() - begin;
  const url = new URL(config.databaseUrl);
  url.pathname = "/lab_restore_" + n;
  await db.query("CREATE DATABASE lab_restore_" + n);
  const dest = new pg.Pool({ connectionString: url.href });
  const target = { ...config, databaseUrl: url.href, sessionSecret: randomBytes(40).toString("hex") };
  try {
    assert.equal((await dest.query("SELECT FROM pg_tables WHERE schemaname='public'")).rowCount, 0);
    const stamp = now();
    if (xenia) {
      assert.equal((await restoreRecovery({ ...opts, config: target, filesRoot: mkdtempSync(join(folder, "empty-")) })).state, "restored");
    } else execFileSync(join(pgBin, "pg_restore"), ["--exit-on-error", "--no-password", "-d", url.href, checked], { timeout: 120000 });
    const restoreMs = now() - stamp;
    assert.deepEqual(await digest(dest), await digest(db));
    const c = await dest.connect();
    try {
      await c.query("BEGIN");
      await validateSchema(c, xenia);
      await verifyCapture(c, xenia);
      await c.query("COMMIT");
      assert.equal((await c.query("SELECT FROM executive_capture_access a JOIN pg_database d ON d.oid=a.origin WHERE d.datname=current_database()")).rowCount, 0);
      if (xenia) for (const table of [...own, "reservations"])
        await assert.rejects(c.query(`DELETE FROM ${table} WHERE false`), { code: "55000" });
      await c.query("BEGIN");
      await assert.rejects(executiveIdentity(c, { ...context, hotel: xenia ? { kind: "xenia", config: target } : context.hotel }), /recuperación|Continuidad|restaurad/i);
      await c.query("ROLLBACK");
      const acl = (await c.query(`SELECT has_table_privilege('executive_lab_worker','executive_photos','SELECT') AS can_read,
    has_function_privilege('executive_lab_worker',oid,'EXECUTE') AS can_call,
    has_function_privilege('public',oid,'EXECUTE') AS public_call FROM pg_proc WHERE proname='executive_record'`)).rows[0];
      emit("restore", {
        n, raw, encrypted: statSync(archive).size, backupMs, restoreMs, checkMs: now() - stamp - restoreMs, acl,
        target: await size(dest), rssPeakKiB: process.resourceUsage().maxRSS
      });
    } finally { c.release() }
  } finally { await dest.end() }
}
async function probes(db: pg.Pool, phase: string, cut: string, task?: () => Promise<void>) {
  const c = await db.connect();
  const samples: Record<string, number[]> = {};
  let done = !task;
  const work = task?.().finally(() => done = true);
  const cpu = process.cpuUsage(), stamp = now(), rss = process.memoryUsage.rss();
  let blocked = 0, connections = 0, cycles = 0;
  async function probe(name: string, sql: string, args: string[] = []) {
    const time = now(); await c.query(sql, args);
    (samples[name] ??= []).push(now() - time);
  }
  try {
    do {
      await probe("planning", "SELECT id,room_id,status FROM reservations WHERE check_in_date<$1::date+14 AND check_out_date>$1::date", [cut]);
      await probe("availability", "SELECT count(*) FROM rooms r WHERE is_active AND NOT EXISTS(SELECT FROM reservations b WHERE b.room_id=r.id AND b.check_in_date<=$1::date AND b.check_out_date>$1::date AND status='confirmed')", [cut]);
      await probe("lookup", "SELECT status FROM reservations WHERE id=(SELECT min(id) FROM reservations)");
      await c.query("BEGIN");
      await probe("create", "INSERT INTO reservations(id,created_at,reservation_code,guest_id,room_type_id,room_id,check_in_date,check_out_date,nights,status) VALUES('probe',now(),'probe','qa','t1','lab1','2032-01-01','2032-01-02',1,'pending')");
      await probe("modify", "UPDATE reservations SET status='confirmed' WHERE id='probe'");
      await probe("cashRead", "SELECT sum(amount) FROM cash_movements WHERE area='lab'");
      await probe("cashWrite", "INSERT INTO cash_movements(area,source_type,payment_method,amount) VALUES('lab','qa','cash',123)");
      await c.query("ROLLBACK");
      const row = (await c.query("SELECT count(*)::int connections,count(*) FILTER(WHERE wait_event_type='Lock')::int blocked FROM pg_stat_activity WHERE datname=current_database()")).rows[0];
      blocked += row.blocked; connections = Math.max(connections, row.connections);
      cycles++;
    } while (task ? !done : cycles < 80);
    await work;
    emit("probe", {
      phase, cut, cycles, blocked, connections, rss, cpu: process.cpuUsage(cpu), ms: now() - stamp,
      latency: Object.fromEntries(Object.entries(samples).map(([key, a]) => [key, stats(a)]))
    });
  } finally { c.release() }
}

async function history(db: pg.Pool, n: number) {
  const c = await db.connect();
  try {
    await c.query("BEGIN READ ONLY");
    await c.query("SET LOCAL statement_timeout='20s'");
    const results: Record<string, number[]> = {};
    const common = " FROM executive_photos p WHERE dataset=(SELECT dataset FROM executive_identity) ";
    const stay = day(n - 1);
    const point = `payload->'days'->($1::date-cut)`;
    const jobs: [string, string, string[]][] = [
      ["photo", "SELECT payload::text" + common + " AND cut=$1", [stay]],
      ["pair", `SELECT cut,${point}->'hotel'${common} AND cut IN ($1::date,$1::date-1)`, [stay]],
      ["series", `SELECT cut,${point}->'hotel'${common} ORDER BY cut`, [stay]],
      ["category", `SELECT cut,(SELECT b FROM jsonb_array_elements(${point}->'categories') b WHERE b->>'category'='t1')${common} ORDER BY cut`, [stay]],
    ];
    for (const k of [30, 90, 365]) if (k <= n) jobs.push(["period" + k, `SELECT cut,sum((cell->>'nights')::int)
   FROM executive_photos p CROSS JOIN LATERAL jsonb_array_elements(payload->'days') d
   CROSS JOIN LATERAL jsonb_array_elements(d->'hotel') cell WHERE dataset=(SELECT dataset FROM executive_identity)
   AND cut IN ($1::date,$1::date-1) AND d->>'date'>=$1::date::text AND d->>'date'<$2 GROUP BY cut`, [stay, day(n - 1 + k)]]);
    for (let i = 0; i < 3; i++)for (const [name, q, args] of jobs) {
      const t = now(); const result = await c.query(q, args);
      (results[name] ??= []).push(now() - t);
      assert.equal(result.rowCount, name === "photo" ? 1 : name === "series" || name === "category" ? n : Math.min(n, 2));
    }
    await c.query("COMMIT");
    emit("history", { n, results });
  } finally { c.release() }
}
test("2B • synthetic volume", { skip: !process.env.EXECUTIVE_VOLUME, timeout: 1800000 }, async t => {
  assert.ok([24, 72, 150].includes(rooms) && process.env.NODE_ENV === "test" && !process.env.DATABASE_URL);
  guard();
  const fixture = createDisposableXeniaPostgres();
  const url = JSON.parse(fixture.env.XENIA_PROPERTY_DATABASES).aurora;
  requireFixture(url);
  const db = new pg.Pool({ connectionString: url, statement_timeout: 30000 });
  const worker = new URL(url); worker.username = "executive_lab_worker";
  process.env.DATABASE_URL = worker.href;
  const { pool } = await import("../db");
  let queries = 0;
  pool.on("connect", c => {
    c.query = new Proxy(c.query.bind(c), { apply(fn, receiver, args) { queries++; return Reflect.apply(fn, receiver, args) } });
  });
  try {
    const config: Config = {
      template: "custom", propertyName: "Laboratorio", operationsEnabled: true, production: false,
      databaseUrl: url, sessionSecret: randomBytes(40).toString("hex"), origin: "http://127.0.0.1:5191", controlOrigin: "http://127.0.0.1:4186",
      propertyId: randomUUID(), clientId: randomUUID(), clientSecret: randomBytes(40).toString("hex")
    };
    const schema = exportXeniaPmsSchema();
    if (xenia) await setupXeniaPms(config, schema); else await db.query(schema);
    const { rows: [origin] } = await db.query(`SELECT oid::text,current_setting('server_version') version,${xenia ? "(SELECT runtime_id FROM xenia_pms.recovery_state)" : "null"} runtime FROM pg_database WHERE datname=current_database()`);
    const context: Context = {
      hotel: xenia ? { kind: "xenia", config } : { kind: "maran", property: "lab", installation: "fixture" }, dataset: randomUUID(),
      environment: "synthetic", authorizeInstance: async x => x.oid === origin.oid && x.runtime === origin.runtime
    };
    const lab: Lab = {
      context, enabled: true, schedule: { start, time: "04:30", windowMinutes: 90, zone: "America/Argentina/Buenos_Aires" },
      currency: "ARS", horizon: 400, maxAttempts: 3, totalMs: 15000, queryMs: 4000, lockMs: 500
    };
    const advance = await populate(db);
    await advance(0);
    emit("absent", { version: origin.version, node: process.version, categories, xenia, ...await size(db) });
    for (let i = 0; i < 3; i++)await probes(db, "absent", start);
    await db.query("CREATE ROLE executive_lab_worker LOGIN");
    await prepareExecutive(db, context);
    await prepareCapture(db, context);
    await db.query(`GRANT SELECT ON rooms,room_types,reservations,maintenance_blocks,group_charges,group_reservation_links,
      group_room_blocks,rate_plans TO executive_lab_worker;
  INSERT INTO executive_permissions VALUES('executive_lab_worker',false);
  INSERT INTO executive_capture_access SELECT 'executive_lab_worker',true,oid FROM pg_database WHERE datname=current_database();
  INSERT INTO executive_attempts(id,dataset,cut,principal,status,reason,finished)
  SELECT gen_random_uuid(),dataset,'2027-02-28','executive_lab_worker',s,'lab',now() FROM executive_identity CROSS JOIN unnest(array['failed','interrupted']) s`);
    if (xenia) await db.query("GRANT USAGE ON SCHEMA xenia_pms TO executive_lab_worker; GRANT SELECT ON xenia_pms.installation,xenia_pms.recovery_state,xenia_pms.recovery_schema TO executive_lab_worker");
    assert.equal((await db.query(`SELECT FROM pg_tables WHERE schemaname='public' AND has_table_privilege('executive_lab_worker',format('%I.%I',schemaname,tablename),'INSERT,UPDATE,DELETE,TRUNCATE')`)).rowCount, 0);
    for (let i = 0; i < 3; i++) { assert.equal(await tick({ ...lab, enabled: false }), "off"); await probes(db, "off", start) }
    assert.equal(queries, 0);
    await db.query("UPDATE executive_control SET enabled=true");
    t.mock.timers.enable({ apis: ["Date"], now: Date.parse(start + "T07:35Z") });
    let prior = await size(db);
    const times: number[] = [], cpu: number[] = [], counts: number[] = [], rss: number[] = [];
    const checkpoints = [1, 30, 90, 180, 365];
    for (let n = 1; n <= 365; n++) {
      guard();
      const cut = day(n - 1);
      t.mock.timers.setTime(Date.parse(cut + "T07:35Z"));
      if (n > 1) await advance(n - 1);
      const run = async () => {
        const q = queries, tm = now(), base = process.cpuUsage();
        assert.equal(await tick(lab), "complete");
        times.push(now() - tm); counts.push(queries - q); rss.push(process.memoryUsage.rss());
        const usage = process.cpuUsage(base); cpu.push((usage.system + usage.user) / 1000);
      };
      if (checkpoints.some(k => k >= n && k - n < 3)) {
        await probes(db, "baseline", cut);
        await probes(db, "capture", cut, run);
      } else await run();
      if (!checkpoints.includes(n)) continue;
      const s = await size(db);
      const tables = (await db.query(`SELECT relname,pg_relation_size(oid) heap,pg_indexes_size(oid) indexes,
   coalesce(pg_total_relation_size(nullif(reltoastrelid,0)),0) toast,pg_total_relation_size(oid) total
   FROM pg_class WHERE relnamespace='public'::regnamespace AND relname=ANY($1) ORDER BY relname`, [own])).rows;
      const data = (await db.query(`SELECT count(*)::int photos,count(distinct a.cut)::int cuts,sum(pg_column_size(payload)) stored,
   sum(octet_length(payload::text)) raw,pg_wal_lsn_diff(pg_current_wal_insert_lsn(),$1) wal
   FROM executive_photos JOIN executive_attempts a ON attempt=a.id AND a.status='complete'`, [prior.lsn])).rows[0];
      assert.equal(data.photos, n); assert.equal(data.cuts, n);
      emit("checkpoint", { n, s, tables, data, ms: stats(times), nodeCpuMs: stats(cpu), rss: stats(rss), queries: stats(counts) });
      await probes(db, "history", cut, () => history(db, n));
      await recover(db, config, context, fixture.base, n, s.bytes);
      prior = await size(db);
      if (process.env.EXECUTIVE_SMOKE === "1") {
        await repeat(db, lab, i => t.mock.timers.setTime(Date.parse(day(i) + "T07:35Z")));
        break;
      }
    }
  } finally { await pool.end(); await db.end(); fixture.close() }
});

// Optional repeat on an otherwise idle host. The same source rows are kept
// throughout. Each capture still has its own synthetic cut and real transaction.
async function repeat(db: pg.Pool, lab: Lab, setDate: (i: number) => void) {
  const before = await digest(db);
  const acl = (await db.query(`SELECT has_table_privilege('executive_lab_worker','executive_photos','SELECT') AS can_read,
    has_function_privilege('executive_lab_worker',oid,'EXECUTE') AS can_call,
    has_function_privilege('public',oid,'EXECUTE') AS public_call FROM pg_proc WHERE proname='executive_record'`)).rows[0];
  assert.deepEqual(acl, { can_read: true, can_call: true, public_call: false });
  for (let i = 1; i <= 10; i++) {
    setDate(i);
    const cut = day(i);
    for (const active of (i % 2 ? [true, false] : [false, true])) {
      let last = now(), lag = 0;
      const timer = setInterval(() => {
        const time = now(); lag = Math.max(lag, time - last - 5); last = time;
      }, 5);
      try {
        await probes(db, active ? "capture" : "baseline", cut, active ? async () => {
          assert.equal(await tick(lab), "complete");
        } : undefined);
      } finally { clearInterval(timer) }
      emit("stall", { active, cut, lag });
    }
  }
  const after = await digest(db);
  for (const key of [...operational, "executive_control", "executive_permissions", "executive_capture_access", "executive_identity"])
    assert.equal(after[key], before[key]);
  assert.equal((await db.query("SELECT FROM executive_photos")).rowCount, 11);
  emit("repeat", { acl, unchanged: operational.length, additionalCaptures: 10 });
}
