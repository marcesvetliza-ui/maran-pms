import {readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import type pg from "pg";

export const stamp=()=>Number(process.hrtime.bigint())/1e6;
const status=(pid:number)=>readFileSync("/proc/"+pid+"/status","utf8");
export const affinity=(pid:number)=>status(pid).match(/Cpus_allowed_list:\s*(\S+)/)![1];
export function pin(side:"pms"|"history"){
  if(process.env.NODE_ENV!=="test" || !process.env.EXECUTIVE_D2_TEST) throw Error("lab only");
  const cpus=side==="pms"?"0,1":"2,3";
  execFileSync("taskset",["-apc",cpus,String(process.pid)]);
  if(affinity(process.pid)!==(side==="pms"?"0-1":"2-3")) throw Error("CPU affinity");
}
export function meter(pid=process.pid){
  const lines=readFileSync("/proc/"+pid+"/io","utf8");
  const stat=readFileSync("/proc/"+pid+"/stat","utf8");
  const cols=stat.slice(stat.lastIndexOf(")")+2).split(" ");
  return {
    ticks:Number(cols[11])+Number(cols[12]),
    rssKiB:Number(status(pid).match(/VmRSS:\s*(\d+)/)![1]),
    readBytes:Number(lines.match(/^read_bytes: (\d+)/m)![1]),
    writeBytes:Number(lines.match(/^write_bytes: (\d+)/m)![1])
  };
}
export function diff(a:ReturnType<typeof meter>,b:ReturnType<typeof meter>){
  return {ticks:b.ticks-a.ticks,rssKiB:b.rssKiB,readBytes:b.readBytes-a.readBytes,writeBytes:b.writeBytes-a.writeBytes};
}
export function observe(m:Record<string,unknown>,cpus:string){
  return (c:pg.PoolClient)=>{
    const pid=(c as any).processID,stream=(c as any).connection.stream;
    if(affinity(pid)!==cpus) throw Error("PG affinity");
    const start=meter(pid),rx=stream.bytesRead,tx=stream.bytesWritten;
    return ()=>Object.assign(m,{backend:{...diff(start,meter(pid)),cpus,rx:stream.bytesRead-rx,tx:stream.bytesWritten-tx}});
  };
}
