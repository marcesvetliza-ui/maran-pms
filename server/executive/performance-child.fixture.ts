// Launched only by the synthetic benchmark. No server, socket listener or scheduler.
import { mock } from "node:test";
import { requireFixture } from "./capture-schema";
import { dateAt, measure, type Job } from "./performance.fixture";

async function main() {
  requireFixture(process.env.DATABASE_URL, true);
  const { pool } = await import("../db");
  mock.timers.enable({ apis: ["Date"], now: Date.parse(dateAt(0) + "T07:35Z") });
  let busy = false;
  process.on("message", async (job: Job | "stop") => {
    if (busy) throw Error("overlapping benchmark");
    if (job === "stop") {
      await pool.end();
      mock.timers.reset();
      process.disconnect();
      return;
    }
    busy = true;
    try {
      mock.timers.setTime(Date.parse(dateAt(job.index) + "T07:35Z"));
      process.send!(await measure(job));
    } catch {
      process.send!({ failed: true });
    } finally { busy = false; }
  });
  process.send!({ ready: true, rss: process.memoryUsage.rss() });
}
if (process.send && process.env.EXECUTIVE_CHILD_LAB === "1") void main();
