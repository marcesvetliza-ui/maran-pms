// Node 24 executes this lab worker with built-in type stripping. No PMS imports.
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { setTimeout as pause } from "node:timers/promises";
import pg from "pg";

import { readFileSync } from "node:fs";

// Both granted and waiting relation locks count. Never read query text, guest
// records or other databases. Workers are excluded by backend PID, not username.
export const activitySQL = `SELECT EXISTS (
  SELECT FROM pg_catalog.pg_locks l
  JOIN pg_catalog.pg_class c ON c.oid=l.relation
  WHERE l.database=(SELECT oid FROM pg_catalog.pg_database WHERE datname=current_database())
    AND l.pid IS DISTINCT FROM pg_backend_pid()
    AND l.pid IS DISTINCT FROM $1::int
    AND c.relnamespace='public'::regnamespace AND c.relkind IN ('r','p')
    AND left(c.relname,10)<>'executive_'
) AS busy`;

export function stamp() {
  const ms=Number(process.hrtime.bigint())/1e6;
  const {user,system}=process.cpuUsage();
  // /proc/self/task/<tgid> is the main thread even when read by the observer.
  const line=readFileSync("/proc/self/task/"+process.pid+"/stat","utf8");
  const fields=line.slice(line.lastIndexOf(")")+2).split(" ");
  const ticks=Number(fields[11])+Number(fields[12]);
  return {ms,ticks,cpu:(user+system)/1000};
}
export type Stamp=ReturnType<typeof stamp>;
export type Trace={detected?:Stamp; stopped?:Stamp; released?:Stamp; source?:string; samples:number[]};
type Message={kind:"ready"|"sample"|"done"; stamp:Stamp; busy?:boolean; duration?:number};

async function observe() {
  const port=parentPort!;
  const {pid,intervalMs}=workerData;
  const db=new pg.Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:500});
  const controller=new AbortController();
  port.once("message",()=>controller.abort());
  await db.connect();
  try {
    await db.query("SET default_transaction_read_only=on; SET statement_timeout='500ms'");
    port.postMessage({kind:"ready",stamp:stamp()});
    while(!controller.signal.aborted) {
      await pause(intervalMs,undefined,{signal:controller.signal}).catch(()=>{});
      if(controller.signal.aborted) break;
      const start=stamp();
      const {rows:[{busy}]}=await db.query(activitySQL,[pid]);
      const end=stamp();
      port.postMessage({kind:"sample",busy,stamp:end,duration:end.ms-start.ms});
      if(busy) break;
    }
  } finally {await db.end();}
  port.postMessage({kind:"done",stamp:stamp()});
  port.close();
}
if(!isMainThread && workerData?.executiveWatch && process.env.EXECUTIVE_ACTIVITY_LAB==="1" &&
  process.env.NODE_ENV==="test") void observe();

// Called only after fixture URL validation, access checks and the pinned pre-read check.
export function watch(pid:number,intervalMs:number,sample:(m:Message)=>void) {
  const thread=new Worker(new URL("./watch.fixture.ts",import.meta.url),{
    execArgv:[],workerData:{executiveWatch:true,pid,intervalMs}
  });
  let ready!:()=>void, finish!:()=>void, failed=false, done=false;
  const online=new Promise<void>(resolve=>{ready=resolve;});
  const exited=new Promise<void>(resolve=>{finish=resolve;});
  const timer=setTimeout(()=>{failed=true;void thread.terminate();},3000);
  thread.on("message",(m:Message)=>{
    if(m.kind==="ready"){clearTimeout(timer);ready();}
    if(m.kind==="sample") sample(m);
    if(m.kind==="done") done=true;
  });
  thread.once("error",()=>{failed=true;});
  thread.once("exit",code=>{
    clearTimeout(timer);
    if(code!==0 || !done) failed=true;
    ready();finish();
  });
  return {online,lost:()=>failed,stop:async()=>{
    if(!done) thread.postMessage("stop");
    await exited;
  }};
}
