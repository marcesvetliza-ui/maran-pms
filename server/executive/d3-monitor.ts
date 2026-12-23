import pg from "pg";
import {setTimeout as pause} from "node:timers/promises";
import {stamp} from "./d2-meter";
import {requireFixture} from "./capture-schema";

// Independent loop to avoid sampling only when Planning releases its JS thread.
async function monitor(){
  const url=process.env.D3_SOCKET!;
  requireFixture(url);
  const client=new pg.Client({connectionString:url});
  await client.connect();
  const samples:unknown[]=[];
  let running=true;
  process.on("message",m=>{
    if(m==="stop")running=false;
    if(m==="flush")process.send!({samples:samples.splice(0)});
  });
  process.send!({ready:true});
  while(running){
    const time=stamp();
    const {rows}=await client.query(`SELECT pid,usename LIKE 'lab_read_%' AS reader,
      state='active' AS busy,wait_event_type AS wait,wait_event AS reason,
      CASE WHEN wait_event_type='Lock' THEN pg_blocking_pids(pid) END AS blockers
      FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend'`);
    samples.push({time,n:rows.length,active:rows.filter(r=>r.busy||r.reader)});
    await pause(7);
  }
  await client.end();
  process.disconnect();
}
if(process.send && process.env.NODE_ENV==="test" && process.env.D3_SOCKET)void monitor();
