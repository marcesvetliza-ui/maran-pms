import {test} from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {randomUUID,randomBytes} from "node:crypto";
import {fork} from "node:child_process";
import {execFileSync} from "node:child_process";
import {writeFileSync} from "node:fs";
import {userInfo} from "node:os";
import {setTimeout as pause} from "node:timers/promises";
// @ts-expect-error private test cluster
import {createDisposableXeniaPostgres} from "../../script/xenia-control-postgres.mjs";
// @ts-expect-error offline
import {exportXeniaPmsSchema} from "../../script/xenia-pms-schema.mjs";
import {setup,load,fingerprint} from "./performance-pms.fixture";
import {dateAt} from "./performance.fixture";
import {ddl} from "./d1-history";
import {projections,projectDetails,hydrate} from "./d1-adapter";
import {compute,type Request,type Source} from "./d1-worker";
import type {Scope,HotelInputsV2} from "./d1-contract";

const emit=(event:string,rooms:number,value:object)=>console.log("D1",JSON.stringify({event,rooms,...value}));
export type Site={rooms:number;scope:Scope;source:Source;store:string;calc:string;db:pg.Pool;history:pg.Pool};
const roleUrl=(base:string,kind:string,suffix:string,password:string)=>{
  const u=new URL(base);u.username="lab_"+kind+"_"+suffix;u.password=password;return u.href;
};
async function isolated(){
  const cluster=createDisposableXeniaPostgres();
  const urls:string[]=Object.values(JSON.parse(cluster.env.XENIA_PROPERTY_DATABASES));
  // Only the OS owner can use the preparer role. The child roles require SCRAM.
  const owner=userInfo().username;
  assert.match(owner,/^[a-z_][a-z_0-9-]*$/);
  writeFileSync(cluster.base+"/data/pg_hba.conf","local all "+owner+" peer\nlocal all all scram-sha-256\n");
  const root=new pg.Client({connectionString:urls[0]});
  await root.connect();
  await root.query("SELECT pg_reload_conf()");
  await pause(100);
  await root.query("CREATE ROLE executive_lab_worker NOLOGIN");
  for(const name of ["xenia_hotel_a","xenia_hotel_b","xenia_hotel_c","xenia_control","postgres","template1"])
    await root.query("REVOKE CONNECT,TEMP ON DATABASE "+name+" FROM PUBLIC");
  await root.end();
  return {cluster,urls};
}

async function provision(index:number,rooms:number,a:string,b:string,schema:string):Promise<Site>{
  const suffix="abc"[index],db=new pg.Pool({connectionString:a}),history=new pg.Pool({connectionString:b});
  const scope:Scope={customer:randomUUID(),property:randomUUID(),installation:randomUUID(),dataset:randomUUID(),
    generation:randomUUID(),environment:"synthetic"};
  const {job}=await setup(rooms,db,schema,scope.dataset,scope.property,scope.installation);
  await db.query(`UPDATE room_types SET name='Hotel ${rooms} '||code WHERE id='t1';
    UPDATE reservations SET room_history=jsonb_build_array(jsonb_build_object('roomId','lab2','roomTypeId','t2',
      'from',check_in_date,'to',check_in_date+1)) WHERE room_id='lab1' AND nights>1;
    INSERT INTO group_charges(id,group_id,description,amount,date) VALUES('sample','g','private',${rooms},'2027-03-01')`);
  const {origin,lab}=job(0);
  const secrets=[0,1,2].map(()=>randomBytes(24).toString("hex"));
  const read="lab_read_"+suffix,store="lab_store_"+suffix,calc="lab_calc_"+suffix;
  const name="xenia_hotel_"+suffix;
  await db.query(`CREATE ROLE ${read} LOGIN PASSWORD '${secrets[0]}' CONNECTION LIMIT 1;
    GRANT CONNECT ON DATABASE ${name} TO ${read};
    INSERT INTO executive_capture_access SELECT '${read}',true,oid FROM pg_database WHERE datname=current_database();
    GRANT USAGE ON SCHEMA xenia_pms TO ${read};
    GRANT SELECT ON xenia_pms.installation,xenia_pms.recovery_schema,xenia_pms.recovery_state,
    executive_control,executive_identity,executive_permissions,executive_capture_access TO ${read};`+
    projections.map(({columns,table})=>"GRANT SELECT ("+columns+") ON "+table+" TO "+read+";").join("\n"));
  await history.query(ddl+`CREATE ROLE ${store} LOGIN PASSWORD '${secrets[1]}' CONNECTION LIMIT 2;
    CREATE ROLE ${calc} LOGIN PASSWORD '${secrets[2]}' CONNECTION LIMIT 1;
    GRANT CONNECT ON DATABASE ${name} TO ${store},${calc};
    GRANT TEMP ON DATABASE ${name} TO ${calc};
    GRANT SELECT ON executive_site,executive_inputs TO ${store},${calc};
    GRANT SELECT,INSERT ON executive_journal TO ${store};
    GRANT INSERT ON executive_inputs TO ${store};
    GRANT SELECT,INSERT ON executive_outputs TO ${calc};`);
  await history.query(`INSERT INTO executive_site(scope,target,max_attempts,max_bytes,reader,calculator)
    SELECT $1,oid,3,$2,$3,$4 FROM pg_database WHERE datname=current_database()`,[scope,rooms*100000,store,calc]);
  return {db,history,rooms,scope,source:{url:roleUrl(a,"read",suffix,secrets[0]),context:lab.context,...origin},
    store:roleUrl(b,"store",suffix,secrets[1]),calc:roleUrl(b,"calc",suffix,secrets[2])};
}

type Reply={status:string;phase?:string;ms:number;sourceWindowMs:number;[key:string]:unknown};
function run(site:Site,i:number,mode:"store"|"calc"="store",options:Partial<Request>={},
  hook?:()=>Promise<void>,ready?:()=>Promise<void>,reading?:()=>void):Promise<Reply>{
  const begin=performance.now();
  const cp=fork(new URL("./d1-worker.ts",import.meta.url),[],{
    execArgv:["--max-old-space-size=1024","--import","tsx"],stdio:["ignore","ignore","inherit","ipc"],
    env:{PATH:process.env.PATH,NODE_ENV:"test",EXECUTIVE_D1:mode,DATABASE_URL:site[mode]}
  });
  return new Promise((resolve,reject)=>{
    let response:Reply|undefined;
    const timer=setTimeout(()=>cp.kill("SIGKILL"),30000);
    cp.once("error",reject);
    cp.on("message",async(m:Reply)=>{
      try {
        if(m.phase==="ready"){
          await ready?.();
          cp.send({cut:dateAt(i),scope:site.scope,...mode==="store"?{source:site.source}:{},...options});
        } else if(m.phase==="reading") reading?.();
        else if(m.phase==="snapshot"){await hook!();cp.send("continue");}
        else response=m;
      } catch(e){cp.kill();reject(e);}
    });
    cp.once("exit",code=>{
      clearTimeout(timer);
      if(code===85 || code===86) response={status:"crash"+code} as Reply;
      if(!response) return reject(Error("worker exit "+code));
      emit(mode,site.rooms,{i,wallMs:performance.now()-begin,...response});
      resolve(response);
    });
  });
}

async function limited<T>(items:Site[],limit:number,fn:(s:Site)=>Promise<T>){
  const queue=items.slice(),out:T[]=[];
  await Promise.all(Array.from({length:limit},async()=>{
    while(queue.length) out.push(await fn(queue.shift()!));
  }));
  return out;
}
async function denied(url:string){
  const c=new pg.Client({connectionString:url});
  try {await assert.rejects(c.connect(),(e:any)=>["42501","28P01"].includes(e.code));}
  finally {await c.end();}
}

test("2D.1 · independent synthetic history",{skip:!process.env.EXECUTIVE_D1_TEST && !process.env.EXECUTIVE_D2_TEST,timeout:process.env.EXECUTIVE_D2_TEST?1800000:900000},async t=>{
  assert.ok(process.env.NODE_ENV==="test" && !process.env.DATABASE_URL && !process.env.EXECUTIVE_D1);
  const d2=process.env.EXECUTIVE_D2_TEST ? await import("./d2-profile") : undefined;
  d2?.pin("pms");
  const left=await isolated();
  d2?.pin("history");
  const right=await isolated(),sites:Site[]=[];
  d2?.pin("pms");
  assert.notEqual(left.cluster.base,right.cluster.base);
  process.env.DATABASE_URL=left.urls[0];
  const {pool,withReadOnlyDatabaseTransaction}=await import("../db");
  let current:pg.Pool;
  const original=pool.connect;
  // Parent only. Reuse the PMS probe harness while directing each serial block to its hotel.
  pool.connect=new Proxy(original,{apply(_,self,args){return Reflect.apply(current.connect,current,args);}});
  try {
    const schema=exportXeniaPmsSchema();
    for(const [n,size] of [66,150,300].entries()) sites.push(await provision(n,size,left.urls[n],right.urls[n],schema));
    const [a,b,c]=sites;
    const versions=[];
    for(const p of [a.db,a.history]) versions.push((await p.query("SELECT system_identifier::text,current_setting('server_version') version FROM pg_control_system()")).rows[0]);
    assert.notEqual(versions[0].system_identifier,versions[1].system_identifier);
    emit("environment",0,{pg:versions[0].version,node:process.version,hz:Number(execFileSync("getconf",["CLK_TCK"])),clusters:2});
    t.mock.timers.enable({apis:["Date"],now:Date.parse(dateAt(0)+"T07:30Z")});
    for(const s of sites){
      const other=s===a?b:a;
      for(const url of [s.source.url,s.store,s.calc]){
        const u=new URL(url);u.pathname=new URL(other.store).pathname;await denied(u.href);
      }
      const bad=new URL(s.store);bad.password="wrong";await denied(bad.href);
      const reader=new pg.Client({connectionString:s.source.url});
      await reader.connect();
      try {
        for(const q of ["SELECT guest_id FROM reservations","SELECT * FROM guests","UPDATE reservations SET status='bad' WHERE false"])
          await assert.rejects(reader.query(q),{code:"42501"});
      } finally {await reader.end();}
      assert.equal((await run(s,0)).status,"authority");
      await s.history.query("UPDATE executive_site SET enabled=true");
      assert.equal((await run(s,0,"store",{scope:other.scope})).status,"authority");
      emit("access",s.rooms,{denied:true});
    }
    for(const s of sites){
      current=s.db;
      const before=await fingerprint(s.db);
      let conn!:pg.PoolClient;
      current.once("acquire",c=>{conn=c;});
      const oracle=await withReadOnlyDatabaseTransaction(()=>compute(conn,dateAt(0)));
      const after=await run(s,0);
      assert.equal(after.status,"complete");
      const row=(await s.history.query("SELECT payload,pg_column_size(payload) stored FROM executive_inputs")).rows[0];
      assert.equal(row.payload.scope.property,s.scope.property);
      assert.ok(row.payload.data.units.some((u:any)=>u.id==="lab1"));
      assert.equal(row.payload.data.categories.find((r:any)=>r.id==="t1").name,"Hotel "+s.rooms+" QA1");
      assert.ok(!JSON.stringify(row.payload).includes("private"));
      assert.equal((await run(s,0,"calc")).status,"calculated");
      const result=(await s.history.query("SELECT result,pg_column_size(result) stored FROM executive_outputs")).rows[0];
      assert.ok(JSON.stringify(oracle.board).length>1000);
      assert.ok((await import("node:util")).isDeepStrictEqual(oracle,result.result),"replay mismatch");
      assert.equal(result.result.days.length,400);
      assert.deepEqual(await fingerprint(s.db),before);
      emit("match",s.rooms,{dates:400,inputStored:row.stored,outputStored:result.stored});
    }
    if(d2 && process.env.EXECUTIVE_D3_TEST){
      const {profile}=await import("./d3-profile");
      for(const s of [c,a,b]){
        current=s.db;
        await profile(s,i=>t.mock.timers.setTime(Date.parse(dateAt(i)+"T07:30Z")));
      }
      return;
    }
    if(d2){
      for(const s of sites){
        current=s.db;
        await d2.profile(s,i=>t.mock.timers.setTime(Date.parse(dateAt(i)+"T07:30Z")),async i=>{
          let c!:pg.PoolClient;
          current.once("acquire",client=>{c=client;});
          return withReadOnlyDatabaseTransaction(()=>compute(c,dateAt(i)));
        });
      }
      return;
    }
    if(process.env.D1_QUICK) return;
    await additional(sites,right.cluster,db=>{current=db;},i=>t.mock.timers.setTime(Date.parse(dateAt(i)+"T07:30Z")));
    if(process.env.D1_FUNCTIONAL){
      current=a.db;
      t.mock.timers.setTime(Date.parse(dateAt(300)+"T07:30Z"));
      await compatibility(a,async()=>{
        let conn!:pg.PoolClient;
        current.once("acquire",c=>{conn=c;});
        return withReadOnlyDatabaseTransaction(()=>compute(conn,dateAt(300)));
      });
      t.mock.timers.setTime(Date.parse(dateAt(0)+"T07:30Z"));
    }
  } finally {
    pool.connect=original;
    await Promise.all([pool.end(),...sites.flatMap(s=>[s.db.end(),s.history.end()])]);
    left.cluster.close();right.cluster.close();
  }
});
async function additional(sites:Site[],cluster:any,set:(p:pg.Pool)=>void,clock:(n:number)=>void){
  const [a,b,c]=sites;
  const query=(s:Site,i:number)=>s.history.query("SELECT payload FROM executive_inputs WHERE cut=$1",[dateAt(i)]);
  const three=await limited(sites,2,s=>run(s,1,"store",s===b?{fault:"disconnect"}:{}));
  assert.deepEqual(three.map(r=>r.status).sort(),["complete","complete","source"]);
  assert.equal((await query(b,1)).rowCount,0);
  assert.equal((await run(b,1)).attempt,2);
  for(const s of sites) assert.deepEqual((await query(s,1)).rows[0].payload.scope,s.scope);
  emit("isolation",0,{concurrent:2,failed:150,recovered:150});
  const seen=await limited(sites,1,s=>run(s,1));
  assert.ok(seen.every(r=>r.status==="duplicate"));
  for(const s of sites) {
    assert.equal((await s.db.query("SELECT FROM pg_stat_activity WHERE usename LIKE 'lab_read_%'")).rowCount,0);
    await s.db.query("ALTER ROLE "+new URL(s.source.url).username+" NOLOGIN");
  }
  const offsite=await limited(sites,2,s=>run(s,1,"calc"));
  assert.ok(offsite.every(r=>r.status==="calculated"));
  for(const s of sites){
    const row=(await s.history.query("SELECT result FROM executive_outputs WHERE cut=$1",[dateAt(1)])).rows[0].result;
    assert.equal(row.days[0].categories.find((x:any)=>x.category==="t1").name,"Hotel "+s.rooms+" QA1");
    await s.db.query("ALTER ROLE "+new URL(s.source.url).username+" LOGIN");
  }
  emit("offline",0,{readersDisabled:3,concurrency:2});
  const original=(await a.history.query("SELECT result FROM executive_outputs WHERE cut='2027-03-01'")).rows[0].result;
  assert.equal((await run(a,0,"calc")).status,"duplicate");
  assert.equal((await run(a,0,"calc",{revision:2})).status,"calculated");
  const versions=(await a.history.query("SELECT result FROM executive_outputs WHERE revision IN (1,2) AND cut='2027-03-01' ORDER BY revision")).rows;
  assert.equal(versions.length,2);
  for(const row of versions) assert.deepEqual(row.result,original);
  for(const url of [a.store,a.calc]){
    const client=new pg.Client({connectionString:url});
    await client.connect();
    try {
      for(const table of ["executive_inputs","executive_outputs","executive_journal","executive_site"])
        for(const query of ["DELETE FROM "+table+" WHERE false","TRUNCATE "+table])
          await assert.rejects(client.query(query),{code:"42501"});
    } finally {await client.end();}
  }
  assert.equal((await run(a,2,"store",{fault:"beforeCommit"})).status,"crash85");
  assert.equal((await query(a,2)).rowCount,0);
  assert.equal((await run(a,2)).status,"complete");
  assert.equal((await a.history.query("SELECT FROM executive_journal WHERE event='interrupted'")).rowCount,1);
  assert.equal((await run(a,3,"store",{fault:"afterCommit"})).status,"crash86");
  assert.equal((await run(a,3)).status,"duplicate");
  assert.equal((await query(a,3)).rowCount,1);
  emit("restart",66,{beforeCommit:"rolled back",afterCommit:"duplicate",revisions:2});
  // A real committed change between the first projection and the category read.
  const first=await run(a,4,"store",{fault:"pause"},async()=>{
    assert.equal((await run(a,4)).status,"busy");
    await a.db.query("UPDATE room_types SET name='Renamed' WHERE id='t1'");
  });
  assert.equal(first.status,"complete");
  const name=async(i:number)=>(await query(a,i)).rows[0].payload.data.categories.find((r:any)=>r.id==="t1").name;
  assert.equal(await name(4),"Hotel 66 QA1");
  assert.equal((await run(a,5)).status,"complete");
  assert.equal(await name(5),"Renamed");
  assert.equal(await name(4),"Hotel 66 QA1");
  for(const state of ["frozen","restored"]){
    await a.db.query("UPDATE xenia_pms.recovery_state SET state=$1",[state]);
    assert.equal((await run(a,6)).status,"source");
    await a.db.query("UPDATE xenia_pms.recovery_state SET state='ready'");
  }
  assert.equal((await run(a,6,"store",{source:b.source})).status,"source");
  assert.equal((await run(a,6)).status,"exhausted");
  assert.equal((await query(a,6)).rowCount,0);
  await run(a,7,"store",{fault:"pause"},async()=>{await a.history.query("UPDATE executive_site SET enabled=false");});
  assert.equal((await query(a,7)).rowCount,0);
  assert.equal((await run(a,7)).status,"authority");
  await a.history.query("UPDATE executive_site SET enabled=true");
  assert.equal((await run(a,7)).status,"complete");
  emit("consistency",66,{busy:true,oldNameStable:true,exhausted:true,revocation:true});
  // Restore only A into a new database. The copied control still points to the old OID.
  const owner=new URL(a.history.options.connectionString!);
  const args=["-h",owner.searchParams.get("host")!,"-p","55487","-U",userInfo().username];
  const file=cluster.base+"/one.dump";
  execFileSync("pg_dump",[...args,"-Fc","-f",file,"xenia_hotel_a"]);
  execFileSync("pg_restore",[...args,"--exit-on-error","-d","xenia_control",file]);
  const dest=new pg.Client({connectionString:cluster.env.XENIA_CONTROL_DATABASE_URL});
  await dest.connect();
  try {
    for(const table of ["executive_site","executive_inputs","executive_journal","executive_outputs"]){
      const sql="SELECT to_jsonb(r) record FROM "+table+" r ORDER BY to_jsonb(r)::text";
      assert.deepEqual((await dest.query(sql)).rows,(await a.history.query(sql)).rows);
    }
    assert.equal((await dest.query("SELECT FROM executive_site WHERE target=(SELECT oid FROM pg_database WHERE datname=current_database())")).rowCount,0);
    assert.equal((await dest.query("SELECT FROM pg_trigger WHERE tgname='guard' AND tgenabled='O'")).rowCount,3);
    assert.equal((await dest.query("SELECT has_table_privilege('lab_store_a','executive_inputs','UPDATE') ok")).rows[0].ok,false);
    assert.equal((await dest.query("SELECT has_table_privilege('lab_store_b','executive_inputs','SELECT') ok")).rows[0].ok,false);
  } finally {await dest.end();}
  for(const s of [b,c]) assert.equal((await query(s,1)).rowCount,1);
  emit("restore",66,{relations:4,guards:3,otherHotelsIntact:true});
  if(process.env.D1_FUNCTIONAL) return;
  for(const s of sites){
    set(s.db);
    const before=await fingerprint(s.db);
    await load(s.db,0,()=>pause(250));
    let seed=s.rooms+205;
    for(let round=0;round<30;round++){
      const i=round+8;
      clock(i);
      const states=["control","repeat","capture"];
      for(let j=2;j>0;j--){seed=seed*16807%2147483647;const k=seed%(j+1);[states[k],states[j]]=[states[j],states[k]];}
      const lanes=round%2+1;
      for(const state of states){
        const burst=()=>Promise.all(Array.from({length:lanes},(_,l)=>load(s.db,i,()=>pause(350),l)));
        const late=round%4>=2;
        let running:ReturnType<typeof burst>|undefined;
        if(state==="capture"){
          const response=await run(s,i,"store",{},undefined,async()=>{
            if(!late){running=burst();await pause(70);}
          },()=>{if(late) running=burst();});
          assert.ok(running);
          assert.equal(response.status,"complete");
        }
        const results=await (running??burst());
        emit("window",s.rooms,{i,state,lanes,late,results});
        await pause(60);
      }
    }
    assert.deepEqual(await fingerprint(s.db),before);
    for(const i of [8,22,37]) {
      clock(i);
      let conn!:pg.PoolClient;
      s.db.once("acquire",c=>{conn=c;});
      const {withReadOnlyDatabaseTransaction}=await import("../db");
      const oracle=await withReadOnlyDatabaseTransaction(()=>compute(conn,dateAt(i)));
      let probes:Promise<Awaited<ReturnType<typeof load>>>|undefined;
      const calc=await run(s,i,"calc",{},undefined,undefined,()=>{probes=load(s.db,i,()=>pause(350));});
      assert.equal(calc.status,"calculated");
      assert.ok(probes);
      emit("duringCalculation",s.rooms,{i,probe:await probes});
      const result=(await s.history.query("SELECT result FROM executive_outputs WHERE cut=$1",[dateAt(i)])).rows[0].result;
      assert.ok((await import("node:util")).isDeepStrictEqual(oracle,result),"replay mismatch");
    }
    assert.deepEqual(await fingerprint(s.db),before);
    const sizes=(await s.history.query(`SELECT
      pg_total_relation_size('executive_inputs')::int inputs,pg_total_relation_size('executive_outputs')::int outputs,
      pg_total_relation_size('executive_journal')::int journal,pg_database_size(current_database())::int db,
      (SELECT count(*)::int FROM executive_inputs) cuts,(SELECT count(*)::int FROM executive_outputs) calculations,
      (SELECT avg(pg_column_size(payload))::int FROM executive_inputs) avgInput,
      (SELECT avg(pg_column_size(result))::int FROM executive_outputs) avgOutput`)).rows[0];
    emit("verified",s.rooms,{sizes,pairs:4});
  }
}

// Independent synthetic cases after the standard functional suite. One stay per date.
async function compatibility(site:Site,oracle:()=>ReturnType<typeof compute>){
  const {db,history}=site;
  const start=300;
  const secret="private-synthetic-marker";
  const blanks=[...Array.from({length:65536},(_,i)=>String.fromCharCode(i)).filter(c=>!c.trim()),"",null];
  const reasons=[...blanks,"\u200b","\u0085","\u180e","\u00a0"+secret+"\ufeff"];
  const cases:{scheme:string;total:number;reason:string|null;prices:unknown;source:string;invalid:boolean}[]=[];
  for(const reason of reasons) cases.push({reason,total:0,scheme:"legacy",prices:null,
    source:reason?.trim()?"zero_with_reason":"missing_rate",invalid:false});
  const night=()=>({date:dateAt(start+cases.length),rateCents:1100,discountCents:100,note:secret});
  function add(prices:unknown,invalid:boolean,source="missing_rate",total=10,scheme="nightly_v1"){
    cases.push({prices,invalid,source,total,scheme,reason:secret});
  }
  for(const value of [{},[null],false,42,secret,[{}]]) add(value,true,"missing_rate",0);
  add([{...night(),date:{secret}}],true);
  add([{...night(),rateCents:secret}],true);
  add([{...night(),discountCents:null}],true);
  add([{...night(),rateCents:1.5}],true);
  add([night(),null],true);
  add(null,false);
  add([],false);
  add([{...night(),date:"2025-01-01"}],false);
  add([{...night(),rateCents:-1}],false);
  add([{...night(),discountCents:1200}],false);
  add([{...night(),rateCents:1200}],false);
  add([night(),night()],false);
  add([night()],false,"nightly_pricing");
  add([{...night(),discountCents:1100}],false,"nightly_pricing",0);
  add({},true,"total_room_amount_prorated",10,"legacy");
  await db.query("UPDATE reservations SET status='cancelled' WHERE check_out_date>$1",[dateAt(start)]);
  for(const [i,x] of cases.entries()){
    await db.query(`INSERT INTO reservations(created_at,id,reservation_code,guest_id,room_type_id,room_id,
      check_in_date,check_out_date,nights,status,total_room_amount,pricing_scheme,nightly_pricing,special_rate_reason)
      VALUES(date '2027-03-01',$1::text,$1::text,'qa','t2','lab2',$2,$3,1,'confirmed',$4,$5,$6,$7)`,
      ["edge"+i,dateAt(start+i),dateAt(start+i+1),x.total,x.scheme,
        x.prices===null && i!==0?null:JSON.stringify(x.prices),x.reason]);
  }
  // One shared date makes a lost ADR denominator visible even if income stays unchanged.
  const mixed=start+cases.length;
  await db.query(`INSERT INTO reservations(created_at,id,reservation_code,guest_id,room_type_id,room_id,
    check_in_date,check_out_date,nights,status,total_room_amount,pricing_scheme,nightly_pricing,special_rate_reason)
    SELECT date '2027-03-01','mix'||i,'mix'||i,'qa','t'||i,'lab'||i,$1,$2,1,'confirmed',total,scheme,prices,reason
    FROM (VALUES (1,120,'legacy',null::jsonb,null::text),(2,0,'legacy',null,$3),
      (3,0,'legacy',null,$4),(4,0,'nightly_v1','[null]'::jsonb,$4)) AS v(i,total,scheme,prices,reason)`,
    [dateAt(mixed),dateAt(mixed+1),"\u00a0",secret]);
  const expected=await oracle();
  assert.equal((await run(site,start)).status,"complete");
  const input:HotelInputsV2=(await history.query("SELECT payload FROM executive_inputs WHERE cut=$1",[dateAt(start)])).rows[0].payload;
  assert.equal(input.contract,"hotel-input/2");
  assert.ok(!JSON.stringify(input).includes(secret));
  assert.equal((await run(site,start,"calc")).status,"calculated");
  const actual:typeof expected=(await history.query("SELECT result FROM executive_outputs WHERE cut=$1",[dateAt(start)])).rows[0].result;
  assert.deepEqual(actual,expected);
  const mix=actual.board[cases.length];
  assert.deepEqual([mix.roomsSold,mix.ratedRoomNights,mix.roomsWithMissingRate,mix.estimatedRoomNights,
    mix.totalRevenue,mix.adr,actual.days[cases.length].hotel.reduce((n,c)=>n+c.complimentary,0)],
    [4,2,2,2,120,60,1]);
  for(const [i,x] of cases.entries()){
    const row=input.data.stays.find(s=>s.id==="edge"+i)!;
    assert.equal(row.hasSpecialReason,Boolean(x.reason?.trim()));
    assert.equal(row.invalidPriceShape,x.invalid);
    if(x.invalid) assert.equal(row.prices,null);
    const b:typeof expected.board[number]=actual.board[i];
    const cells:typeof expected.days[number]["hotel"]=actual.days[i].hotel;
    assert.equal(cells.length,1);
    assert.equal(cells[0].source,x.source,"case "+i);
    const rated=Number(x.source!=="missing_rate"),revenue=rated*x.total;
    assert.deepEqual([b.roomsSold,b.ratedRoomNights,b.roomsWithMissingRate,b.estimatedRoomNights,
      cells[0].complimentary,b.totalRevenue,b.adr,b.revpar,b.occupancyPct],
      [1,rated,1-rated,Number(rated && x.scheme==="legacy"),Number(rated && !x.total),revenue,
       revenue,Math.round(revenue/b.roomsAvailable*100)/100,Math.round(1/b.roomsAvailable*10000)/100]);
  }
  // A synthetic v1 payload must still hydrate with its original presence bit.
  const c=await history.connect();
  try {
    await c.query("BEGIN");
    const stays=input.data.stays.map(({invalidPriceShape,invalidAssignmentShape,...s})=>s);
    await hydrate(c,{...input,contract:"hotel-input/1",data:{...input.data,stays}});
    assert.equal((await c.query("SELECT count(*)::int n FROM reservations WHERE special_rate_reason IS NOT NULL")).rows[0].n,
      stays.filter(s=>s.hasSpecialReason).length);
  } finally {await c.query("ROLLBACK");c.release();}
  emit("compatibility",site.rooms,{cases:cases.length,reasons:reasons.length,dates:400,legacy:true,mixed:mix});

  for(const value of [{},[null],42,false,secret,[{}],[{roomId:{secret}}]]){
    const p=projectDetails(null,value);
    assert.equal(p.invalidAssignmentShape,true);
    assert.equal(p.assignments,null);
  }
  assert.deepEqual(projectDetails(null,[]).assignments,[]);
  assert.equal(projectDetails(null,null).invalidAssignmentShape,false);
  const a={roomId:"lab2",roomTypeId:"t2",from:dateAt(start),to:dateAt(start+1)};
  assert.deepEqual(projectDetails(null,[{...a,note:secret}]).assignments,[a]);
  await db.query("UPDATE reservations SET room_history=$1 WHERE id='edge2'",[JSON.stringify([null,{secret}])]);
  assert.equal((await run(site,start+1)).status,"complete");
  const bad=(await history.query("SELECT payload FROM executive_inputs WHERE cut=$1",[dateAt(start+1)])).rows[0].payload;
  assert.ok(!JSON.stringify(bad).includes(secret));
  assert.equal(bad.data.stays.find((s:any)=>s.id==="edge2").invalidAssignmentShape,true);
  assert.equal((await run(site,start+1,"calc")).status,"error");
  assert.equal((await history.query("SELECT FROM executive_outputs WHERE cut=$1",[dateAt(start+1)])).rowCount,0);
  emit("invalidAssignmentShape",site.rooms,{preserved:true,outputs:0});
}
