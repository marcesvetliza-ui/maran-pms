import pg from "pg";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mock } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { executiveIdentity, type Context } from "./base";
import { requireFixture } from "./capture-schema";
import { extract, hydrate } from "./d1-adapter";
import { authorize } from "./d1-history";
import { algorithm, type Scope, type HotelInputs } from "./d1-contract";

export type Source={url:string; context:Omit<Context,"authorizeInstance">;oid:string;runtime:string|null};
export type Request={cut:string;scope:Scope;source?:Source;revision?:number;fault?:"pause"|"disconnect"|"beforeCommit"|"afterCommit"};
const now=()=>performance.now();
const cpu=(base:NodeJS.CpuUsage)=>{const d=process.cpuUsage(base);return (d.system+d.user)/1000;};
function ticks(c:pg.PoolClient){
  const pid=(c as any).processID;
  const line=readFileSync("/proc/"+pid+"/stat","utf8");
  const fields=line.slice(line.lastIndexOf(")")+2).split(" ");
  return Number(fields[11])+Number(fields[12]);
}
function wire(c:pg.PoolClient){
  const socket=(c as any).connection.stream;
  return {rx:socket.bytesRead,tx:socket.bytesWritten};
}
export function checkUrl(value:string,kind:"read"|"store"|"calc"){
  const u=new URL(value);
  if(!u.password || !new RegExp("^lab_"+kind+"_[abc]$").test(u.username) ||
     u.pathname!=="/xenia_hotel_"+u.username.at(-1)) throw Error("lab");
  u.password="";
  requireFixture(u.href);
  return u;
}

export async function read(r:Request,metrics:Record<string,unknown>,observe?:Observer){
  const {source,scope,cut}=r;
  if(!source || source.context.environment!=="synthetic") throw Error("source");
  const u=checkUrl(source.url,"read");
  if(u.searchParams.get("host")===new URL(process.env.DATABASE_URL!).searchParams.get("host")) throw Error("cluster");
  const p=new pg.Pool({connectionString:source.url,max:1,connectionTimeoutMillis:1000});
  const base=process.cpuUsage(),begin=now();
  let c:pg.PoolClient|undefined;
  try {
    c=await p.connect();
    const start=now(),t=ticks(c);
    const finish=observe?.(c);
    c.on("error",()=>{});
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout='4s'; SET LOCAL lock_timeout='500ms'; SET LOCAL transaction_timeout='15s'");
    const pin=(await c.query("SELECT clock_timestamp() observed,pg_backend_pid() pid,current_setting('transaction_read_only') ro,current_setting('transaction_isolation') iso")).rows[0];
    if(pin.ro!=="on" || pin.iso!=="repeatable read") throw Error("isolation");
    const {id,enabled}=await executiveIdentity(c,{...source.context,authorizeInstance:async x=>
      x.property===scope.property && x.installation===scope.installation && x.dataset===scope.dataset &&
      x.oid===source.oid && x.runtime===source.runtime && x.database===u.pathname.slice(1)});
    if(!enabled || id.dataset!==scope.dataset || !(await c.query(`SELECT 1 FROM executive_capture_access
      WHERE principal=session_user AND allowed AND origin=(SELECT oid FROM pg_database WHERE datname=current_database())`)).rowCount)
      throw Error("binding");
    process.send!({phase:"reading"});
    const b=now();
    const input=await extract(c,scope,cut,pin.observed.toISOString(),async()=>{
      if(r.fault==="disconnect") throw Error("aborted");
      if(r.fault==="pause") {
        process.send!({phase:"snapshot"});
        await new Promise<void>(resolve=>process.once("message",()=>resolve()));
      }
    });
    metrics.extractMs=now()-b;
    await c.query("COMMIT");
    Object.assign(metrics,{wireSource:wire(c),sourcePgTicks:ticks(c)-t,connectedMs:now()-start});
    finish?.();
    return input;
  } finally {
    const ended=c && new Promise<void>(resolve=>c!.once("end",()=>resolve()));
    c?.release(true);
    await p.end();
    await ended;
    Object.assign(metrics,{sourceWindowMs:now()-begin,sourceWorkerCpuMs:cpu(base)});
  }
}

type Observer=(client:pg.PoolClient)=>()=>void;
export async function preserve(r:Request,m:Record<string,unknown>,supply=read,observe?:Observer){
  const {scope,cut}=r,attempt=randomUUID();
  const begin=now();
  const p=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1,connectionTimeoutMillis:1000});
  const c=await p.connect();
  c.on("error",()=>{});
  const key=[scope,cut];
  let started=false,reason="authority";
  try {
    await c.query("SET statement_timeout='4s'; SET lock_timeout='500ms'; SET transaction_timeout='15s'");
    const finish=observe?.(c);
    const policy=await authorize(c,scope);
    if(!(await c.query("SELECT pg_try_advisory_lock(201,1) AS ok")).rows[0].ok) return "busy";
    if((await c.query("SELECT 1 FROM executive_inputs WHERE scope=$1 AND cut=$2",key)).rowCount) return "duplicate";
    await c.query(`INSERT INTO executive_journal(scope,cut,attempt,event,reason)
      SELECT scope,cut,attempt,'interrupted','restart' FROM executive_journal WHERE scope=$1 AND cut=$2
      GROUP BY scope,cut,attempt HAVING count(*)=1 AND bool_or(event='start')`,key);
    const prior=Number((await c.query("SELECT count(*) FROM executive_journal WHERE scope=$1 AND cut=$2 AND event='start'",key)).rows[0].count);
    if(prior>=policy.max_attempts) return "exhausted";
    const log=(event:string,detail?:string)=>c.query("INSERT INTO executive_journal(scope,cut,attempt,event,reason) VALUES($1,$2,$3,$4,$5)",[...key,attempt,event,detail]);
    await log("start"); started=true;
    reason="source";
    const input=await supply(r,m);
    const start=now(),base=process.cpuUsage(),t=ticks(c);
    reason="preservation";
    const body=JSON.stringify(input);
    const bytes=Buffer.byteLength(body);
    if(bytes>policy.max_bytes || !input.data.units.length) throw Error("bounds");
    const counts=Object.fromEntries(Object.entries(input.data).map(([k,v])=>[k,v.length]));
    await c.query("BEGIN");
    await c.query("INSERT INTO executive_inputs(scope,cut,attempt,payload) VALUES ($1,$2,$3,$4)",[...key,attempt,body]);
    if(r.fault==="beforeCommit") process.exit(85);
    await log("complete");
    if(now()-begin>=15000) throw Error("deadline");
    await c.query("COMMIT");
    if(r.fault==="afterCommit") process.exit(86);
    Object.assign(m,{preserveMs:now()-start,preserveCpuMs:cpu(base),historyPgTicks:ticks(c)-t,bytes,counts,
      wireHistory:wire(c),attempt:prior+1});
    finish?.();
    return "complete";
  } catch {
    await c.query("ROLLBACK");
    if(started) await c.query(`INSERT INTO executive_journal(scope,cut,attempt,event,reason)
      SELECT $1,$2,$3,'failed',$4 WHERE NOT EXISTS(SELECT 1 FROM executive_inputs WHERE scope=$1 AND cut=$2)`,
      [...key,attempt,reason]);
    return reason;
  } finally {c.release(true);await p.end();}
}

// Both the live oracle (test preparer) and replay call the very same economic engine.
export async function compute(c:pg.PoolClient,cut:string){
  const {computeRevenueBoard}=await import("../revenue/metrics");
  const {readRevenueV1}=await import("./capture-revenue");
  let board:Awaited<ReturnType<typeof computeRevenueBoard>>=[];
  const days=await readRevenueV1(c,cut,400,"ARS",()=>{},undefined,undefined,async(a,b)=>board=await computeRevenueBoard(a,b));
  return {days,board};
}
export async function calculate(r:Request,m:Record<string,unknown>,reuse?:Observer){
  if(r.source || process.env.PGHOST) throw Error("unexpected source");
  const {pool,withRepeatableReadDatabaseTransaction}=await import("../db");
  const {scope,cut,revision=1}=r;
  let pinned!:pg.PoolClient;
  pool.once("acquire",c=>{pinned=c;});
  mock.timers.enable({apis:["Date"],now:Date.parse(cut+"T07:30Z")});
  try {
    return await withRepeatableReadDatabaseTransaction(async()=>{
      const c=pinned,t=ticks(c);
      const finish=reuse?.(c);
      await c.query("SET LOCAL statement_timeout='4s'; SET LOCAL lock_timeout='500ms'; SET LOCAL transaction_timeout='15s'");
      await authorize(c,scope,true);
      const key=[scope,cut,algorithm,revision];
      if((await c.query("SELECT 1 FROM executive_outputs WHERE scope=$1 AND cut=$2 AND algorithm=$3 AND revision=$4",key)).rowCount) return "duplicate";
      const input:HotelInputs=(await c.query("SELECT payload FROM executive_inputs WHERE scope=$1 AND cut=$2",[scope,cut])).rows[0]?.payload;
      if(!input || !isDeepStrictEqual(input.scope,scope) || input.cut!==cut || input.currencyFallback!=="ARS") throw Error("identity");
      const h=now();
      await hydrate(c,input);
      m.hydrateMs=now()-h;
      const b=now();
      process.send!({phase:"reading"});
      const result=await compute(c,cut);
      m.engineMs=now()-b;
      m.resultBytes=Buffer.byteLength(JSON.stringify(result));
      await c.query(`INSERT INTO public.executive_outputs(scope,cut,algorithm,revision,reason,result)
        VALUES ($1,$2,$3,$4,$5,$6)`,[...key,revision===1?"original calculation":"explicit replay",result]);
      Object.assign(m,{historyPgTicks:ticks(c)-t,wireHistory:wire(c)});
      finish?.();
      return "calculated";
    });
  } finally {mock.timers.reset();if(!reuse) await pool.end();}
}

async function main(){
  const mode=process.env.EXECUTIVE_D1;
  if(mode!=="store" && mode!=="calc") return;
  checkUrl(process.env.DATABASE_URL!,mode);
  process.once("message",async(r:Request)=>{
    const m:Record<string,unknown>={},t=now(),base=process.cpuUsage();
    let status="error";
    try {
      if(!/^2027-\d\d-\d\d$/.test(r.cut)) throw Error("clock");
      status=await (mode==="store"?preserve:calculate)(r,m);
    } catch {status="error";}
    const full=process.cpuUsage();
    process.send!({status,...m,processCpuMs:(full.user+full.system)/1000,ms:now()-t,cpuMs:cpu(base),peakKiB:process.resourceUsage().maxRSS});
    process.disconnect();
  });
  process.send!({phase:"ready"});
}
if(process.send && process.env.NODE_ENV==="test" && process.env.EXECUTIVE_D1) void main();
