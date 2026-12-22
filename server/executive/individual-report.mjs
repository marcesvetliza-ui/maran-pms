// Offline evaluator. Exit 1 means missing/inconsistent evidence, exit 2 means an adverse result.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";

const operations = ["planning", "availability", "lookup", "create", "modify", "cashRead", "cashWrite"];
function summary(a) {
  assert.ok(a.length && a.every(Number.isFinite));
  const v = a.slice().sort((x, y) => x - y);
  const p = q => v[Math.ceil(q * v.length) - 1];
  return { n: a.length, p50: p(.5), p95: p(.95), p99: p(.99), max: v.at(-1) };
}
const pct = (a, b) => 100 * (b / a - 1);
const profiles = [];
for (const rooms of [24, 72, 150]) {
  const log = readFileSync(join(process.argv[2], "single" + rooms + ".log"), "utf8");
  for (const key of ["pass 1", "fail 0", "cancelled 0", "skipped 0"]) assert.ok(log.includes("ℹ " + key));
  const rows = log.split("\n").filter(s => s.startsWith("SINGLE ")).map(s => JSON.parse(s.slice(7)));
  assert.ok(rows.every(r => r.rooms === rooms));
  assert.deepEqual(rows.at(-1), { rooms, event: "verified", count: 13, dates: 5200 });
  const matched = rows.filter(r => r.event === "matched");
  assert.deepEqual(matched.map(r => r.i), Array.from({ length: 13 }, (_, i) => i));
  const windows = rows.filter(r => r.event === "window");
  assert.equal(windows.length, 72);
  const profile = { rooms, oracle: {}, start: rows.find(r => r.event === "start") };
  for (const order of ["old", "trial"]) {
    profile.oracle[order] = Object.fromEntries(["candidates", "assignments", "selectMs", "priceMs"].map(
      key => [key, summary(matched.slice(1).map(r => r[order][key]))]));
  }
  const all = matched.every(r => r.old.assignments === r.trial.candidates && r.trial.assignments < r.old.assignments);
  assert.ok(all);
  for (const mode of ["reference", "trial"]) {
    const samples = windows.filter(w => w.mode === mode);
    const captures = samples.filter(w => w.state === "capture");
    assert.equal(captures.length, 12);
    const time = Object.fromEntries(["elapsed", "pgMs", "lag", "statements"].map(k => [k, summary(captures.map(w => w[k]))]));
    for (const k of ["total", "cpuMs", "threadMs", "postgresCpuMs", "poolMs", "active", "idle", "rssBefore", "rssPeak", "rssDelta",
      "heapDelta", "lifetimePeak", "reads", "board", "boardReadWindow", "detailSql", "build", "reconcile", "dispatch", "save"])
      time[k] = summary(captures.map(w => w.metric[k]));
    time.boardAfterReads = summary(captures.map(w => w.metric.board - w.metric.boardReadWindow));
    const stats = { time, loads: [] };
    for (const lanes of [1, 2]) {
      const pairs = captures.filter(w => w.lanes === lanes).map(c => {
        const pair = {};
        for (const state of ["off", "idle", "capture"]) {
          const found = samples.filter(w => w.i === c.i && w.state === state);
          assert.equal(found.length, 1);
          const w = found[0];
          assert.equal(w.lanes, lanes);
          assert.equal(w.stamped.length, lanes);
          assert.equal(w.lanes, w.i % 2 ? 1 : 2);
          assert.ok(w.polls > 0);
          if (state !== "capture") assert.equal(w.statements, 0);
          else assert.ok(w.metric.acquisitions > 0 && w.statements > 10 && w.pgMs > 0);
          pair[state] = w;
        }
        return pair;
      });
      assert.equal(pairs.length, 6);
      const load = { lanes, ops: [], lag: {} };
      for (const state of ["off", "idle", "capture"]) load.lag[state] = summary(pairs.map(p => p[state].lag));
      for (const op of operations) {
        const result = { op };
        for (const scope of ["during", "whole"]) {
          const view = {};
          for (const state of ["off", "idle", "capture"]) {
            const runs = pairs.map(p => p[state].stamped.flatMap(lane => lane[op])
              .filter(([a]) => scope === "whole" || (a >= 0 && a < p.capture.elapsed)).map(([a, b]) => b - a));
            view[state] = { ...summary(runs.flat()), rounds: runs.map(a => a.length ? summary(a).p95 : null) };
          }
          const base = view.idle.p95;
          view.delta = view.capture.p95 - base;
          view.percent = pct(base, view.capture.p95);
          view.offPercent = pct(view.off.p95, view.capture.p95);
          view.above = view.capture.rounds.filter((value, i) => value !== null && view.idle.rounds[i] !== null && value >= 1.05 * view.idle.rounds[i]).length;
          result[scope] = view;
        }
        load.ops.push(result);
      }
      stats.loads.push(load);
    }
    for (const key of ["locks", "polls", "io"]) stats[key] = captures.reduce((sum, w) => sum + w[key], 0);
    stats.passed = stats.loads.every(l => l.ops.every(o => o.during.percent < 5 && o.whole.percent < 5));
    profile[mode] = stats;
  }
  profiles.push(profile);
}
console.log(JSON.stringify(profiles, null, 2));
if (profiles.some(p => !p.trial.passed)) {
  console.error("NO APTO. Hay incrementos del p95 de al menos 5% frente al control inactivo.");
  process.exitCode = 2;
}
