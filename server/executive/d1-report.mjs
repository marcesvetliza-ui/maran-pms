// Run offline. An incomplete experiment is never reported as a pass.
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
const log=readFileSync(process.argv[2],"utf8");
assert.match(log,/ℹ pass 1\b/);
assert.match(log,/ℹ fail 0\b/);
const events=log.split("\n").filter(l=>l.startsWith("D1 ")).map(l=>JSON.parse(l.slice(3)));
const pick=(event,rooms)=>events.filter(e=>e.event===event && e.rooms===rooms);
for(const name of ["environment","offline","isolation"]) assert.equal(pick(name,0).length,1);
for(const name of ["consistency","restart","restore"]) assert.equal(pick(name,66).length,1);
const env=pick("environment",0)[0];
assert.ok(env.clusters===2 && env.hz>0);
const quantile=(rows,q)=>[...rows].sort((a,b)=>a-b)[Math.ceil(rows.length*q)-1];
const summarize=values=>{
  assert.ok(values.length && values.every(x=>Number.isFinite(x)&&x>=0));
  return {n:values.length,p50:quantile(values,.5),p95:quantile(values,.95),p99:quantile(values,.99),max:Math.max(...values)};
};
const average=vs=>vs.reduce((s,v)=>s+v,0)/vs.length;
const profiles=[],comparisons=[];
for(const rooms of [66,150,300]){
  const select=event=>pick(event,rooms);
  const [end]=select("verified");
  assert.equal(end.pairs,4);
  const samples=select("store").filter(e=>e.i>=8);
  assert.deepEqual(samples.map(e=>e.i),Array.from({length:30},(_,i)=>i+8));
  assert.ok(samples.every(e=>e.status==="complete" && e.attempt===1 && e.ms<15000));
  const calculations=select("calc").filter(e=>e.i>=8);
  assert.deepEqual(calculations.map(e=>e.i),[8,22,37]);
  assert.ok(calculations.every(e=>e.status==="calculated"));
  const metrics=(rows,fields)=>Object.fromEntries(fields.map(k=>[k,summarize(rows.map(e=>e[k]))]));
  const common=["ms","cpuMs","wallMs","processCpuMs","peakKiB"];
  const capture=metrics(samples,[...common,"sourceWindowMs","connectedMs","extractMs","preserveMs",
    "sourceWorkerCpuMs","preserveCpuMs","bytes"]);
  capture.wireIn=summarize(samples.map(x=>x.wireSource.rx));
  capture.wireOut=summarize(samples.map(x=>x.wireHistory.tx));
  capture.postDisconnect=summarize(samples.map(x=>x.preserveMs));
  capture.records=summarize(samples.map(x=>Object.values(x.counts).reduce((s,v)=>s+v,0)));
  capture.stays=summarize(samples.map(x=>x.counts.stays));
  capture.sourcePgCpu=summarize(samples.map(x=>1000*x.sourcePgTicks/env.hz));
  capture.historyPgCpu=summarize(samples.map(x=>1000*x.historyPgTicks/env.hz));
  const calc=metrics(calculations,[...common,"engineMs","hydrateMs","resultBytes"]);
  calc.historyPgCpu=summarize(calculations.map(x=>1000*x.historyPgTicks/env.hz));
  const windows=select("window");
  assert.equal(windows.length,90);
  const ops=["planning","availability","lookup","create","modify","cashRead","cashWrite"];
  const independent=select("duringCalculation");
  assert.equal(independent.length,3);
  const probes=Object.fromEntries(ops.map(op=>[op,summarize(independent.flatMap(e=>e.probe.samples[op]))]));
  for(const late of [false,true]) for(const lanes of [1,2]){
    const rows=windows.filter(e=>e.late===late && e.lanes===lanes);
    const ids=[...new Set(rows.map(r=>r.i))];
    assert.ok(ids.length===7 || ids.length===8);
    for(const op of ops){
      const extract=state=>ids.map(i=>{
        const matches=rows.filter(e=>e.state===state && e.i===i);
        assert.equal(matches.length,1);
        assert.equal(matches[0].results.length,lanes);
        return matches[0].results.flatMap(r=>r.samples[op]);
      });
      const blocks=extract("capture"),baseline=extract("control");
      const active=summarize(blocks.flat()),control=summarize(baseline.flat()),repeat=summarize(extract("repeat").flat());
      const delta=100*(active.p95/control.p95-1),drift=100*(repeat.p95/control.p95-1);
      let seed=7645;
      // Paired resampling of entire windows, never treating individual queries as independent.
      const resamples=Array.from({length:1000},()=>{
        const positions=ids.map(()=>{seed=seed*16807%2147483647;return seed%ids.length;});
        const p95=arr=>quantile(positions.flatMap(j=>arr[j]),.95);
        return 100*(p95(blocks)/p95(baseline)-1);
      });
      const interval=[quantile(resamples,.025),quantile(resamples,.975)];
      comparisons.push({rooms,late,lanes,op,blocks:ids.length,active,control,repeat,delta,drift,interval,miss:delta>=5});
    }
  }
  const sizes=end.sizes;
  const annualGB=365*((sizes.inputs+sizes.journal)/sizes.cuts+sizes.outputs/sizes.calculations)/1e9;
  const dailyCpuMs=average(samples.map(x=>x.processCpuMs))+average(calculations.map(x=>x.processCpuMs));
  const dailyGBms=[samples,calculations].reduce((s,group)=>s+average(group.map(x=>x.peakKiB*1024/1e9*x.wallMs)),0);
  const workerUSD=(dailyCpuMs*20+dailyGBms*10)/86400000;
  const estimate=[1,3,5].map(year=>({year,historyGB:year*annualGB,
    usd:workerUSD+3.5+.34+.15*1.5*(1+year*annualGB)+.05}));
  const rows=comparisons.filter(x=>x.rooms===rooms);
  const journal=select("store").reduce((summary,x)=>{summary[x.status]=(summary[x.status]??0)+1;return summary;},{});
  profiles.push({rooms,capture,calc,probes,sizes,annualGB,workerUSD,estimate,journal,
    priorMiss:rows.filter(r=>!r.late&&r.miss).length,lateMiss:rows.filter(r=>r.late&&r.miss).length,
    variable:rows.filter(r=>Math.abs(r.drift)>=5).length});
}
const misses=comparisons.filter(r=>r.miss).length;
console.log(JSON.stringify({verdict:misses?"NO APTO":"INCONCLUSO",env,misses,profiles,comparisons},null,2));
process.exitCode=misses?2:3;
