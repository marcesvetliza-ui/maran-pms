import { Worker } from "node:worker_threads";
import { once } from "node:events";
import {test} from "node:test";
import assert from "node:assert/strict";
import {randomBytes,randomUUID} from "node:crypto";
import {execFileSync} from "node:child_process";
import {statSync} from "node:fs";
import {join} from "node:path";
import pg from "pg";
// @ts-expect-error Temporary cluster on a private Unix socket.
import {createDisposableXeniaPostgres} from "../../script/xenia-control-postgres.mjs";
// @ts-expect-error Offline schema export.
import {exportXeniaPmsSchema} from "../../script/xenia-pms-schema.mjs";
import {setupXeniaPms} from "../xenia-pms/setup";
import {readXeniaPmsConfig} from "../xenia-pms/config";
import {readBackupSnapshot,renderBackupSql} from "../backupSql";
import {prepareExecutive,type Context} from "./base";
import {prepareCapture,captureTables} from "./capture-schema";
import {runLab,tick,type Lab} from "./capture";
import {reconcile} from "./capture-revenue";
import {slotFor,civil,slots} from "./capture-clock";
import {addCalendarDays} from "@shared/nightAuditDate";

const zone="America/Argentina/Buenos_Aires";
const start="2027-03-01";
const plan={zone,time:"04:30",windowMinutes:90,start};
test("Reloj local, medianoche, hora omitida y repetida",()=>{
  const ny={...plan,zone:"America/New_York",time:"02:30"};
  assert.equal(slotFor(ny,"2027-03-14",new Date("2027-03-14T07:30Z")).scheduled,null);
  assert.equal(slotFor({...ny,time:"01:30"},"2027-11-07",new Date("2027-11-07T06:30Z")).scheduled,"2027-11-07T05:30:00.000Z");
  const midnight=new Date("2027-03-01T02:59:00Z");
  assert.equal(civil(zone,midnight),"2027-02-28");
  assert.equal(civil("Asia/Tokyo",midnight),start);
  assert.equal(slotFor(plan,start,new Date(start+"T07:29Z")).state,"early");
  assert.equal(slotFor(plan,start,new Date(start+"T07:31Z")).state,"due");
  assert.equal(slotFor(plan,start,new Date(start+"T09:00Z")).state,"gap");
});

test("Inicio fijo no vence y sólo se revisan 400 días anteriores",()=>{
  for(const age of [400,401,2000]) {
    const today=addCalendarDays(start,age);
    const window=slots(plan,new Date(today+"T07:35Z"));
    assert.equal(window.length,401);
    assert.equal(window[0].cut,addCalendarDays(today,-400));
    assert.equal(window.at(-1)?.cut,today);
    assert.equal(window.at(-1)?.state,"due");
  }
  assert.throws(()=>slots({...plan,start:"2027-02-30"},new Date()),/start/);
});

test("Conciliación exige claves únicas y correspondencia en ambos sentidos",()=>{
  const firm={currency:"ARS",classification:"firm",source:"nightly_pricing",nights:1,
    known:1,estimated:0,missing:0,complimentary:0,knownCents:500,estimatedCents:null} as const;
  const provisional={...firm,classification:"provisional"} as const;
  const bucket={category:"a",name:"A",operational:2,available:2,blocked:0,cells:[firm,provisional]};
  const board={roomsAvailable:2,roomsSold:2,ratedRoomNights:2,estimatedRoomNights:0,
    roomsWithMissingRate:0,totalRevenue:10} as Parameters<typeof reconcile>[4];
  reconcile([bucket],[provisional,firm],2,0,board);
  assert.throws(()=>reconcile([bucket],[firm,firm],2,0,board),/reconciliation/);
  const double={...firm,nights:2,known:2,knownCents:1000};
  assert.throws(()=>reconcile([{...bucket,cells:[firm,firm]}],[double],2,0,board),/reconciliation/);
  const half={...bucket,operational:1,available:1,cells:[firm]};
  assert.throws(()=>reconcile([half,half],[double],2,0,board),/reconciliation/);
  reconcile([half,{...half,category:"b"}],[double],2,0,board);
  assert.throws(()=>reconcile([bucket],[firm,{...provisional,currency:"USD"}],2,0,board),/reconciliation/);
});

async function seed(p:pg.Pool) {
  await p.query(`
    UPDATE rooms SET is_active=false;
    INSERT INTO room_types(id,code,name) SELECT 't'||i,'QA'||i,'Test '||i FROM generate_series(1,10)i;
    INSERT INTO rooms(id,room_number,room_type_id)
      SELECT 'lab'||i,'L'||i,CASE WHEN i=100 THEN 'missing' ELSE 't'||(1+(i-1)%10) END FROM generate_series(1,100)i;
    INSERT INTO maintenance_blocks(room_id,block_from,block_to,blocked_by)
      VALUES ('lab10','2027-03-01','2027-03-03','qa'),('lab10','2027-03-01','2027-03-02','qa');
    INSERT INTO rate_plans(id,name,room_type_id,base_rate,currency) VALUES('usd','QA','t1',10,'USD');
    INSERT INTO reservations(created_at,id,reservation_code,guest_id,room_type_id,room_id,check_in_date,check_out_date,
      nights,status,total_room_amount,pricing_scheme,nightly_pricing,special_rate_reason,rate_plan_id)
    VALUES (now(),'a','a','guest','t1','lab1','2027-03-01','2027-03-02',1,'confirmed',12.34,'nightly_v1',
      '[{"date":"2027-03-01","rateCents":1300,"discountCents":66}]',null,'usd'),
      (now(),'b','b','guest','t2','lab2','2027-03-01','2027-03-03',2,'pending',100.01,'legacy',null,null,null),
      (now(),'c','c','guest','t3','lab3','2027-03-01','2027-03-02',1,'reserved',null,'legacy',null,null,null),
      (now(),'d','d','guest','t4','lab4','2027-03-01','2027-03-02',1,'confirmed',0,'legacy',null,'gift',null),
      (now(),'e','e','guest','t4','lab4','2027-03-01','2027-03-02',1,'cancelled',888,'legacy',null,null,null),
      (now(),'f','f','guest','t6','lab6','2027-03-01','2027-03-02',1,'tentative',null,'legacy',null,null,null);
    INSERT INTO group_reservation_links(group_id,reservation_id) VALUES('g','f');
    INSERT INTO group_room_blocks(group_id,room_type_id,quantity,agreed_rate,block_check_in_date,block_check_out_date)
      VALUES('g','t6',1,9.90,'2027-03-01','2027-03-02');
    INSERT INTO reservations(created_at,reservation_code,guest_id,room_type_id,room_id,check_in_date,check_out_date,nights,status,total_room_amount)
      SELECT now(),'sim'||i,'qa','t1','lab'||(11+i%80),date '2027-03-02'+i/80*7,
        date '2027-03-09'+i/80*7,7,'confirmed',700 FROM generate_series(0,799)i;
    GRANT SELECT ON rooms,room_types,reservations,maintenance_blocks,group_charges,group_reservation_links,
      group_room_blocks,rate_plans TO executive_lab_worker;
    GRANT USAGE ON SCHEMA xenia_pms TO executive_lab_worker;
    GRANT SELECT ON xenia_pms.installation,xenia_pms.recovery_schema,xenia_pms.recovery_state TO executive_lab_worker;
    UPDATE executive_control SET enabled=true;
    INSERT INTO executive_permissions VALUES ('executive_lab_worker',true);
    INSERT INTO executive_capture_access SELECT 'executive_lab_worker',false,oid FROM pg_database WHERE datname=current_database();
  `);
}
test("2A · captura sintética y recuperación", {timeout:240000},async t=>{
  const fixture=createDisposableXeniaPostgres();
  const urls=JSON.parse(fixture.env.XENIA_PROPERTY_DATABASES);
  const db=new pg.Pool({connectionString:urls.aurora});
  const dest=new pg.Pool({connectionString:urls.brisa});
  const worker=new URL(urls.aurora);
  worker.username="executive_lab_worker";
  process.env.DATABASE_URL=worker.href;
  const {pool}=await import("../db");
  let queries=0;
  const statements:{client:pg.PoolClient;text:string}[]=[];
  pool.on("connect",client=>{
    const query=client.query.bind(client);
    client.query=new Proxy(query,{apply(target,receiver,args){
      queries++;
      statements.push({client,text:String(args[0].text??args[0])});
      return Reflect.apply(target,receiver,args);
    }});
  });
  try {
    const schema=exportXeniaPmsSchema();
    const config=readXeniaPmsConfig({NODE_ENV:"test",DATABASE_URL:urls.aurora,XENIA_PMS_MODE:"qa",XENIA_PMS_TEMPLATE:"aurora",
      SESSION_SECRET:randomBytes(40).toString("hex"),XENIA_PMS_PROPERTY_ID:randomUUID(),XENIA_PMS_CLIENT_ID:randomUUID(),
      XENIA_PMS_CLIENT_SECRET:randomBytes(40).toString("hex"),XENIA_PMS_ORIGIN:"http://127.0.0.1:5191",
      XENIA_CONTROL_ORIGIN:"http://127.0.0.1:4186"})!;
    await setupXeniaPms(config,schema);
    await db.query("CREATE ROLE executive_lab_worker LOGIN");
    const {rows:[origin]}=await db.query("SELECT runtime_id,oid::text FROM xenia_pms.recovery_state,pg_database WHERE datname=current_database()");
    const context:Context={hotel:{kind:"xenia",config},dataset:randomUUID(),environment:"synthetic",
      authorizeInstance:async x=>x.oid===origin.oid && x.runtime===origin.runtime_id};
    const lab:Lab={context,enabled:true,schedule:plan,currency:"ARS",horizon:400,maxAttempts:3,totalMs:15000,queryMs:4000,lockMs:500};
    await prepareExecutive(db,context);
    await prepareCapture(db,context);
    await seed(db);
    await prepareCapture(db,context);
    t.mock.timers.enable({apis:["Date"],now:Date.parse(start+"T07:35Z")});
    function at(day:number,hour="07:35") {
      const cut=addCalendarDays(start,day);
      t.mock.timers.setTime(Date.parse(cut+"T"+hour+"Z"));
      return {...lab,schedule:{...plan,start:cut}};
    }
    const photo=async(day:number)=>(await db.query("SELECT payload FROM executive_photos WHERE cut=$1",[addCalendarDays(start,day)])).rows[0]?.payload;
    const logs=async(day:number)=>(await db.query("SELECT status FROM executive_attempts WHERE cut=$1 ORDER BY started",[addCalendarDays(start,day)])).rows.map(r=>r.status);
    const change=async (column:string,value:boolean)=>db.query(column==="allowed"?
      "UPDATE executive_capture_access SET allowed=$1":"UPDATE executive_control SET enabled=$1",[value]);
    await t.test("Apagado, identidad y separación efectiva de roles",async()=>{
      assert.equal(await tick({...lab,enabled:false}),"off");
      assert.equal(queries,0);
      await assert.rejects(tick(lab),/capture denied/);
      await change("allowed",true);
      await assert.rejects(tick({...lab,context:{...context,authorizeInstance:async()=>false}}),/Continuidad/);
      await assert.rejects(tick({...lab,context:{...context,dataset:randomUUID()}}),/Identidad/);
      for(const query of ["UPDATE rooms SET status='dirty'","DELETE FROM reservations","INSERT INTO revenue_pace_snapshots DEFAULT VALUES",
        "UPDATE executive_capture_access SET allowed=true","UPDATE xenia_pms.recovery_state SET state='ready'"])
        await assert.rejects(pool.query(query),{code:"42501"});
      assert.deepEqual(await logs(0),[]);
    });
    await t.test("Conexión de Revenue, corte consistente y clasificación",async()=>{
      statements.length=0;
      let pin:pg.PoolClient|undefined;
      const result=await tick(lab,{beforeRead:async c=>{pin=c;},afterBoard:async()=>{
        await db.query("UPDATE room_types SET name='Renamed' WHERE id='t1'; UPDATE reservations SET total_room_amount=222 WHERE id='b'");
      }});
      assert.equal(result,"complete");
      const first=statements.findIndex(s=>/begin isolation level repeatable read/i.test(s.text));
      const last=statements.findIndex((s,i)=>i>first && /^commit/i.test(s.text));
      assert.ok(first>=0 && last>first);
      const tx=statements.slice(first,last+1);
      assert.ok(tx.every(s=>s.client===pin));
      assert.equal(tx.filter(s=>/from "(rooms|reservations|maintenance_blocks|group_charges|group_reservation_links|group_room_blocks)"/i.test(s.text)).length,6);
      assert.ok(tx.some(s=>/executive_record/.test(s.text)));
      assert.equal(statements.filter(s=>/revenue_pace/.test(s.text)).length,0);
      const p=await photo(0),d=p.days[0];
      assert.equal(p.days.length,400);
      assert.equal(d.available,99);
      assert.equal(d.blocked,1);
      assert.ok(d.categories.some((r:any)=>r.category===null && r.operational===1));
      assert.equal(d.categories.find((r:any)=>r.category==="t1").name,"Test 1");
      assert.equal(d.hotel.find((r:any)=>r.currency==="USD").knownCents,1234);
      assert.equal(d.hotel.find((r:any)=>r.source==="total_room_amount_prorated").estimatedCents,5001);
      assert.equal(d.hotel.find((r:any)=>r.source==="group_block_agreed_rate").estimatedCents,990);
      const pending=d.hotel.find((r:any)=>r.classification==="pending");
      assert.equal(pending.missing,1);
      assert.equal(pending.knownCents,null);
      assert.equal(pending.estimatedCents,null);
      assert.equal(d.hotel.find((r:any)=>r.source==="zero_with_reason").complimentary,1);
      const next=p.days[1];
      const board={roomsAvailable:99,roomsSold:81,ratedRoomNights:81,estimatedRoomNights:81,
        roomsWithMissingRate:0,totalRevenue:8050} as Parameters<typeof reconcile>[4];
      reconcile(next.categories,next.hotel,100,1,board);
      assert.throws(()=>reconcile(next.categories,next.hotel,100,1,{...board,totalRevenue:8050.01}),/reconciliation/);
      assert.throws(()=>reconcile(next.categories,next.hotel,100,2,board),/reconciliation/);
      assert.equal(await tick(lab),"duplicate");
      for(const q of ["UPDATE executive_photos SET version=1","DELETE FROM executive_photos","TRUNCATE executive_photos"])
        await assert.rejects(pool.query(q),{code:"42501"});
      assert.deepEqual(await photo(0),p);
    });
    const operational=async()=>{
      const c=await db.connect();
      try {
        const snapshot=await readBackupSnapshot(c);
        return snapshot.tables.filter(r=>!r.name.startsWith("executive_")).map(r=>[r.name,r.rows.map(row=>JSON.stringify(row)).sort()]);
      } finally { c.release(); }
    };
    // After the fixture's deliberate concurrent tariff and category edits.
    const unchanged=await operational();
    await t.test("Automática sin usuario y cambio de categoría",async()=>{
      const day=at(1);
      const status=await new Promise<string>(resolve=>{
        const stop=runLab(day,value=>{stop();resolve(value);},200);
      });
      assert.equal(status,"complete");
      assert.equal((await photo(1)).days[0].categories.find((c:any)=>c.category==="t1").name,"Renamed");
    });
    await t.test("Dos ejecuciones concurrentes, bloqueo sin espera y reintento",async()=>{
      const day=at(2);
      const client=await db.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,24))",[context.dataset+"/"+day.schedule.start]);
        assert.equal(await tick(day),"busy");
      } finally { await client.query("ROLLBACK"); client.release(); }
      const results=await Promise.all([tick(day),tick(day)]);
      assert.deepEqual(results.sort(),["busy","complete"]);
      assert.ok(await photo(2));
    });
    await t.test("Fallo tras INSERT y caída tras COMMIT",async()=>{
      const day=at(3);
      await assert.rejects(tick(day,{afterInsert:async()=>{throw Error("interrupted");}}),/interrupted/);
      assert.equal(await photo(3),undefined);
      assert.deepEqual(await logs(3),["failed"]);
      await assert.rejects(tick(day,{afterCommit:async()=>{throw Error("crash");}}),/crash/);
      const saved=await photo(3);
      assert.ok(saved);
      assert.deepEqual(await logs(3),["failed","running"]);
      assert.equal(await tick(day),"duplicate");
      assert.deepEqual(await logs(3),["failed","complete"]);
      assert.deepEqual(await photo(3),saved);
    });
    await t.test("Revocación y apagado concurrentes antes del guardado",async()=>{
      const day=at(4);
      for(const col of ["allowed","enabled"]) {
        await assert.rejects(tick(day,{afterBoard:async()=>{await change(col,false);}}),{code:"40001"});
        assert.equal(await photo(4),undefined);
        await assert.rejects(tick(day),/capture denied/);
        await change(col,true);
      }
      assert.equal(await tick(day),"complete");
      assert.deepEqual(await logs(4),["failed","failed","complete"]);
    });
    await t.test("Cancelación, límite de consulta, duración total y tope de reintentos",async()=>{
      const day=at(5);
      const controller=new AbortController();
      await assert.rejects(tick(day,{beforeRead:async()=>controller.abort()},controller.signal),{name:"AbortError"});
      await assert.rejects(tick({...day,queryMs:150,lockMs:100},{beforeRead:async c=>{await c.query("SELECT pg_sleep(2)");}}),{code:"57014"});
      await assert.rejects(tick(day,{beforeRead:async c=>{await c.query("SELECT 1/0");}}),{code:"22012"});
      assert.equal(await tick(day),"exhausted");
      assert.deepEqual(await logs(5),["failed","failed","failed"]);
      assert.equal(await photo(5),undefined);
      assert.equal(pool.totalCount,pool.idleCount);
      assert.equal((await db.query("SELECT FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database())")).rowCount,0);
    });
    await t.test("Huecos tras parada, sin reconstruir fechas y zona incompatible",async()=>{
      const day=at(7,"23:00");
      day.schedule.start=addCalendarDays(start,6);
      day.schedule.zone="Asia/Tokyo";
      day.schedule.time="08:00";
      await assert.rejects(tick(day),/Revenue civil date/);
      assert.deepEqual(await logs(6),["gap"]);
      assert.deepEqual(await logs(7),["gap"]);
      assert.deepEqual(await logs(8),["failed"]);
      assert.equal(await photo(6),undefined);
      assert.equal(await photo(8),undefined);
      await assert.rejects(tick(day),/Revenue civil date/);
      assert.deepEqual(await logs(6),["gap"]);
    });
    await t.test("Supervisión conserva causa y etapa incluso al agotar los intentos",{timeout:10000},async()=>{
      const day=at(44,"23:00");
      day.schedule.zone="Asia/Tokyo";
      day.schedule.time="08:00";
      const events:string[][]=[];
      await new Promise<void>(resolve=>{
        const stop=runLab(day,(status,reason?:string)=>{
          events.push([status,reason??""]);
          if(events.length===4){stop();resolve();}
        },100);
      });
      const reasons=(await db.query("SELECT reason FROM executive_attempts WHERE cut=$1",[addCalendarDays(start,45)])).rows;
      const expected="calendar:REVENUE_CIVIL_DATE";
      assert.deepEqual(reasons.map(r=>r.reason),[expected,expected,expected]);
      assert.deepEqual(events,["error","error","error","exhausted"].map(status=>[status,expected]));
    });
    await t.test("Timeout del diario durante autorización y reutilización del pool",async()=>{
      const day=at(43);
      const slow={...context,authorizeInstance:async()=>{
        await new Promise(r=>setTimeout(r,650));
        return true;
      }};
      await assert.rejects(tick({...day,context:slow,totalMs:350,queryMs:250,lockMs:100}),{code:"25P04"});
      assert.deepEqual(await logs(43),[]);
      assert.equal(await tick(day),"complete");
      assert.equal(pool.idleCount,pool.totalCount);
    });
    await t.test("Códigos de valoración y conciliación sin mensajes ni códigos arbitrarios",async()=>{
      const day=at(46);
      await db.query("UPDATE reservations SET rate_plan_id='absent' WHERE reservation_code='sim480'");
      try {
        await assert.rejects(tick(day),/unknown currency/);
      } finally {
        await db.query("UPDATE reservations SET rate_plan_id=NULL WHERE reservation_code='sim480'");
      }
      await assert.rejects(tick(day,{afterBoard:async()=>{throw Error("reconciliation");}}),/reconciliation/);
      const sensitive=Object.assign(Error("private fixture text"),{code:"ABCDE"});
      await assert.rejects(tick(day,{beforeRead:async()=>{throw sensitive;}}),/private fixture/);
      const {rows}=await db.query("SELECT reason FROM executive_attempts WHERE cut=$1 ORDER BY started",[day.schedule.start]);
      assert.deepEqual(rows.map(r=>r.reason),["valuation:MISSING_CURRENCY","reconcile:MISMATCH","revenue:UNEXPECTED"]);
      assert.equal(await photo(46),undefined);
    });
    await t.test("Estado congelado, instalación no autorizada y estructura alterada",async()=>{
      const day=at(9);
      await db.query("UPDATE xenia_pms.recovery_state SET state='frozen'");
      await assert.rejects(tick(day),/mantenimiento/);
      for(const table of captureTables) await assert.rejects(db.query("DELETE FROM "+table),{code:"55000"});
      await db.query("UPDATE xenia_pms.recovery_state SET state='ready'");
      await db.query("ALTER TABLE executive_photos DISABLE TRIGGER xenia_write_fence");
      await assert.rejects(tick(day),/Estructura incompatible/);
      await db.query("ALTER TABLE executive_photos ENABLE TRIGGER xenia_write_fence");
      assert.deepEqual(await logs(9),[]);
    });
    await t.test("Intento abandonado sin fotografía y reinicio",async()=>{
      const day=at(10);
      await db.query(`INSERT INTO executive_attempts(id,dataset,cut,started,principal,status)
        VALUES($1,$2,$3,clock_timestamp()-interval '1 minute','executive_lab_worker','running')`,
        [randomUUID(),context.dataset,day.schedule.start]);
      assert.equal(await tick(day),"complete");
      assert.deepEqual(await logs(10),["interrupted","complete"]);
    });
    await t.test("Límite total durante una pausa y nueva captura sin bloqueo residual",async()=>{
      const day=at(11);
      await assert.rejects(tick({...day,totalMs:350,queryMs:250,lockMs:100},{
        beforeRead:async()=>{await new Promise(resolve=>setTimeout(resolve,550));}
      }),/timeout|terminat|deadline|closed|not queryable/i);
      assert.equal(await photo(11),undefined);
      assert.equal(await tick(day),"complete");
      assert.deepEqual(await logs(11),["failed","complete"]);
    });
    const bin=process.env.XENIA_PG_BIN!;
    const archive=join(fixture.base,"lab.dump");
    const sizes=async(count:number)=>{
      const {rows:[stats]}=await db.query(`SELECT pg_database_size(current_database())::int AS db,
        (SELECT sum(pg_total_relation_size(oid))::int FROM pg_class WHERE relname=ANY($1) AND relnamespace='public'::regnamespace) AS total,
        (SELECT sum(pg_indexes_size(oid))::int FROM pg_class WHERE relname=ANY($1) AND relnamespace='public'::regnamespace) AS indexes,
        (SELECT count(*)::int FROM executive_photos) AS snapshots,temp_bytes::int AS temp
        FROM pg_stat_database WHERE datname=current_database()`,[captureTables]);
      const begin=performance.now();
      execFileSync(join(bin,"pg_dump"),["-Fc","--no-owner","--no-acl","-f",archive,urls.aurora]);
      console.log("LAB_SIZE",JSON.stringify({count,...stats,archive:statSync(archive).size,dumpMs:Math.round(performance.now()-begin)}));
    };
    await t.test("Cortes sintéticos consecutivos, recursos y sondas concurrentes",async()=>{
      const baseline:number[]=[],simultaneous:number[]=[];
      const probe=async(samples:number[])=>{
        const from=performance.now();
        await db.query("SELECT (SELECT count(*) FROM rooms),(SELECT count(*) FROM reservations WHERE status='confirmed'),(SELECT count(*) FROM cash_shifts)");
        samples.push(performance.now()-from);
      };
      const p95=(v:number[])=>v.sort((a,b)=>a-b)[Math.ceil(v.length*.95)-1];
      for(let i=0;i<100;i++) await probe(baseline);
      await sizes(0);
      // A second event loop isolates SQL latency from synchronous JS in the adapter.
      const isolated=new Worker(`
        const {workerData,parentPort}=require("node:worker_threads");
        const pg=require("pg");
        const client=new pg.Client({connectionString:workerData});
        let running=true, sent=false;
        parentPort.once("message",()=>{ running=false; });
        async function measure(){
          const values=[];
          await client.connect();
          while (running) {
            const before=performance.now();
            await client.query("SELECT (SELECT count(*) FROM rooms),(SELECT count(*) FROM reservations WHERE status='confirmed'),(SELECT count(*) FROM cash_shifts)");
            values.push(performance.now()-before);
            if(!sent && values.length===100) {sent=true;parentPort.postMessage(values.splice(0));}
            await new Promise(r=>setTimeout(r,12));
          }
          await client.end();
          parentPort.postMessage(values);
        }
        measure().catch(e=>{throw e;});
      `,
        {eval:true,workerData:urls.aurora,env:{PATH:process.env.PATH}});
      const [isolatedBase]=await once(isolated,"message");
      const durations:number[]=[],cpu:number[]=[],counts:number[]=[];
      const initial=process.memoryUsage().rss;
      let peak=initial;
      let isolatedSamples:number[]=[];
      try {
      for(let i=1;i<=30;i++) {
        const day=at(11+i);
        statements.length=0;
        const previous=queries;
        const usage=process.cpuUsage();
        const from=performance.now();
        let running=true;
        const sample=(async()=>{
          while(running) {
            await probe(simultaneous);
            peak=Math.max(peak,process.memoryUsage().rss);
            await new Promise(r=>setTimeout(r,12));
          }
        })();
        try { assert.equal(await tick(day),"complete"); }
        finally { running=false; await sample; }
        const used=process.cpuUsage(usage);
        durations.push(performance.now()-from);
        cpu.push((used.user+used.system)/1000);
        counts.push(queries-previous);
        if([1,14,30].includes(i)) await sizes(i);
      }
      } finally {
        const samples=once(isolated,"message");
        isolated.postMessage("stop");
        [isolatedSamples]=await samples;
        await isolated.terminate();
      }
      console.log("LAB_ISOLATED",JSON.stringify({baseline:p95(isolatedBase),n:isolatedSamples.length,during:p95(isolatedSamples)}));
      const mean=(v:number[])=>v.reduce((a,b)=>a+b,0)/v.length;
      console.log("LAB_CAPTURE",JSON.stringify({initial,peak,meanMs:mean(durations),maxMs:Math.max(...durations),
        cpuMs:mean(cpu),queries:mean(counts),pool:pool.totalCount,baselineN:baseline.length,baselineP95:p95(baseline),
        simultaneousN:simultaneous.length,simultaneousP95:p95(simultaneous)}));
      assert.equal((await db.query("SELECT FROM executive_photos WHERE cut BETWEEN $1 AND $2",[addCalendarDays(start,12),addCalendarDays(start,41)])).rowCount,30);
    });
    await t.test("Tablas operativas y pace intactos",async()=>{
      assert.deepEqual(await operational(),unchanged);
    });
    const data=async(p:pg.Pool)=>(await p.query(`SELECT
      (SELECT md5(string_agg(to_jsonb(p)::text,'' ORDER BY cut)) FROM executive_photos p) photos,
      (SELECT md5(string_agg(to_jsonb(a)::text,'' ORDER BY id)) FROM executive_attempts a) attempts,
      (SELECT jsonb_agg(g ORDER BY principal) FROM executive_capture_access g) grants`)).rows[0];
    await t.test("Recuperación Xenia desde volcado en destino vacío, protecciones y continuidad",async()=>{
      await change("allowed",false);
      await db.query("UPDATE xenia_pms.recovery_state SET state='frozen'");
      await sizes(-1);
      assert.equal((await dest.query("SELECT FROM pg_tables WHERE schemaname IN ('public','xenia_pms')")).rowCount,0);
      const from=performance.now();
      execFileSync(join(bin,"pg_restore"),["--single-transaction","--no-owner","--no-acl","-d",urls.brisa,archive]);
      console.log("LAB_RESTORE_MS",Math.round(performance.now()-from));
      assert.deepEqual(await data(dest),await data(db));
      await dest.query("UPDATE xenia_pms.recovery_state SET state='restored'");
      for(const table of captureTables) await assert.rejects(dest.query("DELETE FROM "+table),{code:"55000"});
      await assert.rejects(prepareCapture(dest,context),/mantenimiento/);
      await dest.query("UPDATE xenia_pms.recovery_state SET state='ready'");
      await assert.rejects(prepareCapture(dest,context),/Continuidad/);
      const review={...context,authorizeInstance:async(x:{database:string})=>x.database==="xenia_hotel_b"};
      await prepareCapture(dest,review);
      assert.equal((await dest.query("SELECT allowed FROM executive_capture_access")).rows[0].allowed,false);
      await assert.rejects(dest.query("UPDATE executive_photos SET version=2"),{code:"23514"});
      const clone=new URL(urls.brisa);
      clone.username="executive_lab_worker";
      const visitor=new pg.Pool({connectionString:clone.href});
      try {
        await assert.rejects(visitor.query("DELETE FROM executive_photos"),{code:"42501"});
        await assert.rejects(visitor.query("SELECT executive_record('start',$1,$2,$3,now(),NULL,NULL)",
          [randomUUID(),context.dataset,start]),{code:"42501"});
      } finally { await visitor.end(); }
    });
    await t.test("Maran SQL de datos, preparación independiente y restricciones",async()=>{
      const source=new pg.Pool({connectionString:urls.extra});
      const target=new pg.Pool({connectionString:fixture.env.XENIA_CONTROL_DATABASE_URL});
      const local:Context={hotel:{kind:"maran",property:"synthetic",installation:"qa"},dataset:randomUUID(),
        environment:"synthetic",authorizeInstance:async x=>x.database==="xenia_hotel_c"};
      const review:Context={...local,authorizeInstance:async x=>x.database==="xenia_control"};
      try {
        for(const [p,ctx] of [[source,local],[target,review]] as const) {
          assert.equal((await p.query("SELECT FROM pg_tables WHERE schemaname='public'")).rowCount,0);
          await p.query(schema);
          await prepareExecutive(p,ctx);
          await prepareCapture(p,ctx);
        }
        await source.query(`INSERT INTO rooms(room_number,room_type_id) VALUES('qa','unassigned');
          GRANT SELECT ON rooms,room_types,reservations,maintenance_blocks,group_charges,group_reservation_links,
            group_room_blocks,rate_plans TO executive_lab_worker;
          UPDATE executive_control SET enabled=true;
          INSERT INTO executive_capture_access SELECT 'executive_lab_worker',true,oid FROM pg_database WHERE datname=current_database()`);
        const maranUrl=new URL(urls.extra);
        maranUrl.username="executive_lab_worker";
        const script=`
          import {tick} from "./server/executive/capture.ts";
          import {pool} from "./server/db.ts";
          import {mock} from "node:test";
          mock.timers.enable({apis:["Date"],now:Date.parse("2027-03-01T07:40Z")});
          const lab=JSON.parse(process.env.LAB);
          lab.context.authorizeInstance=async target=>target.database==="xenia_hotel_c";
          try {
            try { await tick(lab,{beforeRead:async()=>{throw Error("fail")}}); } catch(e) {if(e.message!=="fail") throw e;}
            if(await tick(lab)!=="complete") throw Error("Maran");
          } finally {await pool.end();}
        `;
        execFileSync(process.execPath,["--import","tsx","--input-type=module","-e",script],{env:{
          NODE_ENV:"test",PATH:process.env.PATH,DATABASE_URL:maranUrl.href,LAB:JSON.stringify({...lab,context:local})}});
        await source.query("UPDATE executive_capture_access SET allowed=false");
        const client=await source.connect();
        let sql:string;
        try {
          await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
          sql=renderBackupSql(await readBackupSnapshot(client));
          await client.query("COMMIT");
        } finally { client.release(); }
        await target.query(sql);
        assert.deepEqual(await data(target),await data(source));
        await assert.rejects(prepareCapture(target,local),/Continuidad/);
        await prepareCapture(target,review);
        assert.equal((await target.query("SELECT allowed FROM executive_capture_access")).rows[0].allowed,false);
        await assert.rejects(target.query("UPDATE executive_photos SET version=2"),{code:"23514"});
        assert.equal((await target.query("SELECT FROM executive_photos")).rowCount,1);
        assert.equal((await target.query("SELECT FROM executive_attempts WHERE status='failed'")).rowCount,1);
      } finally { await Promise.all([source.end(),target.end()]); }
    });

  } finally {
    t.mock.timers.reset();
    await Promise.all([pool.end(),db.end(),dest.end()]);
    fixture.close();
  }
});
