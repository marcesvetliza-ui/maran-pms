import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
// @ts-expect-error This fixture ignores operational URLs and creates a local disposable cluster.
import { createDisposableXeniaPostgres } from "../../script/xenia-control-postgres.mjs";
import { readControlConfig } from "./config";
import { setupControl } from "./setup";
import { createControlApp } from "./app";
import { Operations } from "./operations";
import { publishOperation } from "../xenia-operations/publisher";
import { supervisionDay } from "../../shared/xeniaSupervision";
import type { Principal } from "./store";

let fixture: ReturnType<typeof createDisposableXeniaPostgres>, control: Awaited<ReturnType<typeof createControlApp>>;
let server: ReturnType<typeof control.app.listen>, base: string, owner: Principal;
const secrets = {maran:"a".repeat(64),assistant:"b".repeat(64)};
let cookie = "", config: ReturnType<typeof readControlConfig>;
before(async () => {
  fixture=createDisposableXeniaPostgres(); config=readControlConfig(fixture.env); config.operationsSecrets=secrets;
  await setupControl(config); control=await createControlApp(config);
  server=control.app.listen(0,"127.0.0.1"); await new Promise<void>(resolve=>server.once("listening",resolve));
  base=config.origin=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const response=await fetch(base+"/api/demo-login",{method:"POST",headers:{Origin:base,"Content-Type":"application/json"},body:JSON.stringify({persona:"owner"})});
  owner=(await response.json()).user; cookie=response.headers.getSetCookie()[0].split(";")[0];
});
after(async()=>{if(server)await new Promise<void>(r=>server.close(()=>r()));await control?.close();fixture?.close();});
const operations = () => new Operations(control.store,secrets);
async function report(source="maran",body?: any,secret=secrets.maran,origin?:string) {
  const headers:any={Authorization:"Bearer "+secret,"Content-Type":"application/json"}; if(origin)headers.Origin=origin;
  return fetch(base+"/api/operations/"+source+(body?"":"/challenge"),{method:body?"POST":"GET",headers,...(body?{body:JSON.stringify(body)}:{})});
}
async function input() {
  return {centralRuntimeId:(await operations().challenge()).centralRuntimeId,observedAt:new Date().toISOString(),
    health:{status:"ready",revision:"c".repeat(40)},backup:{state:"unknown",method:null,lastVerifiedAt:null},usage:null};
}
test("core summaries require a platform administrator and distinguish missing signals from live central health",async()=>{
  assert.equal((await fetch(base+"/api/admin/supervision")).status,401);
  const summary=await operations().list(owner);
  assert.deepEqual(summary.items.map(i=>i.source),["maran","control","assistant"]);
  assert.equal(summary.items[0].signal,"missing"); assert.equal(summary.items[0].usage,null);
  assert.equal(summary.items[1].health.status,"ready"); assert.equal(summary.items[1].backup.state,"unknown");
  const response=await fetch(base+"/api/demo-login",{method:"POST",headers:{Origin:base,"Content-Type":"application/json"},body:JSON.stringify({persona:"viewer"})});
  const limited=response.headers.getSetCookie()[0].split(";")[0];
  assert.equal((await fetch(base+"/api/admin/supervision",{headers:{Cookie:limited}})).status,403);
});
test("source credentials cannot cross scopes or authorize a browser request",async()=>{
  assert.equal((await report("assistant",undefined,secrets.maran)).status,401);
  assert.equal((await report("other",undefined,secrets.maran)).status,401);
  assert.equal((await report("maran",undefined,secrets.maran,base)).status,401);
  assert.equal((await report()).status,200);
});
test("private data, false evidence, another epoch and old observations are rejected",async()=>{
  const body=await input();
  for(const changed of [{token:"private"},{centralRuntimeId:randomUUID()},{observedAt:new Date(Date.now()-360000).toISOString()},
    {usage:{day:supervisionDay(new Date()),spentUSD:0,reservedUSD:0,limitUSD:1,uncertain:false}},
    {backup:{state:"current",method:null,lastVerifiedAt:null}},
    {backup:{state:"current",method:"archive_readback_verified",lastVerifiedAt:body.observedAt}}])
    assert.ok([400,403].includes((await report("maran",{...body,...changed})).status));
});
test("real transport publishes sanitized source-scoped signals and replay cannot refresh them",async()=>{
  const now=new Date();
  const result=await publishOperation({source:"assistant",origin:base,secret:secrets.assistant,fixture:true,now:()=>now,
    read:async()=>({health:{status:"ready",revision:"d".repeat(40)},backup:{state:"current",method:"archive_readback_verified",lastVerifiedAt:new Date(now.getTime()-1000).toISOString()},
      usage:{day:supervisionDay(now),spentUSD:0,reservedUSD:0.1,limitUSD:1,uncertain:true}})});
  assert.equal(result.status,"operations_signal_accepted");
  const body={...await input(),observedAt:new Date(Date.now()+10).toISOString()};
  const first=await (await report("maran",body)).json(),replay=await(await report("maran",body)).json();
  assert.equal(replay.replayed,true);assert.equal(replay.receivedAt,first.receivedAt);
  assert.equal((await report("maran",{...body,health:{status:"error",revision:null}})).status,409);
  const res=await fetch(base+"/api/admin/supervision",{headers:{Cookie:cookie}}),data=await res.json();
  const assistant=data.core.items.find((i:any)=>i.source==="assistant");
  assert.equal(assistant.usage.spentUSD,0); assert.equal(assistant.usage.uncertain,true);
  for(const sensitive of [secrets.maran,secrets.assistant,"credential_hash","centralRuntimeId","payload"])assert.equal(JSON.stringify(data).includes(sensitive),false);
});
test("rotation, stale data and the Argentina day boundary remove current usage",async()=>{
  assert.equal((await new Operations(control.store,{...secrets,assistant:"e".repeat(64)}).list(owner)).items[2].signal,"missing");
  const future=new Date(Date.now()+16*60000),old=await operations().list(owner,future);
  assert.equal(old.items[2].signal,"stale");assert.equal(old.items[2].usage,null);
  const state=await operations().challenge(),oldRuntime=state.centralRuntimeId;
  await control.store.central.query("UPDATE xenia_control.recovery_state SET runtime_id=$1",[randomUUID()]);
  try {
    assert.equal((await operations().list(owner)).items[2].signal,"missing");
    assert.equal((await report("maran",{...await input(),centralRuntimeId:oldRuntime})).status,403);
  } finally {await control.store.central.query("UPDATE xenia_control.recovery_state SET runtime_id=$1",[oldRuntime]);}
});
test("recovery freezes both observation endpoints and the operations table",async()=>{
  const body=await input();await control.store.central.query("UPDATE xenia_control.recovery_state SET state='frozen'");
  try {
    assert.equal((await report()).status,503);assert.equal((await report("maran",body)).status,503);
    await assert.rejects(control.store.central.query("TRUNCATE xenia_control.operations_signals"),(e:any)=>e.code==="55000");
  } finally {await control.store.central.query("UPDATE xenia_control.recovery_state SET state='ready'");}
});
test("transport rejects untrusted origins before fetching or reading a source",async()=>{
  let calls=0;
  await assert.rejects(publishOperation({source:"maran",origin:"https://example.com",secret:secrets.maran,read:async()=>{calls++;return{} as any;},fetchImpl:async()=>{calls++;return new Response();}}));
  assert.equal(calls,0);
});
