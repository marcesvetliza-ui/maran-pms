import { test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { fork, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { statfsSync } from "node:fs";
import pg from "pg";
// @ts-expect-error private Unix socket only
import { createDisposableXeniaPostgres } from "../../script/xenia-control-postgres.mjs";
// @ts-expect-error schema generated offline
import { exportXeniaPmsSchema } from "../../script/xenia-pms-schema.mjs";
import { dateAt, measure, type Measurement } from "./performance.fixture";

import { setup, workerUrl, receive, fingerprint, load } from "./performance-pms.fixture";
type Mode = "inline" | "isolated";
const rooms = Number(process.env.EXECUTIVE_PERF);
const now = () => performance.now();
const report = (event: string, fields: object) => console.log("PERF", JSON.stringify({ rooms, event, ...fields }));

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
      inline: await setup(rooms, left, schema, dataset, property, client),
      isolated: await setup(rooms, right, schema, dataset, property, client)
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
