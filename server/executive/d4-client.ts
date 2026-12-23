import type {PhaseEvent,Reply} from './d4-jobs';

export function workerClient(base:string,secret:string,fixture=false) {
  const u=new URL(base);
  if(!secret || secret.length<32 || u.username || u.password || u.search || u.hash || u.pathname!=='/' ||
    (!fixture && base!=='http://executive-worker.railway.internal:8080') ||
    (fixture && (process.env.NODE_ENV!=='test' || process.env.RAILWAY_PROJECT_ID || u.hostname!=='127.0.0.1')))
    throw Error('private_worker_required');
  const request=(path:string,body?:unknown)=>fetch(base+path,{method:body===undefined?'GET':'POST',
    headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},
    body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(65000)});
  return {
    async register(hotel:unknown){const r=await request('/register',hotel);if(!r.ok)throw Error('worker_register');},
    async clock() {
      const before=Date.now(),r=await request('/clock');if(!r.ok)throw Error('worker_clock');
      const {now}=await r.json() as {now:number},after=Date.now();
      if(!Number.isFinite(now))throw Error('worker_clock');
      return {offsetMs:now-(before+after)/2,uncertaintyMs:(after-before)/2,before,after};
    },
    async cancel(){const r=await request('/cancel',{});if(!r.ok)throw Error('worker_cancel');},
    async job(body:unknown,observe:(e:PhaseEvent)=>void=()=>{}) {
      const r=await request('/job',body);
      if(!r.ok || !r.body)throw Error('worker_http_'+r.status);
      const reader=r.body.getReader(),decoder=new TextDecoder();
      let pending='',reply:Reply|undefined,total=0;
      const phases:PhaseEvent[]=[];
      const line=(value:string)=>{
        if(!value.trim())return;
        const event=JSON.parse(value) as Reply & PhaseEvent;
        if(event.phase){const e={phase:event.phase,at:event.at};phases.push(e);observe(e);}
        else if(event.status)reply=event;
        else throw Error('worker_protocol');
      };
      try {
        for(;;) {
          const {done,value}=await reader.read();if(done)break;
          total+=value.length;if(total>65536)throw Error('worker_response_limit');
          pending+=decoder.decode(value,{stream:true});
          for(let i;(i=pending.indexOf('\n'))>=0;){line(pending.slice(0,i));pending=pending.slice(i+1);}
        }
        pending+=decoder.decode();line(pending);
        if(!reply)throw Error('worker_incomplete');
        return {reply,phases};
      } finally {reader.releaseLock();}
    }
  };
}
