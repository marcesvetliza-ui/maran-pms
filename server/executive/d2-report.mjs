// Offline paired analysis. Exit 1 on incomplete data, 2 on any miss, 3 otherwise.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const log=readFileSync(process.argv[2],"utf8");
assert.match(log,/ℹ pass 1\b/);
assert.match(log,/ℹ fail 0\b/);
const events=log.split("\n").filter(l=>/^D[12] /.test(l)).map(l=>JSON.parse(l.slice(3)));
const one=a=>{assert.equal(a.length,1);return a[0];};
const env=one(events.filter(x=>x.event==="environment"));
assert.equal(env.clusters,2);
const quant=(v,q)=>v.slice().sort((a,b)=>a-b)[Math.ceil(v.length*q)-1];
function stats(v){
  assert.ok(v.length && v.every(x=>Number.isFinite(x)&&x>=0));
  return {n:v.length,p50:quant(v,.5),p95:quant(v,.95),p99:quant(v,.99),max:Math.max(...v)};
}
const pct=(a,b)=>100*(a/b-1);
const phases=["extract","transfer","write","calc"],states=["control",...phases,"repeat"];
const ops=["planning","availability","lookup","create","modify","cashRead","cashWrite"];
const comparisons=[],profiles=[];
for(const rooms of [66,150,300]){
  const rows=name=>events.filter(e=>e.rooms===rooms && e.event===name);
  const start=one(rows("begin")),end=one(rows("end"));
  assert.equal(end.rounds,48);
  assert.equal(end.tables,13);
  assert.deepEqual(end.counts,{inputs:51,outputs:51,completed:51});
  assert.deepEqual(rows("match").map(e=>e.i??0),[0,3,27,50]);
  assert.ok(rows("match").every(e=>e.dates===400));
  const raw=rows("window");
  assert.equal(raw.length,50*6);
  for(let i=1;i<=50;i++){
    const block=raw.filter(e=>e.i===i);
    assert.deepEqual(block.slice(1,-1).map(e=>e.state),phases);
    for(const key of states){
      const r=one(block.filter(e=>e.state===key));
      assert.equal(r.lanes,r.results.length);
      if(i>2){
        assert.equal(r.lanes,1+(i-3)%2);
        assert.equal(r.late,(i-3)%4>=2);
      }
      for(const lane of r.results) for(const op of ops){
        assert.ok(lane.samples[op].length>0 && lane.samples[op].length===lane.marks[op].length);
      }
      if(phases.includes(key)){
        assert.equal(r.worker.phase,key);
        assert.equal(r.worker.backend.cpus,key==="extract"?"0-1":"2-3");
        assert.ok(r.worker.begin>=r.trigger && r.worker.end>r.worker.begin);
      } else assert.ok(!r.worker);
    }
    assert.equal(block[2].worker.bytes,block[3].worker.bytes);
  }
  const windows=raw.filter(e=>e.i>=3);
  const resource={};
  for(const state of states){
    const group=windows.filter(e=>e.state===state);
    const measure=f=>stats(group.map(f));
    const sum=(v,key)=>v.reduce((n,a)=>n+a[key],0);
    const pms={cpuMs:measure(e=>e.pms.cpuMs),rssKiB:measure(e=>e.pms.rssKiB),
      lagMs:measure(e=>Math.max(...e.results.map(l=>l.lag))),
      cyclesPerSec:measure(e=>e.results.reduce((n,l)=>n+1000*l.samples.planning.length/l.ms,0)),
      throttleUs:measure(e=>e.throttleUs),
      pgCpuMs:measure(e=>sum(e.pms.backends,"ticks")*1000/env.hz),
      pgWriteBytes:measure(e=>sum(e.pms.backends,"writeBytes")),pgReadBytes:measure(e=>sum(e.pms.backends,"readBytes"))};
    resource[state]={pms};
    if(phases.includes(state)){
      const values=group.map(r=>r.worker);
      const keys=["ms","cpuMs","rssKiB","readBytes","writeBytes",...({
        extract:["sourceWindowMs","connectedMs","extractMs"],transfer:["encodeMs","roundTripMs","bytes"],
        write:["preserveMs","bytes"],calc:["hydrateMs","engineMs","resultBytes"]
      })[state]];
      const worker=Object.fromEntries(keys.map(k=>[k,stats(values.map(v=>v[k]))]));
      const backend=Object.fromEntries(["rssKiB","readBytes","writeBytes","rx","tx"].map(k=>[k,stats(values.map(v=>v.backend[k]))]));
      backend.cpuMs=stats(values.map(v=>1000*v.backend.ticks/env.hz));
      Object.assign(resource[state],{worker,backend});
    }
  }
  const machine={};
  for(const name of ["source","history"]){
    machine[name]=Object.fromEntries(["wal","blks_read","blks_hit","temp_bytes","deadlocks"].map(k=>
      [k,Number(end.machine[name][k])-Number(start.machine[name][k])]));
    assert.equal(machine[name].deadlocks,0);
  }
  profiles.push({rooms,resource,machine,bootMs:one(rows("boot")).readyMs,cpu:start.cpu,memory:start.memory});
  for(const late of [false,true]) for(const lanes of [1,2]) for(const op of ops){
    const group=windows.filter(e=>e.lanes===lanes && e.late===late);
    const chunks=state=>group.filter(e=>e.state===state).map(e=>e.results.flatMap(l=>l.samples[op]));
    const base=chunks("control"),control=stats(base.flat()),repeat=stats(chunks("repeat").flat());
    assert.equal(base.length,12);
    const drift=pct(repeat.p95,control.p95);
    let seed=13033;
    const draws=Array.from({length:1000},()=>base.map(()=>{seed=seed*16807%2147483647;return seed%base.length;}));
    function bootstrap(arr){
      // Multiset of whole windows. Rank selection on sorted samples with window weights.
      const sorted=arr.flatMap((v,i)=>v.map(x=>[x,i])).sort((a,b)=>a[0]-b[0]);
      return draws.map(draw=>{
        const weight=Array(base.length).fill(0);
        let size=0;
        for(const i of draw){weight[i]++;size+=arr[i].length;}
        let left=Math.ceil(size*.95);
        for(const [x,i] of sorted) if((left-=weight[i])<=0)return x;
        throw Error("missing p95");
      });
    }
    const denominator=bootstrap(base);
    for(const state of phases){
      const sample=chunks(state),active=stats(sample.flat()),delta=pct(active.p95,control.p95);
      const estimates=bootstrap(sample).map((x,i)=>pct(x,denominator[i]));
      const interval=[quant(estimates,.025),quant(estimates,.975)];
      let overlap=0,startedDuring=0,exposedBlocks=0;
      for(const {worker:w,results} of group.filter(e=>e.state===state)){
        const prior=overlap;
        for(const lane of results) for(const [start,end] of lane.marks[op]){
          if(start<w.end && end>w.begin)overlap++;
          if(start>=w.begin && start<w.end)startedDuring++;
        }
        if(overlap>prior)exposedBlocks++;
      }
      comparisons.push({rooms,late,lanes,op,state,blocks:base.length,control,repeat,active,drift,delta,
        interval,overlap,startedDuring,exposedBlocks,miss:delta>=5});
    }
  }
}
const summary=Object.fromEntries(phases.map(state=>{
  const rows=comparisons.filter(r=>r.state===state);
  assert.equal(rows.length,84);
  const count=f=>rows.filter(f).length;
  return [state,{miss:count(r=>r.miss),unstable:count(r=>Math.abs(r.drift)>=5),
    above:count(r=>r.interval[0]>=5),below:count(r=>r.interval[1]<5),
    uncertain:count(r=>r.interval[0]<5&&r.interval[1]>=5),noOverlap:count(r=>!r.overlap),
    fullExposure:count(r=>r.exposedBlocks===r.blocks),noArrivals:count(r=>!r.startedDuring)}];
}));
const misses=comparisons.filter(r=>r.miss).length;
console.log(JSON.stringify({verdict:misses?"NO APTO":"INCONCLUSO",env,misses,summary,profiles,comparisons},null,2));
process.exitCode=misses?2:3;
