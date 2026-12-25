import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type pg from "pg";
import { sql } from "drizzle-orm";
import { executiveIdentity, type Context } from "./base";
import { requireFixture, verifyCapture } from "./capture-schema";
import { readRevenueV1 } from "./capture-revenue";
import { civil, slots, slotFor, type Schedule, type Slot } from "./capture-clock";

type Client = pg.PoolClient;
export interface Lab {
  context:Context; enabled:boolean; schedule:Schedule; currency:string; horizon:number;
  maxAttempts:number; totalMs:number; queryMs:number; lockMs:number;
}
export type Faults = {
  trialBoard?:typeof import("../revenue/metrics").computeRevenueBoard;
  onReconcileMs?:(ms:number)=>void;
  afterBoard?:()=>Promise<void>; beforeRead?:(db:Client)=>Promise<void>;
  afterInsert?:()=>Promise<void>; afterCommit?:()=>Promise<void>;
};
// Only fixed identifiers may leave the worker. Never emit SQL, exception text or payloads.
const reasons = new Map([
  ["activity detected","activity:DETECTED"], ["activity deadline","activity:DEADLINE"],
  ["Revenue civil date","calendar:REVENUE_CIVIL_DATE"], ["window","calendar:WINDOW"],
  ["start","calendar:START"], ["schedule","calendar:SCHEDULE"], ["cut","calendar:CUT"],
  ["unknown currency","valuation:MISSING_CURRENCY"], ["currency","valuation:INVALID_CURRENCY"],
  ["price","valuation:PRICE"], ["ambiguous group","valuation:AMBIGUOUS_GROUP"],
  ["reconciliation","reconcile:MISMATCH"], ["inventory","revenue:INVENTORY"],
  ["horizon","revenue:HORIZON"], ["capture deadline","capture:DEADLINE"],
  ["capture denied","authorization:DENIED"], ["continuity","authorization:CONTINUITY"],
  ["transaction context","capture:CONTEXT"], ["limits","configuration:LIMITS"],
]);
const stages=["configuration","calendar","journal","capture","authorization","revenue","save","commit"] as const;
type Progress={stage:typeof stages[number]; reason?:string};
const allowed=new Set(reasons.values());
for(const stage of stages) {
  for(const code of ["25P04","57014","55P03","40001","42501","22012","23505","55000","08006","57P01","CANCELLED","UNEXPECTED"])
    allowed.add(stage+":"+code);
}
function diagnostic(error:unknown, stage:Progress["stage"]) {
  const known=error instanceof Error && reasons.get(error.message);
  if(known) return known;
  if(stage==="calendar" && error instanceof RangeError) return "calendar:SCHEDULE";
  const code=error instanceof Error && error.name==="AbortError" ? "CANCELLED" : (error as {code?:unknown})?.code;
  const reason=stage+":"+(typeof code==="string"?code:"UNEXPECTED");
  return allowed.has(reason)?reason:stage+":UNEXPECTED";
}

function bounds(lab:Lab) {
  requireFixture(process.env.DATABASE_URL,true);
  if(lab.context.environment!=="synthetic") throw Error("lab only");
  if(!/^[A-Z]{3}$/.test(lab.currency)) throw Error("currency");
  for(const [n,max] of [[lab.horizon,400],[lab.maxAttempts,3],[lab.totalMs,30000],
      [lab.queryMs,lab.totalMs],[lab.lockMs,lab.queryMs]]) {
    if(!Number.isInteger(n)||n<1||n>max) throw Error("limits");
  }
}
async function access(client:Client,lab:Lab) {
  const {id,enabled}=await executiveIdentity(client,lab.context);
  await verifyCapture(client,id.kind==="xenia");
  const grant=await client.query(`SELECT 1 FROM public.executive_capture_access
    WHERE principal=session_user AND allowed AND session_user='executive_lab_worker'
    AND origin=(SELECT oid FROM pg_database WHERE datname=current_database()) AND inet_server_addr() IS NULL`);
  if (!lab.enabled || !enabled || !grant.rowCount) throw Error("capture denied");
  return id;
}
async function limits(client:Client,lab:Lab) {
  // PostgreSQL 17 also bounds the whole transaction, including idle periods.
  await client.query(`SET LOCAL search_path=pg_catalog,public;
    SET LOCAL statement_timeout=${lab.queryMs}; SET LOCAL lock_timeout=${lab.lockMs};
    SET LOCAL transaction_timeout=${lab.totalMs}`);
}
async function journal<T>(pool:pg.Pool,lab:Lab,run:(c:Client)=>Promise<T>) {
  const client=await pool.connect();
  // A server timeout while awaiting JS is delivered through error events.
  // Keep the first SQLSTATE even if the socket then emits a generic close.
  let lost:Error|undefined;
  const disconnect=(error:Error)=>{lost??=error;};
  client.on("error",disconnect);
  let broken=false;
  try {
    await client.query("BEGIN");
    await limits(client,lab);
    const value=await run(client);
    if(lost) throw lost;
    await client.query("COMMIT");
    return value;
  } catch(error) {
    if(!lost) {
      try { await client.query("ROLLBACK"); } catch { broken=true; }
    }
    throw lost??error;
  } finally {
    client.off("error",disconnect);
    client.release(broken || !!lost);
  }
}
async function record(c:Client,lab:Lab,slot:Slot,id:string,action:string,reason:string|null=null,photo?:unknown) {
  await c.query("SELECT public.executive_record($1,$2,$3,$4,$5,$6,$7)",
    [action,id,lab.context.dataset,slot.cut,slot.scheduled,reason,photo??null]);
}

async function start(pool:pg.Pool,lab:Lab,slot:Slot,id:string,progress:Progress,gapReason?:GapReason) {
  return journal(pool,lab,async c=>{
    await access(c,lab);
    const key=[lab.context.dataset,slot.cut];
    const claim=await c.query("SELECT pg_try_advisory_xact_lock(hashtextextended($1,23)) ok",[key.join("/")]);
    if(!claim.rows[0].ok) return "busy";
    const rows=(await c.query(`SELECT a.id,status,a.reason,p.attempt IS NOT NULL AS saved,
        clock_timestamp()-started>interval '35 seconds' AS stale
      FROM public.executive_attempts a LEFT JOIN public.executive_photos p ON p.attempt=a.id
      WHERE a.dataset=$1 AND a.cut=$2 ORDER BY a.started DESC,a.id`,key)).rows;
    for(const r of rows) if(r.status==="running" && (r.saved||r.stale))
      await record(c,lab,slot,r.id,r.saved?"complete":"interrupted","restart");
    if(rows.some(r=>r.saved)) return "duplicate";
    if(rows.some(r=>r.status==="gap")) return "gap";
    if(rows.some(r=>r.status==="running"&&!r.stale)) return "busy";
    if(slot.state==="gap") {
      await record(c,lab,slot,id,"gap",gapReason ?? (slot.scheduled?"expired":"skipped minute"));
      return "gap";
    }
    if(rows.filter(r=>r.status!=="busy").length>=lab.maxAttempts) {
      const last=rows.find(r=>r.status==="failed" || r.status==="interrupted" || r.stale);
      progress.reason=last?.status==="failed" && allowed.has(last.reason) ? last.reason :
        last?.status==="failed" ? "capture:UNEXPECTED" : "capture:INTERRUPTED";
      return "exhausted";
    }
    await record(c,lab,slot,id,"start");
    return "started";
  });
}

async function capture(lab:Lab,slot:Slot,id:string,progress:Progress,faults:Faults,signal?:AbortSignal) {
  const {db,pool,withRepeatableReadDatabaseTransaction}=await import("../db");
  // Drizzle owns the client. Match by backend PID instead of checking out another.
  const clients=new Map<number,Client>();
  const acquire=(c:Client)=>clients.set((c as Client & {processID:number}).processID,c);
  pool.on("acquire",acquire);
  // A transaction_timeout may arrive while JS is between queries. pg emits an
  // error in that case; rollback discards the terminated connection.
  let lost:Error|undefined, pinned:Client|undefined;
  const disconnect=(error:Error)=>{lost??=error;};
  const deadline=performance.now()+lab.totalMs;
  function guard() {
    signal?.throwIfAborted();
    if(lost) throw lost;
    if(!lab.enabled || performance.now()>deadline) throw Error("capture deadline");
  }
  try {
    return await withRepeatableReadDatabaseTransaction(async()=>{
      const {rows:[pin]}=await db.execute(sql`SELECT pg_backend_pid() AS pid,
        current_setting('transaction_isolation') isolation, clock_timestamp() AS observed`);
      const c=clients.get(Number(pin.pid));
      if(!c || pin.isolation!=="repeatable read") throw Error("transaction context");
      pinned=c;
      c.on("error",disconnect);
      await limits(c,lab);
      const key=lab.context.dataset+"/"+slot.cut;
      if (!(await c.query("SELECT pg_try_advisory_xact_lock(hashtextextended($1,24)) ok",[key])).rows[0].ok)
        return "busy";
      progress.stage="authorization";
      const identity=await access(c,lab);
      const existing=await c.query("SELECT FROM public.executive_photos WHERE dataset=$1 AND cut=$2",
        [identity.dataset,slot.cut]);
      if(existing.rowCount) return "duplicate";
      const observed=new Date();
      if(slotFor(lab.schedule,slot.cut,observed).state!=="due") throw Error("window");
      guard();
      progress.stage="revenue";
      await faults.beforeRead?.(c);
      guard();
      const days=await readRevenueV1(c,slot.cut,lab.horizon,lab.currency,guard,faults.afterBoard,faults.onReconcileMs,faults.trialBoard);
      const photo={label:"HISTORIA SINTÉTICA DE LABORATORIO",identity,version:1,
        classification:"provisional-v1",valuation:"revenue-v1",categoryBasis:"physical room",
        scheduled:slot.scheduled,observed:observed.toISOString(),databaseObserved:pin.observed,
        zone:lab.schedule.zone,horizon:lab.horizon,defaultCurrency:lab.currency,days};
      guard();
      progress.stage="authorization";
      if (civil(lab.schedule.zone,new Date())!==slot.cut ||
          (await access(c,lab)).dataset!==identity.dataset) throw Error("continuity");
      guard();
      progress.stage="save";
      await record(c,lab,slot,id,"save",null,photo);
      await faults.afterInsert?.();
      guard();
      progress.stage="commit";
      return "complete";
    });
  } catch(error) { throw lost??error; }
  finally { pinned?.off("error",disconnect); pool.off("acquire",acquire); }
}

export async function tick(lab:Lab,faults:Faults={},signal?:AbortSignal) {
  return execute(lab,{stage:"configuration"},faults,signal);
}

type GapReason = "activity:NO_QUIET_WINDOW" | "activity:INTERRUPTED" | "activity:EXPIRED";
type Decision = { slot:Slot; gapReason?:GapReason; deferred:boolean };
async function execute(lab:Lab,progress:Progress,faults:Faults,signal?:AbortSignal,decision?:Decision) {
  if(!lab.enabled) return "off";
  bounds(lab);
  const {pool}=await import("../db");
  if(pool.options.connectionString!==process.env.DATABASE_URL) throw Error("lab pool mismatch");
  let result="early";
  progress.stage="calendar";
  const due=decision?[decision.slot]:slots(lab.schedule,new Date());
  // A restart may cross several dates. Never scan or open a transaction per
  // historical day already settled. Running attempts still require reconciliation.
  progress.stage="journal";
  const settled=new Set<string>();
  if(due.length>1) await journal(pool,lab,async c=>{
    await access(c,lab);
    const {rows}=await c.query(`SELECT cut::text FROM public.executive_attempts
      WHERE dataset=$1 AND cut BETWEEN $2 AND $3 GROUP BY cut
      HAVING bool_or(status IN ('complete','gap')) AND NOT bool_or(status='running')`,
      [lab.context.dataset,due[0].cut,due[due.length-1].cut]);
    for(const row of rows) settled.add(row.cut);
  });
  for(const slot of due) {
    if(slot.state==="gap" && settled.has(slot.cut)) continue;
    if(slot.state==="early") continue;
    signal?.throwIfAborted();
    const id=randomUUID();
    progress.stage="journal";
    const state=await start(pool,lab,slot,id,progress,decision?.gapReason);
    if(state!=="started") { result=state; continue; }
    try {
      progress.stage="capture";
      result=await capture(lab,slot,id,progress,faults,signal);
    } catch(e) {
      const reason=diagnostic(e,progress.stage);
      progress.stage="journal";
      // A fresh transaction also resolves a lost commit response / unique conflict.
      result=await journal(pool,lab,async c=>{
        const saved=(await c.query("SELECT attempt FROM public.executive_photos WHERE dataset=$1 AND cut=$2",
          [lab.context.dataset,slot.cut])).rows[0];
        const status=saved?(saved.attempt===id?"complete":"duplicate"):"failed";
        await record(c,lab,slot,id,status,reason);
        return status;
      });
      if(result==="failed") { progress.reason=reason; throw e; }
      continue;
    }
    if(result==="complete") await faults.afterCommit?.();
    progress.stage="journal";
    await journal(pool,lab,c=>record(c,lab,slot,id,result,
      result==="complete" && decision?.deferred ? "activity:DEFERRED" : null));
  }
  return result;
}

// Explicit, cancellable lab loop. No registration on import or on PMS startup.
export function runLab(lab:Lab,report:(status:string,reason?:string)=>void,intervalMs=60000) {
  if(!lab.enabled) return ()=>{};
  bounds(lab);
  if(!Number.isInteger(intervalMs)||intervalMs<100||intervalMs>3600000) throw Error("interval");
  const abort=new AbortController();
  let timer:ReturnType<typeof setTimeout>;
  const poll=async()=>{
    if(!lab.enabled||abort.signal.aborted) return;
    const progress:Progress={stage:"configuration"};
    try { report(await execute(lab,progress,{},abort.signal),progress.reason); }
    catch (e) {
      const reason=progress.reason??diagnostic(e,progress.stage);
      if (reason==="authorization:DENIED") { report("disabled",reason); return; }
      report("error",reason);
    }
    if(!abort.signal.aborted && lab.enabled) timer=setTimeout(poll,intervalMs);
  };
  timer=setTimeout(poll,0);
  return ()=>{abort.abort();clearTimeout(timer);};
}

// Internal 2C.4 entry points. Reuse the same identity, lock, journal and retry
// checks. A deferred call cannot roll forward into a different business day.
export async function activityAccess(lab: Lab) {
  bounds(lab);
  const {pool} = await import("../db");
  if (pool.options.connectionString !== process.env.DATABASE_URL) throw Error("lab pool mismatch");
  return journal(pool, lab, async c => {
    await access(c, lab);
    return pool;
  });
}
export async function activityTick(lab: Lab, cut: string, deferred: boolean, faults: Faults,
  gapReason?: GapReason) {
  const slot = slotFor(lab.schedule, cut, new Date());
  if (slot.state === "early" || cut < lab.schedule.start) throw Error("window");
  if (gapReason) slot.state = "gap";
  return execute(lab, {stage:"configuration"}, faults, undefined, {slot, deferred, gapReason});
}
