// Offline. An adverse performance verdict is distinct from a broken benchmark.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const operations = ["planning", "availability", "lookup", "create", "modify", "cashRead", "cashWrite"];
function stats(values) {
  assert.ok(values.length && values.every(Number.isFinite));
  const v = [...values].sort((a, b) => a - b);
  const p = n => v[Math.ceil(n * v.length) - 1];
  return { n: v.length, p50: p(.50), p95: p(.95), p99: p(.99), max: p(1) };
}
const results = [];
for (const rooms of [24, 72, 150]) {
  const log = readFileSync(join(process.argv[2], "perf" + rooms + ".log"), "utf8");
  assert.match(log, /ℹ pass 1$/m);
  assert.match(log, /ℹ fail 0$/m);
  const rows = log.split("\n").filter(line => line.startsWith("PERF ")).map(line => JSON.parse(line.slice(5)));
  assert.ok(rows.every(r => r.rooms === rooms));
  const end = rows.at(-1);
  assert.deepEqual(end, { rooms, event: "verified", count: 28, dates: 11200, rounds: 6, batch: 4 });
  const profile = { rooms, start: rows[0] };
  for (const mode of ["inline", "isolated"]) {
    const group = rows.filter(r => r.mode === mode);
    const captures = group.filter(r => r.event === "capture");
    assert.deepEqual(captures.map(r => r.index), Array.from({ length: end.count }, (_, i) => i));
    const phases = {};
    for (const phase of ["cold", "solo", "loaded"]) {
      const subset = captures.filter(r => r.phase === phase);
      assert.equal(subset.length, { cold: 1, solo: 3, loaded: 24 }[phase]);
      phases[phase] = Object.fromEntries(["total", "cpuMs", "reads", "board", "boardSql", "detailSql", "build",
        "reconcile", "dispatch", "save", "rssBefore", "rssPeak", "rssDelta", "heapDelta", "lifetimePeak"]
        .map(key => [key, stats(subset.map(r => r[key]))]));
    }
    const service = {};
    for (const [label, on] of [["off", false], ["on", true]]) {
      const runs = group.filter(r => r.event === "service" && r.on === on);
      assert.deepEqual(runs.map(r => r.round), [0, 1, 2, 3, 4, 5]);
      const ops = {};
      for (const key of operations) {
        const byRun = runs.map(r => r.samples[key]);
        ops[key] = { ...stats(byRun.flat()), perRun95: byRun.map(a => stats(a).p95) };
      }
      service[label] = { ops, lag: stats(runs.map(r => r.lag)), wallMs: runs.reduce((v, r) => v + r.ms, 0) };
    }
    const impact = operations.map(name => {
      const a = service.off.ops[name], b = service.on.ops[name];
      const percent = 100 * (b.p95 / a.p95 - 1);
      const exceed = b.perRun95.filter((value, i) => value >= 1.05 * a.perRun95[i]).length;
      return { name, control: a.p95, loaded: b.p95, delta: b.p95 - a.p95, percent, exceed };
    });
    profile[mode] = { phases, service, impact };
  }
  profile.p95BelowFive = profile.isolated.impact.every(p => p.percent < 5);
  profile.stallsReduced = profile.isolated.service.on.lag.max < profile.inline.service.on.lag.max;
  results.push(profile);
}
console.log(JSON.stringify(results, null, 2));
if (results.some(p => !p.p95BelowFive || !p.stallsReduced)) {
  console.error("NO APTO para piloto. Revisar p95 y pausas.");
  process.exitCode = 2;
}
