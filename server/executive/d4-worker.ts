import {createServer,type IncomingMessage,type ServerResponse} from 'node:http';
import {timingSafeEqual} from 'node:crypto';
import {executeJob,type Reply} from './d4-jobs';
import {checkConnection,type CaptureKey} from './d4-runtime';
import type {PreparedHotel} from './d4-bootstrap';
import type {HotelInputsV2} from './d1-contract';

export function privateAuth(header:string|undefined,secret:string) {
  if(secret.length<32 || !header)return false;
  const a=Buffer.from(header),b=Buffer.from('Bearer '+secret);
  return a.length===b.length && timingSafeEqual(a,b);
}
export async function readBody(req:IncomingMessage) {
  let bytes=0;const parts:Buffer[]=[];
  for await(const chunk of req) {
    bytes+=chunk.length;if(bytes>65536)throw Error('request_limit');parts.push(Buffer.from(chunk));
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8')) as Record<string,unknown>;
}
export function workerServer(secret:string,expiresAt:number,fixture=false) {
  if(fixture && (process.env.NODE_ENV!=='test' || process.env.RAILWAY_PROJECT_ID))throw Error('local_fixture_only');
  const transport=fixture?'fixture':'railway-private';
  const hotels=new Map<number,PreparedHotel>(),lastInput=new Map<number,HotelInputsV2>();
  let active:AbortController|undefined;
  const response=(res:ServerResponse,status:number,data:unknown)=>{
    res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data));
  };
  const server=createServer(async(req,res)=>{
    if(req.url==='/health' && req.method==='GET')return response(res,200,{synthetic:true,role:'worker'});
    if(!privateAuth(req.headers.authorization,secret))return response(res,403,{error:'denied'});
    if(Date.now()>=expiresAt)return response(res,409,{error:'lease_expired'});
    try {
      if(req.url==='/clock' && req.method==='GET')return response(res,200,{now:Date.now()});
      if(req.url==='/register' && req.method==='POST') {
        if(active)return response(res,409,{error:'busy'});
        const h=await readBody(req) as unknown as PreparedHotel;
        if(![66,150,300].includes(h.rooms) || h.scope.environment!=='synthetic' ||
          h.source.transport!==transport || h.store.transport!==transport || h.calc.transport!==transport)
          throw Error('hotel');
        checkConnection(h.source.url,'read',transport);checkConnection(h.store.url,'store',transport);checkConnection(h.calc.url,'calc',transport);
        if(hotels.has(h.rooms))throw Error('already_registered');
        hotels.set(h.rooms,h);return response(res,200,{registered:h.rooms});
      }
      if(req.url==='/cancel' && req.method==='POST') {
        active?.abort();return response(res,200,{cancelled:Boolean(active)});
      }
      if(req.url!=='/job' || req.method!=='POST')return response(res,404,{error:'route'});
      if(active)return response(res,409,{error:'busy'});
      const r=await readBody(req),h=hotels.get(Number(r.rooms));
      if(!h || !['idle','read','preserve','calculate','cycle'].includes(String(r.kind)))throw Error('job');
      if(active)return response(res,409,{error:'busy'});
      if(Date.now()+30000>=expiresAt)return response(res,409,{error:'lease_ending'});
      active=new AbortController();
      const running=active;
      res.writeHead(200,{'Content-Type':'application/x-ndjson','Cache-Control':'no-store'});
      res.flushHeaders();
      const send=(data:unknown)=>res.write(JSON.stringify(data)+'\n');
      const phase=(event:{phase:string;at:number})=>send(event);
      const key=r.key as CaptureKey;
      let reply:Reply;
      try {
        if(r.kind==='idle') {
          phase({phase:'reading',at:Date.now()});reply={status:'idle',metrics:{},at:Date.now()};
        } else if(r.kind==='read') {
          reply=await executeJob({kind:'read',source:h.source,scope:h.scope,cut:String(r.cut)},phase,running.signal);
          if(reply.input)lastInput.set(h.rooms,reply.input);
        } else if(r.kind==='preserve') {
          const input=lastInput.get(h.rooms);if(!input)throw Error('missing_detached_input');
          reply=await executeJob({kind:'preserve',historical:h.store,input,key},phase,running.signal);
        } else if(r.kind==='calculate') {
          reply=await executeJob({kind:'calculate',historical:h.calc,captureId:String(r.captureId),revision:Number(r.revision)},phase,running.signal);
        } else {
          reply=await executeJob({kind:'capture',source:h.source,historical:h.store,key},phase,running.signal);
          if(['complete','duplicate'].includes(reply.status)) {
            const calc=await executeJob({kind:'calculate',historical:h.calc,captureId:key.id,revision:1},phase,running.signal);
            reply={...calc,metrics:{...reply.metrics,...calc.metrics,
              captureJobMs:reply.metrics.jobMs,
              jobCpuMs:Number(reply.metrics.jobCpuMs??0)+Number(calc.metrics.jobCpuMs??0),
              peakKiB:Math.max(Number(reply.metrics.peakKiB??0),Number(calc.metrics.peakKiB??0))}};
          }
        }
        send({status:reply.status,reason:reply.reason,metrics:reply.metrics,at:reply.at});
      } catch(error) {
        const reason=error instanceof Error && /^[A-Za-z0-9_:@./-]{1,120}$/.test(error.message)?error.message:'worker_failure';
        send({status:'failed',reason,metrics:{},at:Date.now()});
      }
      finally {active=undefined;res.end();}
    } catch {if(!res.headersSent)response(res,400,{error:'invalid_request'});else res.end();}
  });
  const timer=setTimeout(()=>{active?.abort();server.close();},Math.max(0,expiresAt-Date.now()));
  server.requestTimeout=5000;server.headersTimeout=5000;server.keepAliveTimeout=5000;server.maxConnections=4;
  server.once('close',()=>clearTimeout(timer));
  return server;
}
