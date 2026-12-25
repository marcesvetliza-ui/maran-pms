// Offline evaluation. A successful measurement is not an approval for a pilot.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const directory = process.argv[2];
const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  assert.ok(sorted.length && sorted.every(Number.isFinite));
  return sorted[Math.floor(sorted.length / 2)];
};
function readLog(name) {
  const log = readFileSync(join(directory, name), "utf8");
  assert.match(log, /ℹ pass 1$/m, name);
  for (const key of ["fail", "cancelled", "skipped"])
    assert.ok(log.includes("ℹ " + key + " 0"), name);
  return log.split("\n").filter(line => line.startsWith("LAB ")).map(line => JSON.parse(line.slice(4)));
}
const profiles = [];
for (const rooms of [24, 72, 150]) {
  const rows = readLog("lab" + rooms + ".log");
  assert.ok(rows.every(r => r.rooms === rooms));
  const events = name => rows.filter(r => r.event === name);
  const checkpoints = events("checkpoint");
  const restores = events("restore");
  for (const set of [checkpoints, restores, events("history")])
    assert.deepEqual(set.map(r => r.n), [1, 30, 90, 180, 365]);
  const probes = events("probe");
  const phase = name => probes.filter(r => r.phase === name);
  const operations = Object.keys(probes[0].latency);
  const comparisons = [];
  for (const [reference, current] of [["absent", "off"], ["baseline", "capture"], ["baseline", "history"]]) {
    const runs = phase(current);
    assert.equal(runs.length, { off: 3, capture: 13, history: 5 }[current]);
    for (const op of operations) {
      const pairs = runs.map((r, i) => {
        const before = current === "off" ? phase(reference)[i] : phase(reference).find(b => b.cut === r.cut);
        const a = before.latency[op].p95, b = r.latency[op].p95;
        return { a, b, delta: b - a, percent: 100 * (b - a) / a, peak: r.latency[op].max };
      });
      comparisons.push({
        current, op, pairs: pairs.length,
        baselineMs: median(pairs.map(p => p.a)), p95Ms: median(pairs.map(p => p.b)),
        deltaMs: median(pairs.map(p => p.delta)), percent: median(pairs.map(p => p.percent)),
        aboveFive: pairs.filter(p => p.percent >= 5).length, peakMs: Math.max(...pairs.map(p => p.peak))
      });
    }
  }
  const volumes = checkpoints.map(({ n, s, data, tables, ms, nodeCpuMs, rss, queries }, i) => {
    assert.equal(data.photos, n);
    assert.equal(data.cuts, n);
    const sum = key => tables.reduce((total, t) => total + Number(t[key]), 0);
    const { raw, encrypted, backupMs, restoreMs, checkMs, acl, rssPeakKiB, target } = restores[i];
    return {
      n, source: s.bytes, stays: Number(s.stays), temp: Number(s.temp_bytes), deadlocks: Number(s.deadlocks),
      total: sum("total"), indexes: sum("indexes"), toast: sum("toast"), json: Number(data.raw), stored: Number(data.stored),
      intervalWal: Number(data.wal), ms, nodeCpuMs, rss, queries, raw, encrypted, backupMs, restoreMs, checkMs,
      target: target.bytes, rssPeakKiB, aclMatches: acl.can_read && acl.can_call && !acl.public_call
    };
  });
  const last = volumes.at(-1);
  const projections = [1, 3, 5].map(years => ({
    years, active: years * last.total, dbFixedPms: last.source + (years - 1) * last.total,
    dumpLinear: last.raw + (years - 1) * (last.raw - volumes[0].raw) * 365 / 364,
    archiveLinear: last.encrypted + (years - 1) * (last.encrypted - volumes[0].encrypted) * 365 / 364,
    nodeSecondsProxy: years * 365 * last.nodeCpuMs.p50 / 1000
  }));
  const history = Object.fromEntries(Object.entries(events("history").at(-1).results).map(([name, a]) => [name, median(a)]));
  const waits = probes.reduce((v, r) => v + r.blocked, 0);
  const credentials = volumes.every(v => v.aclMatches);
  const latency = comparisons.every(c => c.percent < 5);
  profiles.push({
    rooms, volumes, projections, comparisons, history, waits,
    maxConnections: Math.max(...probes.map(r => r.connections)), credentials, latency
  });
}
const repeat = readLog("repeat.log");
const verified = repeat.find(r => r.event === "repeat");
assert.equal(verified.rooms, 150);
assert.equal(verified.additionalCaptures, 10);
const standalone = profiles.find(p => p.rooms === 150);
standalone.repeat = {};
for (const active of [false, true]) {
  const phase = active ? "capture" : "baseline";
  const lag = repeat.filter(r => r.event === "stall" && r.active === active).map(r => r.lag);
  assert.equal(lag.length, 10);
  const runs = repeat.filter(r => r.event === "probe" && r.phase === phase).slice(1);
  assert.equal(runs.length, 10);
  standalone.repeat[phase] = {
    lagMedian: median(lag), lagMax: Math.max(...lag),
    p95: Object.fromEntries(Object.keys(runs[0].latency).map(op => [op, median(runs.map(r => r.latency[op].p95))]))
  };
}
console.log(JSON.stringify(profiles, null, 2));
if (profiles.some(p => !p.credentials || !p.latency || p.waits || p.volumes.some(v => v.deadlocks))) {
  console.error("NO APTO. Revisar permisos, esperas y latencias antes de un piloto.");
  process.exitCode = 2;
}
