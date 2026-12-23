import {createHash,randomUUID} from 'node:crypto';
import {deflateRawSync} from 'node:zlib';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import type pg from 'pg';

/** Bounded, checksummed stdout chunks survive worker exits. External export is
 * still required before project deletion; Railway logs are not our backup. */
export function evidenceWriter(dest:string,write:(line:string)=>void=console.log) {
  mkdirSync(dest,{recursive:true});let sequence=0;const run=randomUUID();
  return (event:string,value:unknown)=>{
    if(!/^[a-z-]+$/.test(event))throw Error('evidence_event');
    const body=JSON.stringify(value),id=++sequence;
    const sha256=createHash('sha256').update(body).digest('hex');
    const data=deflateRawSync(Buffer.from(body)).toString('base64');
    const total=Math.ceil(data.length/5000);
    writeFileSync(join(dest,String(id).padStart(7,'0')+'-'+event+'.json'),body+'\n');
    for(let i=0;i<total;i++)write('D4 '+JSON.stringify({event,run,id,sha256,chunk:i,total,
      encoding:'deflate-raw+base64',data:data.slice(i*5000,(i+1)*5000)}));
  };
}

export async function fingerprint(db:pg.Pool) {
  const tables=['rooms','room_types','reservations','maintenance_blocks','rate_plans','group_reservation_links',
    'group_room_blocks','group_charges','cash_shifts','cash_movements','guests','executive_control','executive_capture_access'];
  const out:Record<string,string>={};
  for(const t of tables)out[t]=(await db.query('SELECT md5(coalesce(string_agg(j,\'\' ORDER BY j),\'\')) hash FROM '+
    '(SELECT row_to_json(x)::text j FROM public.'+t+' x) y')).rows[0].hash;
  return out;
}

export async function postgresStats(db:pg.Pool) {
  return (await db.query('SELECT clock_timestamp() at,numbackends,xact_commit,xact_rollback,blks_read,blks_hit,'+
    'temp_files,temp_bytes,deadlocks,conflicts,tup_returned,tup_fetched,tup_inserted,tup_updated,tup_deleted,'+
    'blk_read_time,blk_write_time FROM pg_stat_database WHERE datname=current_database()')).rows[0];
}

export async function tracePostgres(db:pg.Pool) {
  const before=await postgresStats(db),samples:unknown[]=[];
  let running:Promise<void>|undefined,done=false;
  const tick=()=>{
    if(running || done)return;
    running=db.query("SELECT clock_timestamp() at,pid,application_name,state,wait_event_type,wait_event "+
      "FROM pg_stat_activity WHERE datname=current_database() AND application_name<>'d4-monitor' ORDER BY pid")
      .then(r=>{samples.push(r.rows);},()=>{samples.push({unavailable:true});}).finally(()=>{running=undefined;});
  };
  const timer=setInterval(tick,25);tick();
  return async()=>{
    done=true;clearInterval(timer);await running;
    return {before,after:await postgresStats(db),samples,sampleIntervalMs:25,
      limitations:'Transient waits shorter than sampling intervals can be missed. Client SQL time is not server CPU time.'};
  };
}

export async function exportHistory(db:pg.Pool,emit:(event:string,value:unknown)=>void,rooms:number) {
  const inputs=(await db.query('SELECT capture,cut::text,purpose,attempt,payload,stored FROM executive_d4_inputs ORDER BY stored,capture')).rows;
  const outputs=(await db.query('SELECT capture,algorithm,revision,reason,result,computed FROM executive_d4_outputs ORDER BY computed,capture,revision')).rows;
  // Lossless content-addressed factorization. Static synthetic inputs/results
  // are stored once, with every capture's full metadata and exact JSON digest.
  const seen=new Set<string>();
  const content=(body:unknown)=>{
    const text=JSON.stringify(body),sha=createHash('sha256').update(text).digest('hex');
    if(!seen.has(sha)){emit('history-content',{rooms,sha256:sha,body});seen.add(sha);}return sha;
  };
  for(const row of inputs) {
    const {data,...metadata}=row.payload;
    emit('history-input',{rooms,...row,payload:undefined,metadata,keyOrder:Object.keys(row.payload),dataSha256:content(data),
      jsonSha256:createHash('sha256').update(JSON.stringify(row.payload)).digest('hex')});
  }
  for(const row of outputs)emit('history-output',{rooms,...row,result:undefined,resultSha256:content(row.result)});
  emit('history-journal',{rooms,rows:(await db.query('SELECT * FROM executive_d4_journal ORDER BY at,capture,attempt,event')).rows});
  emit('history-size',{rooms,relations:(await db.query("SELECT relname,pg_total_relation_size(oid)::text total,"+
    "pg_indexes_size(oid)::text indexes,pg_relation_size(oid)::text heap FROM pg_class WHERE relname LIKE 'executive_d4_%' AND relkind='r' ORDER BY relname")).rows});
}
