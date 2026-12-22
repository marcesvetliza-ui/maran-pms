// Offline evaluator. Exit 1 for incomplete evidence, 2 for a performance miss.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const operations=["planning","availability","lookup","create","modify","cashRead","cashWrite"];
const modes=["reference","trial","late"];
const pct=(vs,p)=>{
  assert.ok(vs.length && vs.every(v=>Number.isFinite(v)&&v>=0));
  return [...vs].sort((a,b)=>a-b)[Math.ceil(p*vs.length)-1];
};
const summary=vs=>({n:vs.length,p50:pct(vs,.5),p95:pct(vs,.95),p99:pct(vs,.99),max:Math.max(...vs)});
const profiles=[], comparisons=[];
for(const rooms of [24,72,150]){
  const text=readFileSync(join(process.argv[2],rooms+".log"),"utf8");
  assert.match(text,/ℹ pass 1\b/);
  assert.match(text,/ℹ fail 0\b/);
  const events=text.split("\n").filter(l=>l.startsWith("QUIET ")).map(l=>JSON.parse(l.slice(6)));
  assert.ok(events.every(e=>e.rooms===rooms));
  const select=event=>events.filter(e=>e.event===event);
  assert.equal(select("verified")[0].rounds,12);
  const windows=select("window"), matches=select("matched"), cases=select("case");
  assert.equal(windows.length,90);
  assert.equal(matches.length,24);
  assert.equal(new Set(matches.map(e=>e.i)).size,24);
  assert.equal(cases.length,7);
  assert.deepEqual(select("restart").map(e=>e.status),["duplicate","gap"]);
  assert.deepEqual(cases.map(c=>c.kind),["before","intermittent","reservation","cash","brief","limit","continuous"]);
  assert.deepEqual(cases.map(c=>c.worker.result.status),Array(5).fill("complete").concat("gap","gap"));
  const profile={rooms,environment:select("start")[0],pairs:matches.length,dates:400*matches.length,
    cases:cases.map(c=>({kind:c.kind,rows:c.rows,...c.worker.result})),modes:{}};
  profiles.push(profile);
  for(const mode of modes){
    const group=windows.filter(w=>w.mode===mode);
    const runs=group.filter(w=>w.state==="capture");
    const expected=mode==="late"?6:12;
    assert.equal(runs.length,expected);
    assert.equal(new Set(runs.map(r=>r.i)).size,expected);
    const keys=runs.map(w=>w.i).sort((a,b)=>a-b);
    assert.deepEqual(keys,Array.from({length:expected},(_,i)=>i+(mode==="late"?13:1)));
    const workers=runs.map(r=>r.worker);
    assert.ok(workers.every(w=>w.result.status==="complete"));
    const metric={completed:runs.length,wallMs:summary(workers.map(w=>w.wall)),
      cpuMs:summary(workers.map(w=>w.cpu)),rssBytesAtEnd:summary(workers.map(w=>w.rss))};
    metric.parentTimerLagMs={};
    for(const state of ["control","repeat","capture"]){
      const delays=group.filter(w=>w.state===state).map(w=>Math.max(...w.results.map(r=>r.lag)));
      metric.parentTimerLagMs[state]=summary(delays);
    }
    profile.modes[mode]=metric;
    if(mode!=="reference"){
      const stats=workers.map(w=>w.result);
      const polls=stats.reduce((n,w)=>n+w.polls,0);
      const probeMs=stats.reduce((n,w)=>n+w.probeMs,0);
      Object.assign(metric,{polls,probeMs,meanProbeMs:probeMs/polls,
        maxProbeMs:Math.max(...stats.map(w=>w.maxProbeMs)),
        deferredCuts:stats.filter(w=>w.deferrals>0).length,
        deferrals:stats.reduce((n,w)=>n+w.deferrals,0),
        cancellations:stats.reduce((n,w)=>n+w.cancellations,0),
        cancelledCuts:stats.filter(w=>w.cancellations>0).length,
        delayMs:summary(runs.map(r=>matches.find(m=>m.i===r.i).delay))});
    }
    for(const lanes of [1,2]){
      const pairs=runs.filter(w=>w.lanes===lanes);
      assert.equal(pairs.length,expected/2);
      const scopes=mode==="late"?["burst"]:["whole","during"];
      for(const scope of scopes) for(const op of operations){
        function collect(state){
          const durations=pairs.flatMap(run=>{
            const rows=group.filter(w=>w.i===run.i && w.state===state && w.lanes===lanes);
            assert.equal(rows.length,1);
            const [row]=rows;
            assert.equal(row.results.length,lanes);
            return row.results.flatMap((lane,index)=>{
              const samples=lane.samples[op];
              if(scope!=="during") return samples;
              const stamps=row.starts[index][op];
              assert.equal(stamps.length,samples.length);
              return samples.filter((_,j)=>stamps[j]>=0 && stamps[j]<run.worker.wall);
            });
          });
          return summary(durations);
        }
        const control=collect("control"), repeat=collect("repeat"), active=collect("capture");
        const delta=100*(active.p95/control.p95-1), drift=100*(repeat.p95/control.p95-1);
        comparisons.push({rooms,mode,lanes,scope,op,control,repeat,active,delta,drift,miss:delta>=5});
      }
    }
  }
}
const counts=[];
for(const mode of modes) for(const scope of mode==="late"?["burst"]:["whole","during"]){
  const rows=comparisons.filter(c=>c.mode===mode && c.scope===scope);
  counts.push({mode,scope,n:rows.length,miss:rows.filter(c=>c.miss).length,
    unstable:rows.filter(c=>Math.abs(c.drift)>=5).length});
}
const miss=comparisons.some(c=>c.mode!=="reference" && c.miss);
console.log(JSON.stringify({verdict:miss?"NO APTO":"OBJETIVO MEDIDO, SIN AUTORIZACIÓN",counts,profiles,comparisons},null,2));
if(miss) process.exitCode=2;
