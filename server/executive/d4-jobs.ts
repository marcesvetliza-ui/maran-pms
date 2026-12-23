import {fork} from 'node:child_process';
import type {Job} from './d4-job.entry';
import type {HotelInputsV2} from './d1-contract';
import type {Metrics} from './d4-runtime';
export type Reply={status:string;metrics:Metrics;input?:HotelInputsV2;at:number;reason?:string};
export type PhaseEvent={phase:string;at:number};

/** Each job exits. The calculator's process receives only historical access.
 * The HTTP coordinator never sends administrative or control-plane secrets. */
export function executeJob(job:Job,observe:(event:PhaseEvent)=>void=()=>{},signal?:AbortSignal):Promise<Reply> {
  if(signal?.aborted)return Promise.reject(Error('job_cancelled'));
  const env:NodeJS.ProcessEnv={PATH:process.env.PATH,NODE_ENV:'test'};
  if(job.kind==='calculate')env.DATABASE_URL=job.historical.url;
  const child=fork(new URL('./d4-job.entry.ts',import.meta.url),[],{
    execArgv:['--max-old-space-size=512','--import','tsx'],stdio:['ignore','ignore','pipe','ipc'],env
  });
  return new Promise((resolve,reject)=>{
    let reply:Reply|undefined;
    let diagnostic='';
    child.stderr?.on('data',chunk=>{if(diagnostic.length<8192)diagnostic+=String(chunk).slice(0,8192-diagnostic.length);});
    const stop=()=>{child.kill('SIGKILL');};
    const timer=setTimeout(stop,30000);signal?.addEventListener('abort',stop,{once:true});
    const clean=()=>{clearTimeout(timer);signal?.removeEventListener('abort',stop);};
    child.once('error',error=>{clean();reject(error);});
    child.on('message',message=>{
      const m=message as Reply & PhaseEvent;
      try {
        if(m.phase==='ready')child.send(job);
        else if(m.phase)observe({phase:m.phase,at:m.at});
        else if(typeof m.status==='string' && m.metrics)reply=m;
      }
      catch {stop();}
    });
    child.once('close',(_code,termination)=>{
      clean();
      if(reply && !termination)resolve(reply);
      else {
        const code=diagnostic.match(/\b(ERR_[A-Z_]+)\b/)?.[1] ??
          (/heap limit|heap out of memory/i.test(diagnostic)?'memory_limit':'unknown');
        const module=diagnostic.match(/Cannot find package '([@a-zA-Z0-9_./-]+)'/)?.[1];
        reject(Error(signal?.aborted?'job_cancelled':'job_interrupted:'+code+':exit_'+_code+':signal_'+termination+(module?':'+module:'')));
      }
    });
  });
}
