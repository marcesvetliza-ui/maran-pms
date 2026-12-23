import assert from 'node:assert/strict';
import {mock} from 'node:test';
import {PerformanceObserver,monitorEventLoopDelay} from 'node:perf_hooks';
import {d4Operations} from './d4-authority';
import {checkPreparerUrl} from './d4-bootstrap';
const actualNow=Date.now.bind(Date);
type Request={id:string;kind:'cycle'|'oracle'|'stop';orders?:string[][];cut?:string};

/** Synthetic storage probes with serialization. Check-in/out here cover state
 * writes only; this is deliberately not described as the full reception API. */
async function main() {
  if(process.env.NODE_ENV!=='test' || !process.send || !process.env.DATABASE_URL)return;
  const transport=process.env.D4_PROBE_TRANSPORT;
  if(transport!=='fixture' && transport!=='railway-private')throw Error('probe_transport');
  checkPreparerUrl(process.env.DATABASE_URL,'source',transport,Number(process.env.D4_ROOMS),
    process.env.D4_RECEIPT?JSON.parse(process.env.D4_RECEIPT):undefined);
  const {storage}=await import('../db-storage');
  const {pool,withDatabaseTransaction,withReadOnlyDatabaseTransaction}=await import('../db');
  pool.options.application_name='d4-pms-probe';
  const {compute}=await import('./d1-worker');
  const {addCalendarDays}=await import('@shared/nightAuditDate');
  const gc:{at:number;ms:number}[]=[];
  const observer=new PerformanceObserver(list=>{
    for(const e of list.getEntries())gc.push({at:performance.timeOrigin+e.startTime,ms:e.duration});
  });
  observer.observe({entryTypes:['gc']});
  let sqlMs=0,queries=0,serial=0;
  const traced=new WeakSet<object>();
  pool.on('acquire',client=>{
    if(traced.has(client))return;traced.add(client);
    client.query=new Proxy(client.query,{apply(fn,self,args){
      const begin=performance.now(),result=Reflect.apply(fn,self,args);
      if(result && typeof result.finally==='function')return result.finally(()=>{
        sqlMs+=performance.now()-begin;queries++;
      });
      return result;
    }});
  });
  const existing=(await pool.query('SELECT min(id) id FROM reservations')).rows[0].id as string;
  let busy=false;
  process.on('message',async(request:Request)=>{
    if(busy){process.send!({id:request.id,error:'probe_busy'});return;}
    busy=true;
    let lastOperation='initialization';
    try {
      if(request.kind==='stop') {
        observer.disconnect();await pool.end();process.send!({id:request.id,status:'stopped'});process.disconnect();return;
      }
      const cut=request.cut??'2027-03-01';
      if(!/^2027-\d\d-\d\d$/.test(cut))throw Error('cut');
      mock.timers.enable({apis:['Date'],now:Date.parse(cut+'T07:30Z')});
      if(request.kind==='oracle') {
        let client!:import('pg').PoolClient;pool.once('acquire',c=>{client=c;});
        const result=await withReadOnlyDatabaseTransaction(()=>compute(client,cut));
        process.send!({id:request.id,status:'oracle',result});return;
      }
      if(request.kind!=='cycle' || !request.orders?.length || request.orders.length>3)throw Error('orders');
      const events:Record<string,unknown>[]=[];
      gc.length=0;const lag=monitorEventLoopDelay({resolution:1});lag.enable();
      const began=actualNow(),base=process.cpuUsage();
      try {
        for(const order of request.orders) {
          if(!order.length || order.some(op=>!d4Operations.includes(op as typeof d4Operations[number])))throw Error('operation');
          const rollback=Error('rollback synthetic probes');
          try {
            await withDatabaseTransaction(async()=>{
              let made:string|undefined;
              const create=()=>{
                const id=++serial,arrival=addCalendarDays('2032-01-01',id*3);
                return storage.createReservation({createdAt:new Date(),guestId:'qa',reservationCode:'d4-'+id,
                  roomTypeId:'t1',roomId:'lab1',checkInDate:arrival,checkOutDate:addCalendarDays(arrival,2),nights:2,
                  status:'confirmed',baseRatePerNight:'10500.00',finalRatePerNight:'10500.00',totalRoomAmount:'21000.00'});
              };
              for(const op of order) {
                lastOperation=op;
                if(['modify','checkIn','checkOut'].includes(op) && !made)made=(await create()).id;
                const begin=actualNow(),t=performance.now(),cpu=process.cpuUsage(),sql=sqlMs,n=queries;
                let value;
                switch(op) {
                  case 'planning':value=await storage.getPlanningData(cut,addCalendarDays(cut,14));break;
                  case 'availability':value=await storage.checkOverbooking('lab1',cut,addCalendarDays(cut,14));break;
                  case 'lookup':value=await storage.getReservation(existing);assert.ok(value);break;
                  case 'create':value=await create();made=value.id;break;
                  case 'modify':value=await storage.updateReservation(made!,{notes:'Synthetic'});break;
                  case 'checkIn':value=await storage.updateReservation(made!,{status:'checked_in'});break;
                  case 'checkOut':value=await storage.updateReservation(made!,{status:'checked_out',checkedOutAt:new Date()});break;
                  case 'cashRead':value=await storage.getCashMovements('test-shift');assert.ok(value.length);break;
                  case 'cashWrite':value=await storage.createCashMovement({area:'recepcion',paymentMethod:'cash',sourceType:'manual',amount:'123.45'});break;
                  default:throw Error('operation');
                }
                const storageMs=performance.now()-t;JSON.stringify(value);
                const used=process.cpuUsage(cpu);
                events.push({op,begin,end:actualNow(),ms:performance.now()-t,storageMs,
                  sqlClientMs:sqlMs-sql,queries:queries-n,cpuMs:(used.user+used.system)/1000});
              }
              throw rollback;
            });
          } catch(error){if(error!==rollback)throw error;}
        }
        const used=process.cpuUsage(base);
        process.send!({id:request.id,status:'complete',events,gc,begin:began,end:actualNow(),
          cpuMs:(used.user+used.system)/1000,rssBytes:process.memoryUsage().rss,
          peakKiB:process.resourceUsage().maxRSS,eventLoopMaxMs:lag.max/1e6});
      } finally {lag.disable();}
    } catch(error) {
      const code=(error as {code?:unknown;response?:{code?:unknown}})?.code ??
        (error as {response?:{code?:unknown}})?.response?.code;
      const safeCode=typeof code==='string' && /^[A-Z0-9_]{1,30}$/.test(code)?code:'unknown';
      process.send!({id:request.id,error:'probe_failed_'+lastOperation+'_'+safeCode});
    }
    finally {mock.timers.reset();busy=false;}
  });
  process.send!({phase:'ready',scope:'storage-and-serialization; reception state writes only'});
}
void main().catch(()=>{process.send?.({error:'probe_startup'});process.exitCode=1;});
