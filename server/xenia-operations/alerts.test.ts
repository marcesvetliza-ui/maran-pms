import { test } from "node:test";
import assert from "node:assert/strict";
import { noticeConfig, expectedAssistantSlot, backupNeedsNotice, notifyAssistantBackup } from "./alerts";
import type { OperationSignal } from "../../shared/xeniaOperations";

const env = {XENIA_OPERATIONS_ALERTS_ENABLED:"true",XENIA_OPERATIONS_ALERT_FROM:"Xenia <robot@example.test>",
  XENIA_OPERATIONS_ALERT_TO:"operator@example.test",XENIA_OPERATIONS_ALERT_API_KEY:"re_"+"x".repeat(32),XENIA_OPERATIONS_ALERTS_START:"2026-12-15T18"};
const config=noticeConfig(env)!;
const observation = (at="2026-12-15T18:00:20Z") => ({health:{status:"ready",revision:"a".repeat(40)},
  backup:{state:"current",method:"archive_readback_verified",lastVerifiedAt:at},usage:null}) as Omit<OperationSignal,"centralRuntimeId"|"observedAt">;
test("disabled notification configuration is inert and rejects header injection when enabled",()=>{
  assert.equal(noticeConfig({}),undefined);
  for(const changed of [{XENIA_OPERATIONS_ALERT_TO:"operator@example.test\n"},{XENIA_OPERATIONS_ALERT_TO:"a@example.test,b@example.test"},{XENIA_OPERATIONS_ALERT_FROM:"Xenia\r\nBcc: a@b.test"},
    {XENIA_OPERATIONS_ALERT_API_KEY:"bad"},{XENIA_OPERATIONS_ALERTS_START:"2026-02-31T18"}])
    assert.throws(()=>noticeConfig({...env,...changed}));
});
test("expected windows cross midnight, month and year with a bounded grace and explicit start",()=>{
  assert.equal(expectedAssistantSlot(new Date("2027-01-01T02:00:00Z")),"2026-12-31T18");
  assert.equal(expectedAssistantSlot(new Date("2026-12-16T06:00:00Z")),"2026-12-16T06");
  assert.equal(backupNeedsNotice(new Date("2026-12-15T18:29:59Z"),config.start),false);
  assert.equal(backupNeedsNotice(new Date("2026-12-15T18:30:00Z"),config.start),true);
  assert.equal(backupNeedsNotice(new Date("2026-12-15T17:59:59Z"),config.start),false);
});
test("healthy copies and disabled notices cause zero provider requests",async()=>{
  let calls=0;const fetchImpl=async()=>{calls++;return new Response("{}",{status:200});};
  assert.equal((await notifyAssistantBackup({now:new Date("2026-12-15T19:00:00Z"),fetchImpl})).status,"disabled");
  assert.equal((await notifyAssistantBackup({config,observation:observation(),now:new Date("2026-12-15T19:00:00Z"),fetchImpl})).status,"not_needed");
  assert.equal(calls,0);
});
test("a missed next window is detected before the eighteen-hour display TTL",()=>{
  assert.equal(backupNeedsNotice(new Date("2026-12-16T06:30:00Z"),config.start,observation()),true);
});
test("failed, unavailable and missing evidence use the same bounded idempotent owner notice",async()=>{
  const requests:RequestInit[]=[];
  const fetchImpl:typeof fetch=async(url,init)=>{assert.equal(url,"https://api.resend.com/emails");requests.push(init!);return new Response("{}",{status:200});};
  const now=new Date("2026-12-16T06:30:00Z");
  assert.equal((await notifyAssistantBackup({config,now,fetchImpl})).status,"accepted");
  const failed=observation();failed.backup.state="failed";
  assert.equal((await notifyAssistantBackup({config,observation:failed,now:new Date("2026-12-16T07:20:00Z"),fetchImpl})).status,"accepted");
  assert.equal(requests.length,2);assert.equal(requests[0].body,requests[1].body);
  assert.equal((requests[0].headers as any)["Idempotency-Key"],(requests[1].headers as any)["Idempotency-Key"]);
  const body=JSON.parse(requests[0].body as string);
  assert.deepEqual(body.to,[env.XENIA_OPERATIONS_ALERT_TO]);
  for(const forbidden of [env.XENIA_OPERATIONS_ALERT_API_KEY,"archiveDigest","SUPPORT_SHARED_SECRET"])assert.equal(body.text.includes(forbidden),false);
  assert.equal(requests[0].redirect,"error");assert.ok(requests[0].signal);
});
test("provider refusal or timeout returns only a sanitized result without retries",async()=>{
  let calls=0;
  assert.deepEqual(await notifyAssistantBackup({config,now:new Date("2026-12-16T07:00:00Z"),fetchImpl:async()=>{calls++;return new Response("secret-provider-error",{status:403});}}),{status:"failed"});
  assert.deepEqual(await notifyAssistantBackup({config,now:new Date("2026-12-16T07:00:00Z"),fetchImpl:async()=>{calls++;throw Error("secret-provider-error");}}),{status:"failed"});
  assert.equal(calls,2);
});
