import { SALES_ARCHIVE_SCHEMA_SQL } from "../salesArchive";
import { test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { fork, type ChildProcess } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { statfsSync } from "node:fs";
import pg from "pg";
// @ts-expect-error private Unix socket only
import { createDisposableXeniaPostgres } from "../../script/xenia-control-postgres.mjs";
// @ts-expect-error schema generated offline
import { exportXeniaPmsSchema } from "../../script/xenia-pms-schema.mjs";
import { setupXeniaPms } from "../xenia-pms/setup";
import { prepareExecutive, type Context } from "./base";
import { prepareCapture, requireFixture } from "./capture-schema";
import { populate } from "./volume.fixture";
import { dateAt, measure, type Job, type Measurement } from "./performance.fixture";

const rooms = Number(process.env.EXECUTIVE_PERF);
const now = () => performance.now();
const report = (event: string, fields: object) => console.log("PERF", JSON.stringify({ rooms, event, ...fields }));
const workerUrl = (url: string) => {
  requireFixture(url);
  const value = new URL(url);
  value.username = "executive_lab_worker";
  requireFixture(value.href, true);
  return value.href;
};

function receive<T>(child: ChildProcess): Promise<T> {
  return new Promise((resolve, reject) => {
    const limit = setTimeout(fail, 30000);
    function clean() {
      clearTimeout(limit);
      child.off("message", message).off("exit", fail).off("error", fail);
    }
    function fail() { clean(); reject(Error("isolated capture failed")); }
    function message(value: T & { failed?: boolean }) {
      if (value.failed) return fail();
      clean();
      resolve(value);
    }
    child.once("message", message).once("exit", fail).once("error", fail);
  });
}

async function setup(db: pg.Pool, schema: string, dataset: string, propertyId: string, clientId: string) {
  const connection = db.options.connectionString!;
  const config = {
    template: "custom" as const, propertyName: "Synthetic", operationsEnabled: true, production: false,
    databaseUrl: connection, sessionSecret: randomBytes(40).toString("hex"), origin: "http://127.0.0.1:5191",
    controlOrigin: "http://127.0.0.1:4186", propertyId, clientId, clientSecret: randomBytes(40).toString("hex")
  };
  const xenia = rooms !== 24;
  if (xenia) await setupXeniaPms(config, schema);
  else { await db.query(schema); await db.query(SALES_ARCHIVE_SCHEMA_SQL); }
  const origin = (await db.query(`SELECT oid::text, ${xenia ? "(SELECT runtime_id FROM xenia_pms.recovery_state)" : "null"}
    runtime FROM pg_database WHERE datname=current_database()`)).rows[0];
  const context: Job["lab"]["context"] = {
    hotel: xenia ? { kind: "xenia", config: { ...config, databaseUrl: "", sessionSecret: "", clientSecret: "" } } :
      { kind: "maran", property: "synthetic", installation: "fixture" },
    dataset, environment: "synthetic"
  };
  const ctx: Context = { ...context, authorizeInstance: async x => x.oid === origin.oid && x.runtime === origin.runtime };
  const advance = await populate(db, rooms, rooms === 24 ? 4 : rooms === 72 ? 8 : 12);
  await advance(0);
  await db.query(`INSERT INTO guests(id,first_name,last_name) VALUES ('qa','Test','Synthetic');
    UPDATE cash_movements SET shift_id='test-shift',area='recepcion' WHERE amount<=731`);
  await prepareExecutive(db, ctx);
  await prepareCapture(db, ctx);
  await db.query(`GRANT SELECT ON rooms,room_types,reservations,maintenance_blocks,group_charges,group_reservation_links,
    group_room_blocks,rate_plans TO executive_lab_worker;
    UPDATE executive_control SET enabled=true;
    INSERT INTO executive_permissions VALUES('executive_lab_worker',false);
    INSERT INTO executive_capture_access SELECT 'executive_lab_worker',true,oid FROM pg_database WHERE datname=current_database()`);
  if (xenia) await db.query(`GRANT USAGE ON SCHEMA xenia_pms TO executive_lab_worker;
    GRANT SELECT ON xenia_pms.recovery_schema,xenia_pms.installation,xenia_pms.recovery_state TO executive_lab_worker`);
  assert.equal((await db.query(`SELECT FROM pg_tables WHERE schemaname='public' AND
    has_table_privilege('executive_lab_worker',format('%I.%I',schemaname,tablename),'INSERT,UPDATE,DELETE,TRUNCATE')`)).rowCount, 0);
  const job = (index: number): Job => ({
    index, origin, lab: {
      context, enabled: true, horizon: 400, currency: "ARS", maxAttempts: 3, totalMs: 15000, queryMs: 4000, lockMs: 500,
      schedule: { zone: "America/Argentina/Buenos_Aires", time: "04:30", windowMinutes: 90, start: dateAt(0) }
    }
  });
  return { db, job, advance };
}

type Mode = "inline" | "isolated";
type Samples = Record<string, number[]>;
async function load(db: pg.Pool, index: number, task: () => Promise<void>) {
  const cut = dateAt(index);
  const { storage } = await import("../db-storage");
  const { withDatabaseTransaction, db: orm } = await import("../db");
  const { sql } = await import("drizzle-orm");
  const id = (await db.query("SELECT min(id) AS id FROM reservations")).rows[0].id;
  const sentinel = Error("rollback fixture probes");
  const samples: Samples = {};
  const timed = async <T>(key: string, fn: () => Promise<T>) => {
    const t = now();
    const value = await fn();
    JSON.stringify(value); // Include response serialization, never log its contents.
    (samples[key] ??= []).push(now() - t);
    return value;
  };
  let lag = 0, last = now(), done = false;
  const timer = setInterval(() => { const t = now(); lag = Math.max(lag, t - last - 5); last = t; }, 5);
  const began = now();
  let failure: unknown;
  const running = task().catch(e => { failure = e; }).finally(() => { done = true; });
  try {
    do {
      await assert.rejects(withDatabaseTransaction(async () => {
        const me = await orm.execute(sql`SELECT session_user AS name,current_database() AS db`);
        assert.notEqual(me.rows[0].name, "executive_lab_worker");
        assert.equal(me.rows[0].db, new URL(db.options.connectionString!).pathname.slice(1));
        await timed("planning", () => storage.getPlanningData(cut, dateAt(index + 14)));
        await timed("availability", () => storage.checkOverbooking("lab1", cut, dateAt(index + 14)));
        assert.ok(await timed("lookup", () => storage.getReservation(id)));
        const created = await timed("create", () => storage.createReservation({
          createdAt: new Date(), guestId: "qa", reservationCode: "probe", roomTypeId: "t1", roomId: "lab1",
          checkInDate: "2032-01-01", checkOutDate: "2032-01-03", nights: 2, status: "confirmed", baseRatePerNight: "10500.00", finalRatePerNight: "10500.00", totalRoomAmount: "21000.00"
        }));
        const changed = await timed("modify", () => storage.updateReservation(created.id, { notes: "Synthetic" }));
        assert.equal(changed?.notes, "Synthetic");
        const cash = await timed("cashRead", () => storage.getCashMovements("test-shift"));
        assert.ok(cash.length > 0);
        await timed("cashWrite", () => storage.createCashMovement({
          area: "recepcion", paymentMethod: "cash", sourceType: "manual", amount: "123.45"
        }));
        throw sentinel;
      }), e => e === sentinel);
    } while (!done);
    await running;
    if (failure) throw failure;
    return { lag, ms: now() - began, samples };
  } finally { clearInterval(timer); }
}

async function fingerprint(pool: pg.Pool) {
  const result: Record<string, string> = {};
  for (const name of ["rooms", "room_types", "reservations", "guests", "maintenance_blocks", "group_charges",
    "group_reservation_links", "group_room_blocks", "rate_plans", "cash_movements", "audit_logs", "executive_permissions", "executive_capture_access"]) {
    result[name] = (await pool.query(`SELECT md5(string_agg(h,'' ORDER BY h)) AS hash FROM
      (SELECT md5(to_jsonb(t)::text) h FROM public.${name} t) a`)).rows[0].hash;
  }
  return result;
}

test("2C.2 · paired capture and PMS services", { skip: !process.env.EXECUTIVE_PERF, timeout: 600000 }, async t => {
  assert.ok(process.env.NODE_ENV === "test" && !process.env.DATABASE_URL && [24, 72, 150].includes(rooms));
  const disk = statfsSync("/tmp");
  assert.ok(disk.bavail * disk.bsize > 6 * 1024 ** 3);
  const fixture = createDisposableXeniaPostgres();
  const { aurora, brisa } = JSON.parse(fixture.env.XENIA_PROPERTY_DATABASES);
  process.env.DATABASE_URL = workerUrl(aurora);
  const { pool } = await import("../db");
  const left = new pg.Pool({ connectionString: aurora, statement_timeout: 10000 });
  const right = new pg.Pool({ connectionString: brisa, statement_timeout: 10000 });
  const clients: Promise<void>[] = [];
  for (const p of [pool, left, right]) p.on("connect", c => clients.push(new Promise(resolve => c.once("end", () => resolve()))));
  // Test-only routing. PMS storage shares the event loop but always uses the
  // synthetic preparer's pool. The capture runs outside this async context.
  const operator = new AsyncLocalStorage<pg.Pool>();
  const connect = pool.connect;
  pool.connect = new Proxy(connect, {
    apply(fn, receiver, args) {
      const p = operator.getStore();
      return p ? Reflect.apply(p.connect, p, args) : Reflect.apply(fn, receiver, args);
    }
  });
  let child: ChildProcess | undefined;
  let exited: Promise<number | null> | undefined;
  try {
    const dataset = randomUUID(), property = randomUUID(), client = randomUUID(), schema = exportXeniaPmsSchema();
    await left.query("CREATE ROLE executive_lab_worker LOGIN");
    const twins = {
      inline: await setup(left, schema, dataset, property, client),
      isolated: await setup(right, schema, dataset, property, client)
    };
    const began = now();
    const cp = child = fork(new URL("./performance-child.fixture.ts", import.meta.url), [], {
      env: { PATH: process.env.PATH, NODE_ENV: "test", EXECUTIVE_CHILD_LAB: "1", DATABASE_URL: workerUrl(brisa) },
      execArgv: ["--max-old-space-size=1024", "--import", "tsx"], stdio: ["ignore", "ignore", "inherit", "ipc"]
    });
    exited = new Promise(resolve => cp.once("exit", resolve));
    const ready = await receive<{ ready: boolean; rss: number }>(cp);
    assert.equal(ready.ready, true);
    report("ready", { startupMs: now() - began, rss: ready.rss, version: (await left.query("SHOW server_version")).rows[0].server_version, node: process.version });
    t.mock.timers.enable({ apis: ["Date"], now: Date.parse(dateAt(0) + "T07:35Z") });
    const setDay = (n: number) => t.mock.timers.setTime(Date.parse(dateAt(n) + "T07:35Z"));
    async function capture(mode: Mode, index: number, phase: string) {
      setDay(index);
      const job = twins[mode].job(index);
      let metric: Measurement;
      if (mode === "inline") metric = await measure(job);
      else {
        const pending = receive<Measurement>(cp);
        cp.send(job);
        metric = await pending;
      }
      assert.ok(metric.lifetimePeak < 3 * 1024 ** 3);
      report("capture", { mode, index, phase, ...metric });
    }
    async function compare(index: number) {
      const q = `SELECT (payload - 'databaseObserved')::text AS content,jsonb_array_length(payload->'days') AS horizon
        FROM executive_photos p JOIN executive_attempts a ON p.attempt=a.id
        WHERE p.cut=$1 AND a.status='complete'`;
      const [a, b] = await Promise.all([left.query(q, [dateAt(index)]), right.query(q, [dateAt(index)])]);
      assert.equal(a.rowCount, 1);
      assert.equal(b.rowCount, 1);
      assert.equal(a.rows[0].horizon, 400);
      assert.ok(a.rows[0].content === b.rows[0].content, "photo mismatch");
    }
    const modes: Mode[] = ["inline", "isolated"];
    const short = process.env.EXECUTIVE_QUICK === "1";
    const warm = short ? 1 : 4, rounds = short ? 1 : 6, batch = short ? 1 : 4;
    for (let n = 0; n < warm; n++) {
      for (const mode of modes) {
        if (n) await twins[mode].advance(n);
        await capture(mode, n, n === 0 ? "cold" : "solo");
      }
      await compare(n);
    }
    const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
    for (const mode of modes) await operator.run(twins[mode].db, () => load(twins[mode].db, 0, () => pause(150)));
    for (let round = 0; round < rounds; round++) {
      const start = warm + round * batch;
      for (const mode of round % 2 ? modes.slice().reverse() : modes) {
        const { db, advance } = twins[mode];
        for (let d = round === 0 ? start : start - batch + 1; d <= start; d++)await advance(d);
        const snapshot = await fingerprint(db);
        const active = async () => {
          for (let i = start; i < start + batch; i++)await capture(mode, i, "loaded");
        };
        const control = () => pause(batch * ({ 24: 180, 72: 350, 150: 620 }[rooms] ?? 620));
        for (const on of (round % 2 ? [true, false] : [false, true])) {
          setDay(start);
          const result = await operator.run(db, () => load(db, start, () => operator.exit(on ? active : control)));
          report("service", { round, mode, on, ...result });
        }
        assert.deepEqual(await fingerprint(db), snapshot);
      }
      for (let i = start; i < start + batch; i++)await compare(i);
    }
    const count = warm + rounds * batch;
    for (const db of [left, right]) {
      const result = await db.query(`SELECT count(*)::int AS total,count(distinct cut)::int AS cuts,
        count(*) FILTER(WHERE status='complete')::int AS complete FROM executive_attempts`);
      assert.deepEqual(result.rows[0], { total: count, cuts: count, complete: count });
      assert.equal((await db.query("SELECT FROM executive_photos")).rowCount, count);
    }
    cp.send("stop");
    assert.equal(await exited, 0);
    report("verified", { count, dates: count * 400, rounds, batch });
  } finally {
    if (child && child.exitCode === null && !child.signalCode) { child.kill(); await exited }
    pool.connect = connect;
    await Promise.all([pool.end(), left.end(), right.end()]);
    await Promise.all(clients);
    fixture.close();
  }
});
