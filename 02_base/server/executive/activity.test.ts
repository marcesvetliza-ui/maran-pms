import { execFileSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fork, type ChildProcess } from "node:child_process";
import { AsyncLocalStorage } from "node:async_hooks";
import { statfsSync } from "node:fs";
import pg from "pg";
// @ts-expect-error private fixture
import { createDisposableXeniaPostgres } from "../../script/xenia-control-postgres.mjs";
// @ts-expect-error offline schema
import { exportXeniaPmsSchema } from "../../script/xenia-pms-schema.mjs";
import { setup, receive, load, workerUrl, fingerprint } from "./performance-pms.fixture";
import { dateAt, type Job } from "./performance.fixture";

const rooms = Number(process.env.EXECUTIVE_ACTIVITY);

const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const emit = (event: string, data: object) => console.log("QUIET", JSON.stringify({ rooms, event, ...data }));
const wall = rooms === 24 ? 550 : rooms === 72 ? 750 : 1150;
const timing=process.env.EXECUTIVE_YIELD==="1";
function start(url: string, separate=false) {
  const cp = fork(new URL("./activity-child.fixture.ts", import.meta.url), [], {
    env: { PATH: process.env.PATH, NODE_ENV: "test", DATABASE_URL: workerUrl(url), EXECUTIVE_ACTIVITY_LAB: "1", EXECUTIVE_WATCH: timing?(separate?"thread":"local"):"" },
    execArgv: ["--max-old-space-size=1024", "--import", "tsx"], stdio: ["ignore", "ignore", "inherit", "ipc"]
  });
  const exited = new Promise(resolve => cp.once("exit", resolve));
  return { cp, exited, ready: receive<{ ready: boolean }>(cp) };
}
test(timing?"2C.5 · paired observers":"2C.4 · activity aware synthetic captures", { skip: !process.env.EXECUTIVE_ACTIVITY, timeout: 600000 }, async t => {
  assert.ok([24, 72, 150].includes(rooms) && process.env.NODE_ENV === "test" && !process.env.DATABASE_URL);
  const disk = statfsSync("/tmp");
  assert.ok(disk.bavail * disk.bsize > 6 * 1024 ** 3);
  const fixture = createDisposableXeniaPostgres();

  const { aurora, brisa } = JSON.parse(fixture.env.XENIA_PROPERTY_DATABASES);
  process.env.DATABASE_URL = workerUrl(aurora);
  const { pool } = await import("../db");
  const left = new pg.Pool({ connectionString: aurora, statement_timeout: 10000 });
  const right = new pg.Pool({ connectionString: brisa, statement_timeout: 10000 });
  const clients: Promise<void>[] = [];
  for (const p of [pool, left, right]) p.on("connect", c => clients.push(new Promise(resolve => c.once("end", () => resolve()))));
  const operator = new AsyncLocalStorage<pg.Pool>();
  const connect = pool.connect;
  pool.connect = new Proxy(connect, {
    apply(fn, receiver, args) {
      const p = operator.getStore();
      return p ? Reflect.apply(p.connect, p, args) : Reflect.apply(fn, receiver, args);
    }
  });
  const children: ReturnType<typeof start>[] = [];
  try {
    const dataset = randomUUID(), property = randomUUID(), client = randomUUID(), schema = exportXeniaPmsSchema();
    await left.query("CREATE ROLE executive_lab_worker LOGIN");
    const twins = {
      reference: await setup(rooms, left, schema, dataset, property, client),
      trial: await setup(rooms, right, schema, dataset, property, client)
    };
    for (const { db } of Object.values(twins)) {
      // Exercise historical assignments on part of the generated population.
      const changes = await db.query(`UPDATE reservations SET room_history=jsonb_build_array(jsonb_build_object(
        'roomId',CASE WHEN room_id='lab1' THEN 'lab2' ELSE 'lab1' END,
        'roomTypeId',CASE WHEN room_id='lab1' THEN 't2' ELSE 't1' END,
        'from',check_in_date,'to',check_in_date+1)) WHERE check_in_date>'2027-03-01'
        AND length(id)%3=0 AND nights>1`);
      assert.ok(changes.rowCount);
      emit("history", { changes: changes.rowCount });
    }
    let candidate=start(brisa,true);
    const reference=start(aurora);
    children.push(candidate,reference);
    await Promise.all(children.map(c=>c.ready));
    emit("start",{hz:timing?Number(execFileSync("getconf",["CLK_TCK"])):undefined,node:process.version,pg:(await left.query("SHOW server_version")).rows[0].server_version,wall});
    t.mock.timers.enable({apis:["Date"],now:Date.parse(dateAt(0)+"T07:30Z")});
    const photo=`SELECT (payload-'observed'-'databaseObserved')::text AS body,
      payload->>'observed' AS observed,payload->>'scheduled' AS scheduled,
      jsonb_array_length(payload->'days') AS horizon
      FROM executive_photos p JOIN executive_attempts a ON a.id=p.attempt
      WHERE p.cut=$1 AND a.status='complete'`;
    async function compare(i:number, expected:boolean) {
      const a=await left.query(photo,[dateAt(i)]), b=await right.query(photo,[dateAt(i)]);
      assert.equal(a.rowCount,1);
      assert.equal(b.rowCount,Number(expected));
      assert.equal((await right.query("SELECT FROM executive_photos WHERE cut=$1",[dateAt(i)])).rowCount,b.rowCount);
      if(expected) {
        const r=b.rows[0];
        assert.equal(r.horizon,400);
        assert.ok(r.body===a.rows[0].body,"economic mismatch");
        const delay=Date.parse(r.observed)-Date.parse(r.scheduled);
        assert.ok(delay>=100 && delay<4000);
        emit("matched",{i,delay,observed:r.observed,scheduled:r.scheduled});
      }
    }
    // Reproducible permutation, independent of the synthetic reservations.
    let seed=2404+rooms;
    const shuffle=<T,>(values:T[])=>{
      for(let k=values.length-1;k>0;k--) {
        seed=seed*16807%2147483647;
        const j=seed%(k+1);
        [values[k],values[j]]=[values[j],values[k]];
      }
      return values;
    };
    const windows=()=>shuffle(["control","repeat","capture"]);
    const rounds=process.env.EXECUTIVE_QUICK==="1"?2:timing?2:12;
    for(let i=0;i<=rounds;i++) {
      t.mock.timers.setTime(Date.parse(dateAt(i)+"T07:30Z"));
      const lanes=i%2?1:2;
      for(const mode of shuffle<"reference"|"trial">(["reference","trial"])) {
        const {db,advance,job}=twins[mode];
        if(i) await advance(i);
        const before=await fingerprint(db);
        const cp=mode==="reference"?reference.cp:candidate.cp;
        const run=()=>request(cp,job(i),mode==="reference" && !timing?"immediate":"quiet");
        if(!i) {
          await operator.run(db,()=>load(db,i,()=>pause(200)));
          assert.equal((await run()).result.status,"complete");
        } else for(const state of windows()) {
          const active=state==="capture";
          let ready=0, go!:()=>void;
          const barrier=new Promise<void>(resolve=>{go=resolve;});
          const marks:Record<string,number[][]>[]=Array.from({length:lanes},()=>({}));
          let begin=0;
          let response:Promise<Response>|undefined;
          const task=(async()=>{
            await barrier;
            await pause(80);
            begin=performance.now();
            if(active) response=run();
            await pause(wall);
          })();
          const loads=Array.from({length:lanes},(_,lane)=>operator.run(db,()=>load(db,i,async()=>{
            if(++ready===lanes) go();
            await task;
          },lane,marks[lane])));
          const results=await Promise.all(loads);
          const worker=await response;
          if(worker) assert.equal(worker.result.status,"complete");
          const starts=marks.map(l=>Object.fromEntries(Object.entries(l).map(([k,v])=>[k,v.map(([a])=>a-begin)])));
          emit("window",{i,mode,state,lanes,worker,results,starts});
          await pause(100);
        }
        assert.deepEqual(await fingerprint(db),before);
      }
      await compare(i,true);
    }
    // Transactions represent activity, not a lock requested by the worker.
    const hold=async(sql:string,ms:number,started?:()=>void)=>{
      const c=await right.connect();
      try {
        await c.query("BEGIN");
        await c.query(sql);
        started?.();
        await pause(ms);
      } finally {await c.query("ROLLBACK");c.release();}
    };
    const reservation="UPDATE reservations SET notes='Synthetic' WHERE id=(SELECT min(id) FROM reservations)";
    const cash="INSERT INTO cash_movements(area,source_type,payment_method,amount) VALUES('recepcion','manual','cash',123)";
    const history=async(i:number)=>(await right.query(
      "SELECT status,reason FROM executive_attempts WHERE cut=$1 ORDER BY started",[dateAt(i)])).rows;
    let i=rounds;
    // Actual storage bursts triggered only once the first read is in progress.
    const bursts=timing && !process.env.EXECUTIVE_QUICK?6:rounds/2;
    for(let n=0;n<bursts;n++) {
      i++;
      t.mock.timers.setTime(Date.parse(dateAt(i)+"T07:30Z"));
      for(const twin of Object.values(twins)) await twin.advance(i);
      const variants=timing?shuffle<"reference"|"trial">(["trial","reference"]):["trial" as const];
      for(const variant of variants) {
        const {db,job}=twins[variant];
        const cp=variant==="trial"?candidate.cp:reference.cp;
        const before=await fingerprint(db);
        const lanes=n%2?2:1;
        const burst=()=>Promise.all(Array.from({length:lanes},(_,lane)=>
          operator.run(db,()=>load(db,i,()=>pause(350),lane))));
        for(const state of windows()) {
          const active=state==="capture";
          let running:ReturnType<typeof burst>|undefined;
          let begin=0;
          const worker=active?await request(cp,job(i),"quiet",4000,0,()=>{
            begin=Number(process.hrtime.bigint())/1e6;
            running=burst();
          }):undefined;
          if(active) {assert.ok(running);assert.equal(worker?.result.status,"complete");}
          const results=await (running??burst());
          emit("window",{i,mode:"late",variant,begin,state,lanes,worker,results});
          await pause(100);
        }
        assert.deepEqual(await fingerprint(db),before);
        const attempts=(await db.query("SELECT status,reason FROM executive_attempts WHERE cut=$1 ORDER BY started",[dateAt(i)])).rows;
        assert.equal(attempts.at(-1)?.status,"complete");
        assert.ok(attempts.slice(0,-1).every(a=>a.status==="failed" && a.reason==="activity:DETECTED"));
        emit("journal",{i,variant,attempts});
      }
      if(!timing) assert.equal((await request(reference.cp,twins.reference.job(i),"immediate")).result.status,"complete");
      await compare(i,true);
    }
    for(const kind of ["before","intermittent","reservation","cash","brief","limit","continuous"]) {
      i++;
      t.mock.timers.setTime(Date.parse(dateAt(i)+"T07:30Z"));
      for(const twin of Object.values(twins)) await twin.advance(i);
      const before=await fingerprint(right);
      const job=twins.trial.job(i);
      if(kind==="limit") job.lab.maxAttempts=1;
      const expected=kind!=="continuous" && kind!=="limit";
      const operations:Promise<void>[]=[];
      if(["before","intermittent","continuous"].includes(kind)) {
        let began!:()=>void;
        const ready=new Promise<void>(resolve=>{began=resolve;});
        operations.push(hold(reservation,kind==="continuous"?950:200,began));
        await ready;
        if(kind==="intermittent") operations.push(pause(245).then(()=>hold(cash,180)));
      }
      const worker=await request(candidate.cp,job,"quiet",kind==="continuous"?550:4000,0,()=>{
        if(["reservation","cash","brief","limit"].includes(kind))
          operations.push(hold(kind==="cash"?cash:reservation,kind==="brief"?1:550));
      });
      await Promise.all(operations);
      const rows=await history(i);
      emit("case",{i,kind,worker,rows});
      assert.equal(worker.result.status,expected?"complete":"gap");
      if(kind==="continuous") assert.deepEqual(rows,[{status:"gap",reason:"activity:NO_QUIET_WINDOW"}]);
      if(kind==="limit") assert.equal(rows.at(-1).reason,"activity:INTERRUPTED");
      if(kind==="before" || kind==="intermittent") {
        assert.ok(worker.result.deferrals>0);
        assert.equal(rows.length,1);
        assert.equal(rows[0].reason,"activity:DEFERRED");
        assert.ok(Date.parse(worker.events[0].at)>=Date.parse(worker.result.scheduled));
        assert.ok(Date.parse(worker.events.find(e=>e.phase==="reading")!.at)-Date.parse(worker.result.scheduled)
          >= (kind==="before"?260:480));
      }
      if(["reservation","cash","limit"].includes(kind)) {
        assert.equal(worker.result.cancellations,1);
        assert.deepEqual(rows[0],{status:"failed",reason:"activity:DETECTED"});
        if(expected) assert.equal(rows[1].reason,"activity:DEFERRED");
      }
      assert.deepEqual(await fingerprint(right),before);
      assert.equal((await request(reference.cp,twins.reference.job(i),"immediate")).result.status,"complete");
      await compare(i,expected);
      if(kind==="continuous" || kind==="cash") {
        candidate.cp.send("stop");
        assert.equal(await candidate.exited,0);
        candidate=start(brisa,true);children.push(candidate);await candidate.ready;
        const retry=await request(candidate.cp,job,"quiet",kind==="continuous"?550:4000,5000);
        assert.equal(retry.result.status,expected?"duplicate":"gap");
        assert.equal(retry.result.polls,0);
        assert.deepEqual(await history(i),rows);
        emit("restart",{i,status:retry.result.status});
      }
    }
    const job=twins.trial.job(++i);
    assert.equal((await request(candidate.cp,job,"quiet",4000,5000)).result.status,"gap");
    assert.deepEqual(await history(i),[{status:"gap",reason:"activity:EXPIRED"}]);
    const denied=twins.trial.job(++i);
    denied.lab.enabled=false;
    assert.equal((await request(candidate.cp,denied,"quiet")).result.status,"off");
    denied.lab.enabled=true;
    let revoke:Promise<unknown>|undefined;
    let held!:()=>void;
    const locked=new Promise<void>(resolve=>{held=resolve;});
    const operation=hold(reservation,400,held);
    await locked;
    await request(candidate.cp,denied,"deny",4000,0,undefined,()=>{
      revoke=right.query("UPDATE executive_capture_access SET allowed=false");
    });
    assert.ok(revoke);
    await Promise.all([operation,revoke]);
    await right.query("UPDATE executive_capture_access SET allowed=true");
    await request(candidate.cp,{...denied,origin:{...denied.origin,oid:"0"}},"deny");
    for(const [disable,restore] of [
      ["UPDATE executive_capture_access SET allowed=false","UPDATE executive_capture_access SET allowed=true"],
      ["UPDATE executive_control SET enabled=false","UPDATE executive_control SET enabled=true"],
      ... (rooms===24?[]:["frozen","restored"].map(s=>[
        "UPDATE xenia_pms.recovery_state SET state='"+s+"'","UPDATE xenia_pms.recovery_state SET state='ready'"]))
    ]) {
      await right.query(disable);
      await request(candidate.cp,denied,"deny");
      await right.query(restore);
    }
    assert.deepEqual(await history(i),[]);
    assert.equal((await right.query("SELECT FROM executive_attempts WHERE status='running'")).rowCount,0);
    for(const {cp,exited} of children) if(cp.exitCode===null) {cp.send("stop");assert.equal(await exited,0);}
    emit("verified",{rounds,denied:rooms===24?4:6});
  } finally {
    for (const { cp, exited } of children) if (cp.exitCode === null && !cp.signalCode) { cp.kill(); await exited; }
    pool.connect = connect;
    await Promise.all([pool.end(), left.end(), right.end()]); await Promise.all(clients);
    fixture.close();
  }
});

import type { Observation } from "./activity";
import type { Request } from "./activity-child.fixture";
type Response={result:{status:string;polls:number;deferrals:number;cancellations:number;scheduled:string};events:Observation[]};
function request(cp:ChildProcess,job:Job,action:Request["action"],maxWaitMs=4000,offset=0,onFirstRead?:()=>void,onBusy?:()=>void) {
  return new Promise<Response>((resolve,reject)=>{
    const events:Observation[]=[];
    function clean(){cp.off("message",message);cp.off("exit",fail);}
    function fail(){clean();reject(Error("worker stopped"));}
    function message(data:Response & {event?:Observation}) {
      if(data.event) {
        events.push(data.event);
        if(data.event.phase==="busy" && onBusy) {onBusy();onBusy=undefined;}
        if(data.event.phase==="reading" && onFirstRead) {onFirstRead();onFirstRead=undefined;}
      } else {clean();resolve({...data,events});}
    }
    cp.on("message",message);cp.once("exit",fail);
    cp.send({job,action,policy:{intervalMs:25,quietMs:100,maxWaitMs},offset} satisfies Request);
  });
}
