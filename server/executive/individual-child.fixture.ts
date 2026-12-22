// Separate measurement process. No PMS credentials, shared schema setup or scheduling.
import { mock } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { requireFixture } from "./capture-schema";
import { measure, dateAt, type Job } from "./performance.fixture";

type Request = { job: Job; action: "off" | "trial" | "reference" | "oracle" };
async function main() {
  requireFixture(process.env.DATABASE_URL, true);
  const { pool, withReadOnlyDatabaseTransaction } = await import("../db");
  const { tick } = await import("./capture");
  const { computeRevenueBoard } = await import("../revenue/metrics");
  const { counters, fixtureBoard } = await import("./selection.fixture");
  const { rows: [{ pid }] } = await pool.query("SELECT pg_backend_pid() pid");
  // Node 24 exposes per-thread usage. The repository still uses older Node declarations.
  const runtime = process as NodeJS.Process & { threadCpuUsage(previous?: NodeJS.CpuUsage): NodeJS.CpuUsage };
  assert.equal(typeof runtime.threadCpuUsage, "function");
  const hz = Number(execFileSync("getconf", ["CLK_TCK"], { encoding: "utf8" }));
  const backendCpu = () => {
    const line = readFileSync("/proc/" + pid + "/stat", "utf8");
    const fields = line.slice(line.lastIndexOf(")") + 2).split(" ");
    return (Number(fields[11]) + Number(fields[12])) * 1000 / hz;
  };
  let poolMs = 0, acquisitions = 0;
  const original = pool.connect;
  pool.connect = new Proxy(original, {
    apply(fn, self, args) {
      const t = performance.now();
      const result = Reflect.apply(fn, self, args);
      if (result instanceof Promise) result.then(() => { poolMs += performance.now() - t; acquisitions++; }, () => { });
      return result;
    }
  });
  pool.on("acquire", client => assert.equal((client as unknown as { processID: number }).processID, pid));
  mock.timers.enable({ apis: ["Date"], now: Date.parse(dateAt(0) + "T07:35Z") });
  let busy = false;
  process.on("message", async (request: Request | "stop") => {
    assert.ok(!busy);
    if (request === "stop") {
      await pool.end(); mock.timers.reset(); process.disconnect(); return;
    }
    busy = true;
    try {
      const { job, action } = request;
      const { index } = job;
      mock.timers.setTime(Date.parse(dateAt(index) + "T07:35Z"));
      poolMs = acquisitions = 0;
      if (action === "off") {
        assert.equal(await tick({ ...job.lab, enabled: false, context: { ...job.lab.context, authorizeInstance: async () => false } }), "off");
        assert.equal(acquisitions, 0);
        process.send!({ off: true });
      } else if (action === "oracle") {
        // Outside timed windows, same read snapshot for the shared implementation and both test orders.
        const old = counters(), trial = counters(), from = dateAt(index), to = dateAt(index + 400);
        await withReadOnlyDatabaseTransaction(async () => {
          const expected = await computeRevenueBoard(from, to);
          for (const diagnostic of index % 2 ? [true, false] : [false, true]) {
            assert.deepEqual(await fixtureBoard(from, to, diagnostic ? old : trial, diagnostic), expected);
          }
        });
        process.send!({ old, trial });
      } else {
        const selection = counters();
        const cpu0 = backendCpu(), loop = performance.eventLoopUtilization(), thread = runtime.threadCpuUsage();
        const stats = await measure(job, action === "trial" ? (from, to) => fixtureBoard(from, to, selection) : undefined);
        const cpu = runtime.threadCpuUsage(thread);
        const { active, idle } = performance.eventLoopUtilization(loop);
        assert.ok(acquisitions > 0);
        process.send!({
          ...stats, selection, acquisitions, poolMs, active, idle,
          threadMs: (cpu.user + cpu.system) / 1000, postgresCpuMs: backendCpu() - cpu0
        });
      }
    } catch (error) {
      process.send!({ failed: true, kind: error instanceof Error ? error.name : "unknown" });
    } finally { busy = false; }
  });
  process.send!({ pid, hz });
}
if (process.send && process.env.EXECUTIVE_INDIVIDUAL_LAB === "1") void main();
