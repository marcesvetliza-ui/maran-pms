import { capture,calculate,readOriginal,preserveObserved,type Metrics,type Historical,type RemoteSource,type CaptureKey } from './d4-runtime';
import type { Scope,HotelInputsV2 } from './d1-contract';
const actualNow=Date.now.bind(Date);
const deliver=(message:object)=>new Promise<void>((resolve,reject)=>
  process.send!(message,undefined,undefined,(error:Error|null)=>error?reject(Error('ipc_delivery_failed')):resolve()));
export type Job =
  {kind:'read';source:RemoteSource;scope:Scope;cut:string} |
  {kind:'capture';source:RemoteSource;historical:Historical;key:CaptureKey} |
  {kind:'preserve';historical:Historical;key:CaptureKey;input:HotelInputsV2} |
  {kind:'calculate';historical:Historical;captureId:string;revision:number};

if(process.env.NODE_ENV==='test' && process.send) {
  process.once('message',async(job:Job)=>{
    const metrics:Metrics={};const cpu=process.cpuUsage(),begin=performance.now();
    const phase=(name:string)=>process.send!({phase:name,at:actualNow()});
    try {
      let status:string,input:HotelInputsV2|undefined;
      if(job.kind==='read') {
        input=await readOriginal(job.source,job.scope,job.cut,metrics,async()=>{phase('reading');});
        phase('sourceClosed');status='observed';
      } else if(job.kind==='capture') {
        status=await capture(job.historical,job.source,job.key,metrics,undefined,async name=>{phase(name);});
      } else if(job.kind==='preserve') {
        phase('preserving');status=await preserveObserved(job.historical,job.input,job.key,metrics);
      } else if(job.kind==='calculate') {
        if('source' in job || 'input' in job)throw Error('unexpected_source');
        phase('calculating');status=await calculate(job.historical,job.captureId,job.revision,metrics);
      } else throw Error('job_kind');
      const used=process.cpuUsage(cpu);
      Object.assign(metrics,{jobMs:performance.now()-begin,jobCpuMs:(used.user+used.system)/1000,
        rssBytes:process.memoryUsage().rss,peakKiB:process.resourceUsage().maxRSS});
      await deliver({status,metrics,input,at:actualNow()});
    } catch(error) {
      const code=(error as {code?:unknown})?.code;
      const message=error instanceof Error?error.message:'';
      const reason=typeof code==='string' && /^[A-Z0-9]{5}$/.test(code)?'db_'+code:
        /^[a-z_]{1,70}$/.test(message)?message:'job_failure';
      await deliver({status:'failed',reason,metrics,at:actualNow()}).catch(()=>{});process.exitCode=1;
    } finally {if(process.connected)process.disconnect();}
  });
  process.send!({phase:'ready',at:actualNow()});
}
