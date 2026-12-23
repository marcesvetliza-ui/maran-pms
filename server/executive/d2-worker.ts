import pg from "pg";
import {calculate,checkUrl,preserve,read,type Request} from "./d1-worker";
import type {HotelInputsV2} from "./d1-contract";
import {diff,meter,observe,pin,stamp} from "./d2-meter";
import {authorize} from "./d1-history";

export type Phase="daily"|"extract"|"transfer"|"write"|"calc";
type Job={phase:Phase;request:Request};
async function start(){
  pin("history");
  const role=process.env.D2_ROLE;
  if(role!=="store" && role!=="calc") throw Error("role");
  checkUrl(process.env.DATABASE_URL!,role);
  if(role==="calc") await import("../db");
  let held:HotelInputsV2|undefined;
  // The diagnostic transfer repeats the same logical payload without inserting a row.
  const wire=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1,connectionTimeoutMillis:1000});
  for(;;){
    const job=await new Promise<Job|false>(resolve=>{
      process.once("message",resolve);
      process.send!({ready:true});
    });
    if(!job) break;
    const {phase,request:r}=job;
    if((phase==="calc")!==(role==="calc") || (phase!=="extract" && phase!=="daily" && r.source)) throw Error("source");
    const m:Record<string,unknown>={};
    const hist=observe(m,"2-3"),before=meter(),cpu=process.cpuUsage(),begin=stamp();
    if(process.env.EXECUTIVE_D3_TEST && (phase==="extract" || phase==="daily")){
      const {trace}=await import("./d3-trace");
      const source=async()=>{
        const events:unknown[]=[];
        const stats:Record<string,unknown>={};
        const open=stamp();
        const input=await read(r,stats,c=>{
          trace(c,events);
          return observe(stats,"0-1")(c);
        });
        m.source={open,close:stamp(),events,...stats};
        return input;
      };
      if(phase==="extract") await source();
      else if(await preserve(r,m,source,hist)!=="complete") throw Error("daily");
    } else if(phase==="extract"){
      held=await read(r,m,observe(m,"0-1"));
    } else if(phase==="calc"){
      if(await calculate(r,m,hist)!=="calculated") throw Error("calc");
    } else {
      if(!held || held.cut!==r.cut || held.scope.dataset!==r.scope.dataset) throw Error("input");
      if(phase==="transfer"){
        const t=stamp(),body=JSON.stringify(held);
        m.encodeMs=stamp()-t;
        const c=await wire.connect();
        try {
          const finish=hist(c);
          await authorize(c,r.scope);
          const b=stamp();
          const {rows}=await c.query("SELECT octet_length($1::text) n",[body]);
          m.roundTripMs=stamp()-b;
          m.bytes=Buffer.byteLength(body);
          if(rows[0].n!==m.bytes) throw Error("bytes");
          finish();
        } finally {c.release();}
      } else {
        if(phase!=="write" || await preserve(r,m,async()=>held!,hist)!=="complete") throw Error("write");
        held=undefined;
      }
    }
    const end=stamp(),used=process.cpuUsage(cpu);
    process.send!({phase,begin,end,ms:end-begin,cpuMs:(used.user+used.system)/1000,...diff(before,meter()),...m});
  }
  await wire.end();
  if(role==="calc") await (await import("../db")).pool.end();
  process.disconnect();
}
if(process.send && process.env.EXECUTIVE_D2_TEST && process.env.NODE_ENV==="test") void start();
