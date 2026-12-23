import {fork} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import type {Receipt} from './d4-watchdog';
export type ProbeEvent={op:string;begin:number;end:number;ms:number;storageMs:number;sqlClientMs:number;queries:number;cpuMs:number};
export type ProbeReply={id:string;status:string;error?:string;events?:ProbeEvent[];result?:unknown;
  cpuMs?:number;rssBytes?:number;peakKiB?:number;eventLoopMaxMs?:number;gc?:unknown[];diagnostics?:unknown};

export function startProbe(sourceUrl:string,rooms:number,transport:'fixture'|'railway-private',receipt?:Receipt) {
  const child=fork(new URL('./d4-probe.entry.ts',import.meta.url),[],{
    execArgv:['--max-old-space-size=768','--import','tsx'],stdio:['ignore','ignore','ignore','ipc'],
    env:{PATH:process.env.PATH,NODE_ENV:'test',DATABASE_URL:sourceUrl,D4_ROOMS:String(rooms),
      D4_PROBE_TRANSPORT:transport,...receipt?{D4_RECEIPT:JSON.stringify(receipt),RAILWAY_PROJECT_ID:process.env.RAILWAY_PROJECT_ID}:{}}
  });
  const pending=new Map<string,{resolve:(x:ProbeReply)=>void;reject:(e:Error)=>void;timer:NodeJS.Timeout}>();
  let readyResolve!:()=>void,readyReject!:(e:Error)=>void;
  const ready=new Promise<void>((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});
  const boot=setTimeout(()=>{child.kill('SIGKILL');readyReject(Error('probe_startup_timeout'));},30000);
  child.on('message',message=>{
    const m=message as ProbeReply & {phase?:string};
    if(m.phase==='ready'){clearTimeout(boot);readyResolve();return;}
    if(m.error && !m.id){clearTimeout(boot);readyReject(Error(m.error));return;}
    const job=pending.get(m.id);if(!job)return;
    clearTimeout(job.timer);pending.delete(m.id);if(m.error)job.reject(Error(m.error));else job.resolve(m);
  });
  child.once('error',error=>{clearTimeout(boot);readyReject(error);});
  child.once('close',()=>{
    clearTimeout(boot);readyReject(Error('probe_closed'));
    for(const job of pending.values()){clearTimeout(job.timer);job.reject(Error('probe_closed'));}pending.clear();
  });
  const call=async(kind:'cycle'|'oracle'|'stop',orders?:readonly (readonly string[])[])=>{
    await ready;
    const id=randomUUID();
    return new Promise<ProbeReply>((resolve,reject)=>{
      const timer=setTimeout(()=>{pending.delete(id);child.kill('SIGKILL');reject(Error('probe_timeout'));},30000);
      pending.set(id,{resolve,reject,timer});child.send({id,kind,orders,cut:'2027-03-01'});
    });
  };
  return {ready,call,kill:()=>child.kill('SIGKILL')};
}
