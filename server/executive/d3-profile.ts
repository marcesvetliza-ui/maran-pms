import assert from "node:assert/strict";
import {fork,execFileSync} from "node:child_process";
import {once} from "node:events";
import {PerformanceObserver} from "node:perf_hooks";
import {setTimeout as pause} from "node:timers/promises";
import {readFileSync} from "node:fs";
import pg from "pg";
import type {Site} from "./d1.test";
import {child} from "./d2-profile";
import {trace,type Plans} from "./d3-trace";
import {diff,meter,stamp} from "./d2-meter";
import {fingerprint} from "./performance-pms.fixture";
import {dateAt} from "./performance.fixture";
import {extract} from "./d1-adapter";
import {requireFixture} from "./capture-schema";

const ops=["planning","lookup","availability","create","modify","cashRead","cashWrite"];
const counter=()=>Number(readFileSync("/sys/fs/cgroup/cpu.stat","utf8").match(/throttled_usec (\d+)/)![1]);
async function size(s:Site){
  const u=new URL(s.history.options.connectionString!);
  const dump=execFileSync("pg_dump",["-h",u.searchParams.get("host")!,"-p","55487","-Fc",u.pathname.slice(1)],{maxBuffer:128*1024**2});
  const rows=(await s.history.query(`SELECT relname,pg_relation_size(oid)::int heap,
    pg_indexes_size(oid)::int indexes,pg_total_relation_size(oid)::int total,
    CASE WHEN reltoastrelid<>0 THEN pg_total_relation_size(reltoastrelid)::int ELSE 0 END toast
    FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' ORDER BY 1`)).rows;
  const counts=(await s.history.query(`SELECT (SELECT count(*)::int FROM executive_inputs) inputs,
    (SELECT count(*)::int FROM executive_outputs) outputs,(SELECT count(*)::int FROM executive_journal) journal,
    (SELECT sum(pg_column_size(payload))::int FROM executive_inputs) payload,
    (SELECT sum(pg_column_size(result))::int FROM executive_outputs) results`)).rows[0];
  return {rows,dump:dump.length,counts};
}
async function explain(c:pg.ClientBase,plans:Plans){
  const out=[];
  await c.query("BEGIN READ ONLY");
  try {
    for(const {text,params} of plans.values()){
      const r=await c.query("EXPLAIN (ANALYZE,BUFFERS,TIMING OFF,FORMAT JSON) "+text,params);
      // Remove expressions and parameter values even from synthetic plans.
      const clean=(n:any):unknown=>({node:n["Node Type"],table:n["Relation Name"],index:n["Index Name"],
        rows:n["Actual Rows"],loops:n["Actual Loops"],hits:n["Shared Hit Blocks"],reads:n["Shared Read Blocks"],
        children:n.Plans?.map(clean)});
      const p=r.rows[0]["QUERY PLAN"][0];
      out.push({ms:p["Execution Time"],plan:clean(p.Plan)});
    }
  } finally {await c.query("ROLLBACK");}
  return out;
}

export async function profile(site:Site,clock:(i:number)=>void){
  const {db,rooms}=site,url=db.options.connectionString!;
  requireFixture(url);
  const emit=(event:string,x:object)=>console.log("D3",JSON.stringify({event,rooms,...x}));
  const small=process.env.D3_SHORT==="1";
  const {storage}=await import("../db-storage");
  const {withDatabaseTransaction}=await import("../db");
  const before=await fingerprint(db),id=(await db.query("SELECT min(id) id FROM reservations")).rows[0].id;
  const stats=new pg.Client({connectionString:url});
  await stats.connect();
  const sample=async()=> (await stats.query(`SELECT blks_hit,blks_read,deadlocks,temp_bytes,
    (SELECT num_timed+num_requested FROM pg_stat_checkpointer) checkpoints,
    (SELECT sum(autovacuum_count+autoanalyze_count) FROM pg_stat_user_tables) maintenance
    FROM pg_stat_database WHERE datname=current_database()`)).rows[0];
  const initial=await size(site);
  clock(0);
  let seed=rooms+202703;
  const rand=()=> (seed=seed*16807%2147483647)/2147483647;
  function order(first:boolean){
    const a=ops.slice(first?1:0);
    for(let i=a.length-1;i>0;i--){
      const j=Math.floor(rand()*(i+1));[a[i],a[j]]=[a[j],a[i]];
    }
    return first?["planning",...a]:a;
  }
  const supervisor=fork(new URL("./d3-monitor.ts",import.meta.url),[],{
    execPath:"/usr/bin/taskset",execArgv:["-c","2,3",process.execPath,"--import","tsx"],
    env:{PATH:process.env.PATH,NODE_ENV:"test",D3_SOCKET:url},stdio:["ignore","ignore","inherit","ipc"]
  });
  const receive=()=>Promise.race([once(supervisor,"message").then(([m])=>m),new Promise<never>((_,reject)=>{
    setTimeout(()=>reject(Error("monitor timeout")),15000).unref();
  })]);
  const store=child(site,"store"),calc=child(site,"calc");
  const sql:unknown[]=[],seen=new Set<pg.PoolClient>(),pgStart=new Map<number,ReturnType<typeof meter>>();
  const attach=(c:pg.PoolClient)=>{
    if(!seen.has(c)){trace(c,sql);seen.add(c);}
    const pid=(c as any).processID;
    if(!pgStart.has(pid))pgStart.set(pid,meter(pid));
  };
  const gc:unknown[]=[],offset=stamp()-performance.now();
  const observer=new PerformanceObserver(l=>{for(const e of l.getEntries())gc.push({time:e.startTime+offset,ms:e.duration});});
  const undo=Error("rollback synthetic cycle");
  let serial=0;
  async function cycle(sequence:string[],index:number){
    const events:{op:string;begin:number;storageEnd:number;end:number;ms:number;cpuMs:number}[]=[];
    const cut=dateAt(index),to=dateAt(index+14);
    const create=(prep=false)=>storage.createReservation({createdAt:new Date(),guestId:"qa",reservationCode:"probe"+(++serial),
      roomTypeId:prep?"t2":"t1",roomId:prep?"lab2":"lab1",checkInDate:"2032-01-01",checkOutDate:"2032-01-03",nights:2,status:"confirmed",
      baseRatePerNight:"10500.00",finalRatePerNight:"10500.00",totalRoomAmount:"21000.00"});
    try {
      await withDatabaseTransaction(async()=>{
        let made:string|undefined;
        for(const op of sequence){
          if(op==="modify"&&!made)made=(await create(true)).id;
          const begin=stamp(),cpu=process.cpuUsage();
          let value;
          switch(op){
            case "planning":value=await storage.getPlanningData(cut,to);break;
            case "lookup":value=await storage.getReservation(id);assert.ok(value);break;
            case "availability":value=await storage.checkOverbooking("lab1",cut,to);break;
            case "create":value=await create();made=value.id;break;
            case "modify":value=await storage.updateReservation(made!,{notes:"Synthetic"});assert.equal(value?.notes,"Synthetic");break;
            case "cashRead":value=await storage.getCashMovements("test-shift");assert.ok(value.length);break;
            case "cashWrite":value=await storage.createCashMovement({area:"recepcion",paymentMethod:"cash",sourceType:"manual",amount:"123.45"});break;
            default:throw Error("operation");
          }
          const storageEnd=stamp();
          JSON.stringify(value);
          const end=stamp(),used=process.cpuUsage(cpu);
          events.push({op,begin,storageEnd,end,ms:end-begin,cpuMs:(used.user+used.system)/1000});
        }
        throw undo;
      });
    } catch(e){if(e!==undo)throw e;}
    return events;
  }
  try {
    await Promise.all([receive(),store.ready,calc.ready]);
    observer.observe({entryTypes:["gc"]});
    db.on("acquire",attach);
    emit("start",{initial,seed,small});
    const plans:Plans=new Map();
    let detach=()=>{};
    const planningTrace=(c:pg.PoolClient)=>{detach=trace(c,[],plans);};
    db.once("acquire",planningTrace);
    emit("warm",{j:0,events:await cycle(["planning"],0)});
    detach();
    for(let j=1;j<4;j++)emit("warm",{j,events:await cycle(order(false),0)});
    const flush=async()=>{
      const response=receive();supervisor.send("flush");
      return (await response).samples;
    };
    await flush();
    // Idle workers throughout A/A. Source credentials are sent only on a real read.
    for(const kind of ["aa","stress","normal","peak"]){
      const daily=kind==="normal"||kind==="peak";
      const count=small?1:daily?12:36;
      for(let i=0;i<count;i++){
        const cut=daily?1+i+(kind==="peak"?12:0):0;
        clock(cut);
        const orders=Array.from({length:3},(_,j)=>order(kind==="stress"&&j===0));
        const agenda:{at:number;op:string}[]=[];
        if(daily)for(let k=0;k<1800;k++){
          const at=(rand()-.5)*(kind==="peak"?7200000:43200000);
          if(at>=-250&&at<750)agenda.push({at,op:ops[Math.floor(rand()*7)]});
        }
        const arms=rand()<.5?[0,1]:[1,0];
        for(const arm of arms){
          const active=kind!=="aa"&&arm===1;
          await pause(25);
          const startStats=await sample();
          sql.length=0;gc.length=0;pgStart.clear();
          const base=meter(),q=counter(),begin=stamp();
          let trigger=begin,worker,events;
          if(!daily){
            const job=active?store.run("extract",0):undefined;
            events=[];
            for(const seq of orders)events.push(...await cycle(seq,0));
            worker=await job;
          } else {
            const tasks=agenda.map(async a=>{await pause(250+a.at);return cycle([a.op],cut);});
            await pause(250);
            trigger=stamp();
            const job=active?store.run("daily",cut):undefined;
            await pause(750);
            events=(await Promise.all(tasks)).flat();
            worker=await job;
          }
          const end=stamp(),pms=diff(base,meter()),throttle=counter()-q;
          const backends=[...pgStart].map(([pid,b])=>diff(b,meter(pid)));
          const endStats=await sample(),monitor=await flush();
          emit("arm",{kind,i,cut,arm,first:arm===arms[0],agenda,begin,trigger,end,worker,events,sql,
            pms,backends,gc,throttle,startStats,endStats,monitor:monitor.filter((m:any)=>m.time>=begin&&m.time<=end)});
        }
        if(daily)emit("calc",{kind,i,worker:await calc.run("calc",cut)});
      }
    }
    db.off("acquire",attach);
    // Plans are collected after measured windows with synthetic bindings, SELECT only.
    const srcPool=new pg.Pool({connectionString:site.source.url,max:1});
    const src=await srcPool.connect();
    try {
      const sourcePlans:Plans=new Map();
      const restore=trace(src,[],sourcePlans);
      await extract(src,site.scope,dateAt(0),dateAt(0)+"T07:30Z",async()=>{});
      restore();
      emit("plans",{pms:await explain(stats,plans),source:await explain(src,sourcePlans)});
    } finally {src.release(true);await srcPool.end();}
    assert.deepEqual(await fingerprint(db),before);
    const final=await size(site);
    assert.equal(final.counts.inputs,small?3:25);
    assert.equal(final.counts.outputs,final.counts.inputs);
    emit("end",{final,tables:Object.keys(before).length});
  } finally {
    observer.disconnect();
    db.off("acquire",attach);
    if(supervisor.connected)supervisor.send("stop");
    await Promise.all([stats.end(),store.close(),calc.close()]);
  }
}
