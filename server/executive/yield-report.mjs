// Offline only. Incomplete logs fail, an unmet performance target exits with 2.
import {readFileSync} from "node:fs";
import {join} from "node:path";
import assert from "node:assert/strict";

const operations=["planning","availability","lookup","create","modify","cashRead","cashWrite"];
const profiles=[], comparisons=[], timings=[], controls=[];
function stats(values){
  if(!values.length) return {n:0};
  assert.ok(values.every(x=>Number.isFinite(x) && x>=0));
  const sorted=[...values].sort((a,b)=>a-b);
  const q=p=>sorted[Math.ceil(sorted.length*p)-1];
  return {n:values.length,p50:q(.5),p95:q(.95),max:q(1)};
}
for(const rooms of [24,72,150]){
  const log=readFileSync(join(process.argv[2],rooms+".log"),"utf8");
  assert.match(log,/ℹ pass 1\b/);
  assert.match(log,/ℹ fail 0\b/);
  const events=log.split("\n").filter(l=>l.startsWith("QUIET ")).map(l=>JSON.parse(l.slice(6)));
  assert.ok(events.every(e=>e.rooms===rooms));
  const select=name=>events.filter(e=>e.event===name);
  const [env]=select("start");
  assert.ok(env.hz>0);
  assert.equal(select("verified")[0].rounds,2);
  assert.deepEqual(select("matched").map(e=>e.i),Array.from({length:14},(_,i)=>i));
  assert.deepEqual(select("restart").map(e=>e.status),["duplicate","gap"]);
  assert.deepEqual(select("case").map(e=>e.worker.result.status),["complete","complete","complete","complete","complete","gap","gap"]);
  assert.equal(select("window").length,48);
  assert.equal(select("journal").length,12);
  controls.push({rooms,env,pairs:14,briefCancelled:select("case").find(e=>e.kind==="brief").worker.result.cancellations,
    prior:select("window").filter(e=>e.mode!=="late" && e.state==="capture").map(e=>({
      variant:e.mode,i:e.i,status:e.worker.result.status,deferrals:e.worker.result.deferrals
    }))});
  for(const variant of ["reference","trial"]){
    const group=select("window").filter(e=>e.mode==="late" && e.variant===variant);
    const runs=group.filter(e=>e.state==="capture");
    assert.deepEqual(runs.map(e=>e.i),[3,4,5,6,7,8]);
    for(const run of runs){
      const {i,lanes,worker,begin}=run;
      const journal=select("journal").find(e=>e.variant===variant && e.i===i).attempts;
      assert.equal(worker.result.status,"complete");
      assert.equal(journal.length,worker.traces.length);
      assert.equal(journal.length,worker.result.cancellations+1);
      assert.equal(journal.at(-1).status,"complete");
      const {detected,stopped,released,source}=worker.traces[0];
      const row={rooms,variant,i,lanes,wall:worker.wall,totalCpu:worker.cpu,source:source??"miss"};
      if(detected){
        assert.equal(journal[0].reason,"activity:DETECTED");
        assert.ok(begin>0 && begin<=detected.ms && detected.ms<=stopped.ms && stopped.ms<=released.ms);
        Object.assign(row,{
          detection:detected.ms-begin,stop:stopped.ms-begin,release:released.ms-begin,
          reaction:stopped.ms-detected.ms,rollbackAndJournal:released.ms-stopped.ms,
          mainCpuAfterSignal:(released.ticks-detected.ticks)*1000/env.hz,
          processCpuAfterSignal:released.cpu-detected.cpu
        });
      } else assert.equal(journal.length,1);
      timings.push(row);
    }
    for(const lanes of [1,2]){
      for(const op of operations){
        const collect=state=>{
          const rows=group.filter(r=>r.lanes===lanes && r.state===state);
          assert.deepEqual(rows.map(r=>r.i),runs.filter(r=>r.lanes===lanes).map(r=>r.i));
          assert.equal(rows.length,3);
          return stats(rows.flatMap(r=>{
            assert.equal(r.results.length,lanes);
            return r.results.flatMap(l=>l.samples[op]);
          }));
        };
        const control=collect("control"),repeat=collect("repeat"),active=collect("capture");
        assert.ok(control.p95>0 && repeat.p95>0 && active.p95>0);
        const delta=100*(active.p95/control.p95-1),drift=100*(repeat.p95/control.p95-1);
        comparisons.push({rooms,variant,lanes,op,control,repeat,active,delta,drift,miss:delta>=5});
      }
    }
    const rows=timings.filter(r=>r.rooms===rooms && r.variant===variant);
    const ops=comparisons.filter(r=>r.rooms===rooms && r.variant===variant);
    const profile={rooms,variant,missedBursts:rows.filter(r=>r.source==="miss").length,
      overTarget:ops.filter(r=>r.miss).length,variableControls:ops.filter(r=>Math.abs(r.drift)>=5).length};
    for(const key of ["detection","stop","release","reaction","rollbackAndJournal","mainCpuAfterSignal",
      "processCpuAfterSignal","wall","totalCpu"]){
      profile[key]=stats(rows.flatMap(r=>r[key]===undefined?[]:[r[key]]));
    }
    profiles.push(profile);
  }
}
const miss=profiles.some(p=>p.variant==="trial" && (p.overTarget || p.missedBursts));
console.log(JSON.stringify({verdict:miss?"NO APTO":"OBJETIVO MEDIDO, SIN AUTORIZACIÓN",
  profiles,controls,timings,comparisons},null,2));
if(miss) process.exitCode=2;
