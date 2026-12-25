// Opt-in diagnostic harness. No connection, child or timer on import.
import { addCalendarDays } from "@shared/nightAuditDate";
import { tick, type Faults, type Lab } from "./capture";
import { requireFixture } from "./capture-schema";

export type Job = {
  lab: Omit<Lab, "context"> & { context: Omit<Lab["context"], "authorizeInstance"> };
  origin: { oid: string; runtime: string | null };
  index: number;
};
export const dateAt = (index: number) => addCalendarDays("2027-03-01", index);
const now = () => performance.now();

// The pool is the original 2A worker pool. Observe only the pinned capture client.
// The synchronous save interval includes pg's JSON encoding and dispatch.
export async function measure(job: Job, trialBoard?: Faults["trialBoard"]) {
  requireFixture(process.env.DATABASE_URL, true);
  const { origin, lab } = job;
  const authorizeInstance: Lab["context"]["authorizeInstance"] = async x =>
    x.oid === origin.oid && x.runtime === origin.runtime;
  const start = now(), cpu = process.cpuUsage(), before = process.memoryUsage();
  let peak = before.rss, heap = before.heapUsed;
  function sample() {
    const m = process.memoryUsage();
    peak = Math.max(peak, m.rss);
    heap = Math.max(heap, m.heapUsed);
  }
  const timer = setInterval(sample, 10);
  let boardStart = 0, boardEnd = 0, lastRead = 0, buildEnd = 0;
  let firstSql = 0, lastSql = 0;
  let boardSql = 0, detailSql = 0, reconcile = 0, dispatch = 0, save = 0, reads = 0;
  let restore: (() => void) | undefined;
  try {
    const status = await tick({ ...lab, context: { ...lab.context, authorizeInstance } }, {
      trialBoard,
      beforeRead: async c => {
        const { rows: [user] } = await c.query("SELECT session_user AS name,current_setting('transaction_isolation') AS iso");
        if (user.name !== "executive_lab_worker" || user.iso !== "repeatable read") throw Error("worker boundary");
        const original = c.query;
        restore = () => { c.query = original; };
        c.query = new Proxy(original, {
          apply(fn, receiver, args) {
            const t = now();
            if (!firstSql) firstSql = t;
          const saving = args[1]?.[0] === "save";
            const result = Reflect.apply(fn, receiver, args);
            if (saving) { dispatch = now() - t; sample(); }
            if (result instanceof Promise) result.then(() => {
              const end = now();
              if (saving) save = end - t - dispatch;
              else if (!buildEnd) {
                reads++;
                if (!boardEnd) { boardSql += end - t; lastSql = end; }
                else { detailSql += end - t; lastRead = end; }
              }
            }, () => { });
            return result;
          }
        });
        boardStart = now();
      },
      afterBoard: async () => { boardEnd = now(); sample(); },
      onReconcileMs: ms => { reconcile += ms; buildEnd = now(); },
      afterInsert: async () => { restore?.(); sample(); }
    });
    if (status !== "complete" || !lastRead || !save || buildEnd <= lastRead) throw Error("incomplete capture");
    sample();
    const used = process.cpuUsage(cpu), total = now() - start;
    return {
      total, cpuMs: (used.system + used.user) / 1000, reads, board: boardEnd - boardStart,
      boardReadWindow: lastSql-firstSql, boardSql, detailSql, build: buildEnd - lastRead - reconcile, reconcile, dispatch, save,
      rssBefore: before.rss, rssPeak: peak, rssDelta: peak - before.rss, heapDelta: heap - before.heapUsed,
      lifetimePeak: process.resourceUsage().maxRSS * 1024
    };
  } finally {
    restore?.();
    clearInterval(timer);
  }
}
export type Measurement = Awaited<ReturnType<typeof measure>>;
