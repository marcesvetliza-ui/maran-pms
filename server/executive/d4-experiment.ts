import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {join} from 'node:path';
import {d4Operations,d4Scenarios,mayStart} from './d4-authority';
import {workerClient} from './d4-client';
import type {startProbe,ProbeReply} from './d4-probes';
import type {PhaseEvent} from './d4-jobs';

export const protocol=JSON.parse(readFileSync(new URL('./d4-protocol.json',import.meta.url),'utf8')) as {
  version:string;seed:number;pairedBlocks:number;cyclesPerArm:number;warmupCycles:number;
  dailyPairs:number;dailyWindowSeconds:number;dailyOperations:number;normalHours:number;peakHours:number;
  calibrationDeadlineMinutes:number;profileDeadlineMinutes:number;[key:string]:unknown};
export function random(seed:number) {let x=seed>>>0;return ()=>{x=(Math.imul(1664525,x)+1013904223)>>>0;return (x+.5)/4294967296;};}
export function agenda(seed:number,cycles=3) {
  const rand=random(seed),shuffle=(items:readonly string[])=>{
    const a=[...items];for(let i=a.length-1;i>0;i--){const j=Math.floor(rand()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;
  };
  return Array.from({length:cycles},()=>shuffle(d4Operations));
}
export type Pair={index:number;activeFirst:boolean;control:ProbeReply;active:ProbeReply;
  worker?:unknown;clock?:unknown;coincidenceRequested?:string;phaseObserved?:boolean};
type Probe=ReturnType<typeof startProbe>;
type Worker=ReturnType<typeof workerClient>;
type Emit=(type:string,data:unknown)=>void;
const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,Math.max(0,ms)));
const now=Date.now;

export async function analyze(file:string,out:string) {
  return new Promise<{calibrated:boolean;comparisons:unknown[];noninferior:boolean}>((resolve,reject)=>{
    const child=spawn('python3',[new URL('./d4-report.py',import.meta.url).pathname,file,out],
      {stdio:['ignore','ignore','ignore'],env:{PATH:process.env.PATH,PYTHONDONTWRITEBYTECODE:'1'}});
    const timer=setTimeout(()=>child.kill('SIGKILL'),180000);
    child.once('error',error=>{clearTimeout(timer);reject(error);});
    child.once('close',code=>{clearTimeout(timer);if(code!==0)reject(Error('report_failed'));
      else {try{resolve(JSON.parse(readFileSync(out,'utf8')));}catch{reject(Error('report_invalid'));}}});
  });
}

export async function paired(options:{rooms:number;kind:'calibration'|typeof d4Scenarios[number];probe:Probe;
  worker:Worker;captureId:string;emit:Emit;firstBillableAt:string;end:number;dest:string;
  fixturePairs?:number;trace?:()=>Promise<()=>Promise<unknown>>}) {
  const {rooms,kind,probe,worker,captureId,emit,end,firstBillableAt,dest}=options;
  if(options.fixturePairs && (process.env.NODE_ENV!=='test' || process.env.RAILWAY_PROJECT_ID))throw Error('fixture_pairs_forbidden');
  const count=options.fixturePairs??protocol.pairedBlocks;
  const seed=protocol.seed+rooms+(['calibration',...d4Scenarios].indexOf(kind)+1)*10000;
  const rand=random(seed),pairs:Pair[]=[];
  mkdirSync(dest,{recursive:true});
  for(let index=0;index<count;index++) {
    if(now()+65000>end || !mayStart('load',now(),firstBillableAt))throw Error('experiment_deadline');
    const orders=agenda(seed+index,protocol.cyclesPerArm),activeFirst=rand()<.5;
    const body=async(active:boolean)=>{
      if(!active || kind==='calibration')return {probe:await probe.call('cycle',orders)};
      const key={id:randomUUID(),cut:'2027-03-01',purpose:'synthetic-benchmark'};
      const jobs:Record<string,object>={idle:{kind:'idle'},extract:{kind:'read',cut:key.cut},
        preserve:{kind:'preserve',key},calculate:{kind:'calculate',captureId,revision:100+index},
        cycle:{kind:'cycle',key},afterClose:{kind:'read',cut:key.cut}};
      const target=kind==='preserve'?'preserving':kind==='calculate'?'calculating':
        kind==='afterClose'?'sourceClosed':'reading';
      let measurement:Promise<ProbeReply>|undefined,observed=false;
      const begin=()=>{if(measurement)return;measurement=probe.call('cycle',orders);};
      const clock=await worker.clock();
      const result=await worker.job({rooms,...jobs[kind]},(event:PhaseEvent)=>{
        if(event.phase===target && !measurement){observed=true;begin();}
      });
      if(!['idle','observed','complete','calculated','duplicate'].includes(result.reply.status))throw Error('worker_arm_failed');
      // A delayed event is retained as non-coincident, never relabelled as overlap.
      if(!measurement)begin();
      return {probe:await measurement!,worker:result,clock,phaseObserved:observed,coincidenceRequested:target};
    };
    const arm=async(active:boolean)=>{
      const finish=await options.trace?.();
      try {const result=await body(active);return {...result,diagnostics:await finish?.()};}
      catch(error){await finish?.();throw error;}
    };
    let a:Awaited<ReturnType<typeof arm>>,b:Awaited<ReturnType<typeof arm>>;
    if(activeFirst){b=await arm(true);a=await arm(false);}else{a=await arm(false);b=await arm(true);}
    const pair:Pair={index,activeFirst,control:{...a.probe,diagnostics:a.diagnostics},active:{...b.probe,diagnostics:b.diagnostics},...'worker' in b?
      {worker:b.worker,clock:b.clock,phaseObserved:b.phaseObserved,coincidenceRequested:b.coincidenceRequested}:{}};
    pairs.push(pair);emit('pair',{rooms,kind,...pair});
  }
  const file=join(dest,rooms+'-'+kind+'.json');
  writeFileSync(file,JSON.stringify({rooms,kind,pairs,complete:true}));
  return {file,pairs};
}

/** Separate low-frequency scenario. Small windows do not establish a daily p95. */
export async function daily(options:{rooms:number;regime:'normal'|'peak';probe:Probe;worker:Worker;emit:Emit;end:number}) {
  const {rooms,regime,probe,worker,emit,end}=options;
  const rand=random(protocol.seed+rooms+(regime==='normal'?40000:50000));
  const rate=protocol.dailyOperations/((regime==='normal'?protocol.normalHours:protocol.peakHours)*3600);
  for(let i=0;i<protocol.dailyPairs;i++) {
    if(now()+15000>end)throw Error('daily_deadline');
    const agenda:{at:number;op:string}[]=[];
    for(let at=-Math.log(rand())/rate;at<protocol.dailyWindowSeconds;at+=-Math.log(rand())/rate)
      agenda.push({at:at*1000,op:d4Operations[Math.floor(rand()*d4Operations.length)]});
    const activeFirst=rand()<.5;
    const arm=async(active:boolean)=>{
      const begin=now();let job:Promise<unknown>|undefined;
      const timer=active?setTimeout(()=>{job=worker.job({rooms,kind:'cycle',key:{id:randomUUID(),cut:'2027-03-01',purpose:'synthetic-benchmark'}})
        .then(value=>({value}),()=>({failed:true}));},2000):undefined;
      const events:unknown[]=[];
      try {
        for(const item of agenda) {
          await sleep(item.at-(now()-begin));const enqueued=now();
          events.push({scheduledAt:begin+item.at,enqueued,...await probe.call('cycle',[[item.op]])});
        }
        await sleep(protocol.dailyWindowSeconds*1000-(now()-begin));
        return {begin,end:now(),events,worker:job?await job:undefined};
      } finally {clearTimeout(timer);}
    };
    let control,active;
    if(activeFirst){active=await arm(true);control=await arm(false);}else{control=await arm(false);active=await arm(true);}
    emit('daily',{rooms,regime,index:i,rate,agenda,activeFirst,control,active});
  }
}
