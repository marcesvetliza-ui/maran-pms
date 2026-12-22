import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fork, type ChildProcess } from "node:child_process";
import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync, statfsSync } from "node:fs";
import pg from "pg";
// @ts-expect-error private fixture
import { createDisposableXeniaPostgres } from "../../script/xenia-control-postgres.mjs";
// @ts-expect-error offline schema
import { exportXeniaPmsSchema } from "../../script/xenia-pms-schema.mjs";
import { setup, receive, load, workerUrl, fingerprint } from "./performance-pms.fixture";
import { dateAt, type Job } from "./performance.fixture";

const rooms = Number(process.env.EXECUTIVE_PERF);
const now = () => performance.now();
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const emit = (event: string, data: object) => console.log("SINGLE", JSON.stringify({ rooms, event, ...data }));
type Variant = "reference" | "trial";
type State = "off" | "idle" | "capture";
const variants: Variant[] = ["reference", "trial"];
const states: State[] = ["off", "idle", "capture"];
const wall = rooms === 24 ? 550 : rooms === 72 ? 750 : 1150;
function start(url: string) {
  const cp = fork(new URL("./individual-child.fixture.ts", import.meta.url), [], {
    env: { PATH: process.env.PATH, NODE_ENV: "test", DATABASE_URL: workerUrl(url), EXECUTIVE_INDIVIDUAL_LAB: "1" },
    execArgv: ["--max-old-space-size=1024", "--import", "tsx"], stdio: ["ignore", "ignore", "inherit", "ipc"]
  });
  const exited = new Promise(resolve => cp.once("exit", resolve));
  return { cp, exited, ready: receive<{ pid: number; hz: number }>(cp) };
}
async function request(cp: ChildProcess, job: Job, action: string) {
  const result = receive<Record<string, unknown>>(cp);
  cp.send({ job, action });
  return result;
}

// PostgreSQL emits only duration and backend pid. No SQL or row contents are exported.
function backend(log: string, pid: number) {
  const pattern = new RegExp("\\[" + pid + "\\] LOG:  duration: ([0-9.]+) ms", "g");
  const durations = Array.from(readFileSync(log, "utf8").matchAll(pattern), m => Number(m[1]));
  return { count: durations.length, ms: durations.reduce((a, b) => a + b, 0) };
}

test("2C.3 · individual synthetic captures", { skip: !process.env.EXECUTIVE_PERF, timeout: 600000 }, async t => {
  assert.ok([24, 72, 150].includes(rooms) && process.env.NODE_ENV === "test" && !process.env.DATABASE_URL);
  const disk = statfsSync("/tmp");
  assert.ok(disk.bavail * disk.bsize > 6 * 1024 ** 3);
  const fixture = createDisposableXeniaPostgres();
  const log = fixture.base + "/postgres.log";
  const { aurora, brisa } = JSON.parse(fixture.env.XENIA_PROPERTY_DATABASES);
  process.env.DATABASE_URL = workerUrl(aurora);
  const { pool } = await import("../db");
  const left = new pg.Pool({ connectionString: aurora, statement_timeout: 10000 });
  const right = new pg.Pool({ connectionString: brisa, statement_timeout: 10000 });
  const clients: Promise<void>[] = [];
  for (const p of [pool, left, right]) p.on("connect", c => clients.push(new Promise(resolve => c.once("end", () => resolve()))));
  const operator = new AsyncLocalStorage<pg.Pool>();
  const connect = pool.connect;
  pool.connect = new Proxy(connect, {
    apply(fn, receiver, args) {
      const p = operator.getStore();
      return p ? Reflect.apply(p.connect, p, args) : Reflect.apply(fn, receiver, args);
    }
  });
  const children: ReturnType<typeof start>[] = [];
  try {
    const dataset = randomUUID(), property = randomUUID(), client = randomUUID(), schema = exportXeniaPmsSchema();
    await left.query("CREATE ROLE executive_lab_worker LOGIN; ALTER ROLE executive_lab_worker SET log_duration=on");
    const twins = {
      reference: await setup(rooms, left, schema, dataset, property, client),
      trial: await setup(rooms, right, schema, dataset, property, client)
    };
    for (const { db } of Object.values(twins)) {
      // Exercise historical assignments on part of the generated population.
      const changes = await db.query(`UPDATE reservations SET room_history=jsonb_build_array(jsonb_build_object(
        'roomId',CASE WHEN room_id='lab1' THEN 'lab2' ELSE 'lab1' END,
        'roomTypeId',CASE WHEN room_id='lab1' THEN 't2' ELSE 't1' END,
        'from',check_in_date,'to',check_in_date+1)) WHERE check_in_date>'2027-03-01'
        AND length(id)%3=0 AND nights>1`);
      assert.ok(changes.rowCount);
      emit("history", { changes: changes.rowCount });
    }
    const workers = { reference: start(aurora), trial: start(brisa) };
    children.push(...Object.values(workers));
    const [reference, trial] = await Promise.all(children.map(c => c.ready));
    const backendInfo = { reference, trial };
    emit("start", {
      node: process.version, pg: (await left.query("SHOW server_version")).rows[0].server_version,
      hz: reference.hz, wall
    });
    t.mock.timers.enable({ apis: ["Date"], now: Date.parse(dateAt(0) + "T07:35Z") });
    const count = process.env.EXECUTIVE_QUICK === "1" ? 3 : 13;
    for (let i = 0; i < count; i++) {
      const civil = Date.parse(dateAt(i) + "T07:35Z");
      t.mock.timers.setTime(civil);
      const lanes = i % 2 ? 1 : 2;
      for (const mode of (i % 4 < 2 ? variants : variants.slice().reverse())) {
        const { db, advance, job } = twins[mode];
        const { cp } = workers[mode], { pid } = backendInfo[mode];
        if (i) await advance(i);
        const before = await fingerprint(db);
        const offset = Math.floor(i / 2) % 3;
        const order = states.slice(offset).concat(states.slice(0, offset));
        if (Math.floor(i / 6) % 2) order.reverse();
        if (!i) {
          await operator.run(db, () => load(db, i, () => pause(200)));
          await request(cp, job(i), mode);
        } else for (const state of order) {
          assert.equal(Date.now(), civil);
          let begin = 0, end = 0, done = false, polls = 0, locks = 0, io = 0;
          const prev = backend(log, pid);
          let metric: Record<string, unknown> = {};
          const monitor = async () => {
            while (!done) {
              const row = (await db.query("SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1", [pid])).rows[0];
              assert.ok(row);
              polls++;
              if (row.wait_event_type === "Lock") locks++;
              if (row.wait_event_type === "IO") io++;
              await pause(20);
            }
          };
          const marks: Record<string, number[][]>[] = [];
          let ready = 0;
          let go!: () => void;
          const barrier = new Promise<void>(resolve => { go = resolve });
          const loads = Array.from({ length: lanes }, (_, lane) => {
            marks.push({});
            return operator.run(db, () => load(db, i, async () => { if (++ready === lanes) go(); await task; }, lane, marks[lane]));
          });
          const task = (async () => {
            await barrier;
            const startTime = now();
            await pause(100);
            begin = now();
            if (state !== "idle") metric = await request(cp, job(i), state === "off" ? "off" : mode);
            end = now();
            await pause(Math.max(0, wall - (now() - startTime)));
          })();
          const samples = monitor();
          const results = await Promise.all(loads).finally(() => { done = true });
          await samples;
          await task;
          const post = backend(log, pid);
          const pgMs = post.ms - prev.ms, statements = post.count - prev.count;
          if (state === "capture") assert.ok(pgMs > 0 && statements > 10, "missing PostgreSQL duration records");
          else assert.equal(statements, 0);
          assert.equal(Date.now(), civil);
          const stamped = marks.map(l => Object.fromEntries(Object.entries(l).map(([k, v]) => [k, v.map(([a, b]) => [a - begin, b - begin])])));
          emit("window", {
            i, mode, state, lanes, elapsed: end - begin, metric, pgMs, statements, polls, locks, io,
            lag: Math.max(...results.map(r => r.lag)), stamped
          });
          await pause(150);
        }
        assert.deepEqual(await fingerprint(db), before);
      }
      const q = `SELECT (payload-'databaseObserved')::text AS body, jsonb_array_length(payload->'days') AS horizon
        FROM executive_photos p JOIN executive_attempts a ON a.id=p.attempt WHERE p.cut=$1 AND a.status='complete'`;
      const [a, b] = await Promise.all([left.query(q, [dateAt(i)]), right.query(q, [dateAt(i)])]);
      assert.equal(a.rowCount, 1); assert.equal(b.rowCount, 1); assert.equal(a.rows[0].horizon, 400);
      assert.ok(a.rows[0].body === b.rows[0].body, "economic mismatch");
      assert.equal(Date.now(), civil);
      const timing = await request(workers.trial.cp, twins.trial.job(i), "oracle");
      emit("matched", { i, ...timing });
      await pause(200);
    }
    for (const db of [left, right]) {
      const result = await db.query("SELECT count(*)::int n,count(distinct cut)::int cuts FROM executive_attempts");
      assert.deepEqual(result.rows[0], { n: count, cuts: count });
      assert.equal((await db.query("SELECT FROM executive_photos")).rowCount, count);
    }
    for (const { cp, exited } of children) { cp.send("stop"); assert.equal(await exited, 0); }
    emit("verified", { count, dates: count * 400 });
  } finally {
    for (const { cp, exited } of children) if (cp.exitCode === null && !cp.signalCode) { cp.kill(); await exited; }
    pool.connect = connect;
    await Promise.all([pool.end(), left.end(), right.end()]); await Promise.all(clients);
    fixture.close();
  }
});
