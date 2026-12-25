// One synthetic worker. Commands are serial, without an automatic scheduler.
import type { Trace } from "./watch.fixture";
import { mock } from "node:test";
import assert from "node:assert/strict";
import { requireFixture } from "./capture-schema";
import { dateAt, type Job } from "./performance.fixture";
import { quietCapture, type Policy } from "./activity";
import { tick, type Lab } from "./capture";

export type Request = { job: Job; action: "immediate" | "quiet" | "deny"; policy: Policy; offset: number };
async function main() {
  requireFixture(process.env.DATABASE_URL, true);
  const { pool } = await import("../db");
  mock.timers.enable({ apis: ["Date"], now: Date.parse(dateAt(0)+"T07:30Z") });
  let busy=false;
  process.on("message", async (request: Request | "stop") => {
    assert.ok(!busy);
    if(request==="stop") {
      await pool.end(); mock.timers.reset(); process.disconnect(); return;
    }
    busy=true;
    const {job,action,policy,offset}=request;
    const cut=dateAt(job.index);
    const base=Date.parse(cut+"T07:30Z")+offset;
    const began=performance.now(), cpu=process.cpuUsage();
    const sync=()=>mock.timers.setTime(base+Math.floor(performance.now()-began));
    sync();
    const timer=setInterval(sync,5);
    const lab:Lab={...job.lab,schedule:{...job.lab.schedule,start:cut},context:{
      ...job.lab.context,authorizeInstance:async x=>x.oid===job.origin.oid && x.runtime===job.origin.runtime
    }};
    try {
      let result;
      const traces:Trace[]=[];
      const experiment=process.env.EXECUTIVE_WATCH ? {
        separate:process.env.EXECUTIVE_WATCH==="thread", traces
      }:undefined;
      if(action==="deny") {
        await assert.rejects(quietCapture(lab,policy,event=>process.send!({event}),experiment),/capture denied|Continuidad no autorizada|mantenimiento/i);
        result={status:"denied"};
      } else if(action==="immediate") result={status:await tick(lab)};
      else result=await quietCapture(lab,policy,event=>process.send!({event}),experiment);
      const usage=process.cpuUsage(cpu);
      assert.equal(pool.waitingCount,0);
      assert.equal(pool.totalCount,pool.idleCount);
      process.send!({result,traces:experiment?.traces,wall:performance.now()-began,cpu:(usage.user+usage.system)/1000,
        rss:process.memoryUsage().rss});
    } finally {clearInterval(timer);busy=false;}
  });
  process.send!({ready:true});
}
if(process.send && process.env.EXECUTIVE_ACTIVITY_LAB==="1") void main();
