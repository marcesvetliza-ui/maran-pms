import assert from "node:assert/strict";
import {fork} from "node:child_process";
import {readFileSync} from "node:fs";
import {setTimeout as pause} from "node:timers/promises";
import type {Site} from "./d1.test";
import type {Phase} from "./d2-worker";
import {dateAt} from "./performance.fixture";
import {fingerprint,load} from "./performance-pms.fixture";
import {stamp,diff,meter,affinity} from "./d2-meter";
export {pin} from "./d2-meter";

type Reply={phase:string;begin:number;end:number;ms:number;ready?:boolean};
type State=Phase|"control"|"repeat";
const quota=()=>Number(readFileSync("/sys/fs/cgroup/cpu.stat","utf8").match(/throttled_usec (\d+)/)![1]);
const emit=(value:object)=>console.log("D2 "+JSON.stringify(value));

export function child(s:Site,role:"store"|"calc"){
  const p=fork(new URL("./d2-worker.ts",import.meta.url),[],{
    execPath:"/usr/bin/taskset",execArgv:["-c","2,3",process.execPath,"--max-old-space-size=1024","--import","tsx"],stdio:["ignore","ignore","inherit","ipc"],
    env:{PATH:process.env.PATH,NODE_ENV:"test",EXECUTIVE_D2_TEST:"1",EXECUTIVE_D3_TEST:process.env.EXECUTIVE_D3_TEST,D2_ROLE:role,DATABASE_URL:s[role]}
  });
  let resolve:(m:Reply)=>void,reject:(e:Error)=>void;
  const wait=()=>new Promise<Reply>((ok,fail)=>{resolve=ok;reject=fail;});
  const ready=wait();
  p.on("message",(m:Reply)=>{if(m.phase!=="reading" && (!m.ready || !started))resolve(m);});
  let started=false;
  p.on("error",e=>reject(e));
  const exit=new Promise<void>(ok=>p.once("exit",code=>{reject(new Error("worker exit "+code));ok();}));
  return {
    ready:ready.then(()=>{started=true;}),
    async run(phase:Phase,i:number){
      const pending=wait(),timer=setTimeout(()=>p.kill("SIGKILL"),30000);
      try {
        p.send({phase,request:{scope:s.scope,cut:dateAt(i),...phase==="extract"||phase==="daily"?{source:s.source}:{}}});
        const r=await pending;
        assert.equal(r.phase,phase);
        return r;
      } finally {clearTimeout(timer);}
    },
    async close(){if(p.connected)p.send(false);await exit;}
  };
}

export async function profile(s:Site,clock:(i:number)=>void,oracle:(i:number)=>Promise<unknown>){
  const {rooms,db,history}=s;
  const before=await fingerprint(db);
  const pg=async (pool:Site["db"])=>{
    const row=(await pool.query(`SELECT pg_backend_pid() pid,pg_current_wal_insert_lsn()-'0/0'::pg_lsn AS wal,
      blks_read,blks_hit,temp_bytes,deadlocks FROM pg_stat_database WHERE datname=current_database()`)).rows[0];
    return {...row,cpus:affinity(row.pid)};
  };
  const cluster=async()=>({source:await pg(db),history:await pg(history)});
  const machine=await cluster();
  assert.equal(machine.source.cpus,"0-1");
  assert.equal(machine.history.cpus,"2-3");
  emit({rooms,event:"begin",machine,cpu:readFileSync("/sys/fs/cgroup/cpu.max","utf8").trim(),
    memory:readFileSync("/sys/fs/cgroup/memory.max","utf8").trim()});
  const burst=(i:number,lanes:number)=>Promise.all(Array.from({length:lanes},async(_,lane)=>{
    const marks:Record<string,number[][]>={},offset=stamp()-performance.now();
    const result=await load(db,i,()=>pause(350),lane,marks);
    for(const ranges of Object.values(marks)) for(const m of ranges){m[0]+=offset;m[1]+=offset;}
    return {...result,marks};
  }));
  clock(1);
  await burst(1,2);
  const connections=new Map<number,ReturnType<typeof meter>>();
  const watch=(client:unknown)=>{
    const pid=(client as {processID:number}).processID;
    if(!connections.has(pid)) connections.set(pid,meter(pid));
  };
  db.on("acquire",watch);
  const boot=stamp();
  const store=child(s,"store"),calc=child(s,"calc");
  try {
    const cold=burst(1,2);
    await Promise.all([store.ready,calc.ready]);
    const readyMs=stamp()-boot;
    emit({event:"boot",rooms,readyMs,results:await cold});
    let seed=rooms+17;
    const random=(n:number)=>{seed=seed*16807%2147483647;return seed%n;};
    // Two warmups, then twelve complete blocks per arrival x concurrency.
    const rounds=process.env.D2_SMOKE?4:48;
    for(let j=-2;j<rounds;j++){
      const i=j+3,late=j%4>=2,lanes=j<0?2:1+j%2;
      clock(i);
      const states:State[]=["extract","transfer","write","calc"];
      const first=random(2)===0?"control":"repeat";
      states.unshift(first);
      states.push(first==="control"?"repeat":"control");
      for(const state of states){
        connections.clear();
        const active=state!=="control" && state!=="repeat";
        const start=stamp(),base=meter(),cpu=process.cpuUsage(),q=quota();
        let running:ReturnType<typeof burst>|undefined;
        if(!late){running=burst(i,lanes);await pause(65);}
        const trigger=stamp();
        const job=active?(state==="calc"?calc:store).run(state,i):undefined;
        if(late) running=burst(i,lanes);
        const [worker,results]=await Promise.all([job,running!]);
        const used=process.cpuUsage(cpu);
        emit({event:"window",rooms,i,late,lanes,state,start,trigger,worker,results,
          wallMs:stamp()-start,pms:{...diff(base,meter()),backends:[...connections].map(([pid,b])=>diff(b,meter(pid))),cpuMs:(used.user+used.system)/1000},throttleUs:quota()-q});
        await pause(40);
      }
      if([0,Math.floor(rounds/2),rounds-1].includes(j)){
        const expected=await oracle(i);
        const actual=await history.query("SELECT result FROM executive_outputs WHERE cut=$1",[dateAt(i)]);
        assert.equal(actual.rowCount,1);
        assert.deepEqual(actual.rows[0].result,expected);
        emit({rooms,i,event:"match",dates:400});
      }
    }
    assert.deepEqual(await fingerprint(db),before);
    const {rows:[counts]}=await history.query(`SELECT (SELECT count(*)::int FROM executive_inputs) inputs,
      (SELECT count(*)::int FROM executive_outputs) outputs, (SELECT count(*)::int FROM executive_journal WHERE event='complete') completed`);
    assert.deepEqual(counts,{inputs:rounds+3,outputs:rounds+3,completed:rounds+3});
    emit({rooms,event:"end",rounds,counts,tables:Object.keys(before).length,machine:await cluster()});
  } finally {db.off("acquire",watch);await Promise.all([store.close(),calc.close()]);}
}
