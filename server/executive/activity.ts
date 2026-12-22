// Explicit lab operation for one scheduled cut. No registration or timer on import.
import type pg from "pg";
import { performance } from "node:perf_hooks";
import { setTimeout as pause } from "node:timers/promises";
import { activityAccess, activityTick, type Lab } from "./capture";
import { civil, slotFor } from "./capture-clock";

export interface Policy {
  intervalMs: number;
  quietMs: number;
  maxWaitMs: number;
}
export interface Observation {
  phase: "busy" | "reading" | "savedPendingCommit" | "yield";
  at: string;
}

// Both granted and waiting relation locks count. Never read query text, guest
// records or other databases. Workers are excluded by backend PID, not username.
const activitySQL = `SELECT EXISTS (
  SELECT FROM pg_catalog.pg_locks l
  JOIN pg_catalog.pg_class c ON c.oid=l.relation
  WHERE l.database=(SELECT oid FROM pg_catalog.pg_database WHERE datname=current_database())
    AND l.pid IS DISTINCT FROM pg_backend_pid()
    AND l.pid IS DISTINCT FROM $1::int
    AND c.relnamespace='public'::regnamespace AND c.relkind IN ('r','p')
    AND left(c.relname,10)<>'executive_'
) AS busy`;

export async function quietCapture(lab:Lab, policy:Policy,
  notify:(event:Observation)=>void=()=>{}) {
  if (!lab.enabled) return {status:"off" as const};
  const {intervalMs,quietMs,maxWaitMs}=policy;
  if (![intervalMs,quietMs,maxWaitMs].every(Number.isSafeInteger) ||
    intervalMs<20 || intervalMs>1000 || quietMs<2*intervalMs ||
    maxWaitMs<=quietMs || maxWaitMs>lab.schedule.windowMinutes*60000) throw Error("activity policy");
  const started=performance.now();
  const cut=civil(lab.schedule.zone,new Date());
  const slot=slotFor(lab.schedule,cut,new Date());
  if (cut<lab.schedule.start || slot.state==="early") return {status:"early" as const};
  const scheduled=slot.scheduled;
  const budget=scheduled ? Date.parse(scheduled)+maxWaitMs-Date.now() : 0;
  const expires=started+budget;
  const expired=()=>performance.now()>=expires || !scheduled ||
    Date.now()>=Date.parse(scheduled)+maxWaitMs || civil(lab.schedule.zone,new Date())!==cut;
  const pool=await activityAccess(lab);
  let polls=0, busyPolls=0, deferrals=0, cancellations=0, attempts=0, probeMs=0;
  let maxProbeMs=0, quietSince:number|undefined, previousBusy=false;
  const event=(phase:Observation["phase"])=>notify({phase,at:new Date().toISOString()});
  const finish=(status:string)=>({cut,scheduled,status,polls,busyPolls,deferrals,cancellations,attempts,
    probeMs,maxProbeMs,elapsedMs:performance.now()-started,finished:new Date().toISOString()});
  async function sample(client:pg.PoolClient,exclude:number|null=null) {
    const t=performance.now();
    const {rows:[row]}=await client.query(activitySQL,[exclude]);
    const ms=performance.now()-t;
    polls++; probeMs+=ms; maxProbeMs=Math.max(maxProbeMs,ms);
    if (row.busy) busyPolls++;
    return row.busy as boolean;
  }
  // A single read-only observer session, never a long-lived transaction.
  const observer=await pool.connect();
  let lost=false;
  const disconnect=()=>{lost=true;};
  observer.on("error",disconnect);
  try {
    await observer.query("SET default_transaction_read_only=on; SET statement_timeout='500ms'");
    while (!expired() && attempts<lab.maxAttempts) {
      if (!lab.enabled) return finish("off");
      if (lost) throw Error("activity observer lost");
      const busy=await sample(observer);
      const now=performance.now();
      if (busy) {
        if (!previousBusy) {deferrals++;event("busy");}
        quietSince=undefined;
      } else quietSince ??= now;
      previousBusy=busy;
      if (quietSince===undefined || now-quietSince<quietMs) {
        await pause(Math.max(0,Math.min(intervalMs,expires-now)));
        continue;
      }
      if (expired()) break;
      attempts++;
      let pinned:pg.PoolClient|undefined;
      let stop=false, interrupted=false, failed=false;
      const wake=new AbortController();
      let watching:Promise<void>|undefined;
      const abortBusy=Error("activity detected"), abortDeadline=Error("activity deadline");
      const check=async()=>{
        if (failed || lost) throw Error("activity observer lost");
        if (expired()) throw abortDeadline;
        if (interrupted) throw abortBusy;
        const busy=await sample(pinned!);
        if (failed || lost) throw Error("activity observer lost");
        if (busy || interrupted) throw abortBusy;
        if (expired()) throw abortDeadline;
      };
      try {
        const status=await activityTick(lab,cut,deferrals>0 || cancellations>0,{
          beforeRead:async c=>{
            pinned=c;
            await check();
            const pid=(c as pg.PoolClient & {processID:number}).processID;
            event("reading");
            watching=(async()=>{
              while (!stop) {
                await pause(intervalMs,undefined,{signal:wake.signal}).catch(()=>{});
                if (stop) break;
                if (await sample(observer,pid)) {interrupted=true;break;}
              }
            })().catch(()=>{failed=true;});
          },
          afterBoard:check,
          afterInsert:async()=>{
            event("savedPendingCommit");
            stop=true;wake.abort();
            await watching;
            await check();
          }
        });
        if (status==="exhausted") return finish(await activityTick(lab,cut,false,{},"activity:INTERRUPTED"));
        return finish(status);
      } catch(error) {
        if (error!==abortBusy && error!==abortDeadline) throw error;
        cancellations++; event("yield");
        quietSince=undefined;
        if (error===abortDeadline) break;
      } finally {stop=true;wake.abort();await watching;}
    }
    const reason=cancellations ? "activity:INTERRUPTED" :
      busyPolls ? "activity:NO_QUIET_WINDOW" : "activity:EXPIRED";
    return finish(await activityTick(lab,cut,false,{},reason));
  } finally {
    observer.off("error",disconnect);
    observer.release(true); // discard session-local read-only defaults, even on cancellation
  }
}
