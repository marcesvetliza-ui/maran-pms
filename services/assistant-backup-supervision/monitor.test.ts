import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash, createHmac } from "node:crypto";
import { Readable } from "node:stream";
import { GetObjectCommand, type GetObjectCommandOutput } from "@aws-sdk/client-s3";
import { SCOPE, assess, check, completionExitCode, noticeMessage, readConfig, readScheduledEvidence, testId, type Config } from "./monitor";

const now = new Date("2026-12-20T14:00:00Z"), slot = "2026-12-20T06", revision = "9".repeat(40);
const key = Buffer.alloc(32, 11), id = "b42d6ec1-3cbf-40f6-85ca-5085cda6ae55";
const email = "operator@example.test", from = "Xenia <support@example.test>";
const env: NodeJS.ProcessEnv = {
  XENIA_ENSAYO_MONITOR_ENABLED: "true", RAILWAY_PROJECT_ID: SCOPE.project, RAILWAY_ENVIRONMENT_ID: SCOPE.environment,
  RAILWAY_SERVICE_NAME: SCOPE.service, RAILWAY_SERVICE_ID: id, XENIA_ENSAYO_MONITOR_SERVICE_ID: id,
  SUPPORT_INSTALLATION_ID: SCOPE.installation, SUPPORT_APP_VERSION: revision,
  XENIA_ASSISTANT_BACKUP_HEALTH_URL: SCOPE.health, XENIA_ENSAYO_MONITOR_START: slot,
  XENIA_ASSISTANT_BACKUP_ENDPOINT: SCOPE.endpoint, XENIA_ASSISTANT_BACKUP_BUCKET: SCOPE.bucket,
  XENIA_ASSISTANT_BACKUP_REGION: "us-test-1", XENIA_ASSISTANT_BACKUP_ACCESS_KEY_ID: "read-only-fixture",
  XENIA_ASSISTANT_BACKUP_SECRET_ACCESS_KEY: "fixture-secret", XENIA_ASSISTANT_BACKUP_ENCRYPTION_KEY: key.toString("base64"),
  XENIA_OPERATIONS_ALERTS_ENABLED: "true", XENIA_OPERATIONS_ALERT_FROM: from, XENIA_OPERATIONS_ALERT_TO: email,
  XENIA_OPERATIONS_ALERT_API_KEY: "re_" + "x".repeat(30),
  XENIA_ENSAYO_MONITOR_RECIPIENT_HASHES: createHash("sha256").update(email).digest("hex"),
};
const config = () => readConfig(env)!;
const sign = (data: unknown) => Buffer.from(JSON.stringify({ data, signature: createHmac("sha256", createHmac("sha256", key).update("xenia-assistant-receipt-v1").digest()).update(JSON.stringify(data)).digest("hex") }));
const owner = { format: 1, profile: "xenia-assistant", installation: SCOPE.installation, mode: "live", keyId: createHash("sha256").update(key).digest("hex"), files: "database-only-v1" };
const objectKey = `assistant/${SCOPE.installation}/archives/${slot}-${id}.xab`;
const claimKey = `assistant/${SCOPE.installation}/attempts/${slot}.json`;
const attempt = { format: 1, slot, objectKey, startedAt: "2026-12-20T06:00:00.000Z" };
const receipt = { format: 1, profile: "xenia-assistant", installation: SCOPE.installation, revision, pointId: id, slot, objectKey, digest: "a".repeat(64), bytes: 1234, createdAt: attempt.startedAt };
function store() { return new Map<string, Buffer>([["xenia-assistant-owner.v1.json", sign(owner)], [claimKey, sign(attempt)], [objectKey + ".receipt.json", sign(receipt)]]); }
function client(objects = store()) {
  const calls: string[] = [];
  return { calls, async send(command: GetObjectCommand): Promise<GetObjectCommandOutput> {
    assert.ok(command instanceof GetObjectCommand); assert.equal(command.input.Bucket, SCOPE.bucket);
    const path = command.input.Key!; calls.push(path);
    const value = objects.get(path); if (!value) throw { $metadata: { httpStatusCode: 404 } };
    return { Body: Readable.from([value]) as any, ContentLength: value.length, $metadata: {} };
  } };
}
const health = { status: "ok", mode: "pilot", version: revision, configured: true, conversational: true, workflowSimulation: false, engine: "codex", chatRuntime: { id: "fixture" } };
function transport(status = 200, healthValue = health) {
  const mails: { key: string; body: any }[] = [];
  return { mails, fetchImpl: (async (url: any, init: any) => {
    if (String(url) === SCOPE.health) { assert.equal(init.redirect, "error"); return Response.json(healthValue); }
    assert.equal(String(url), "https://api.resend.com/emails"); assert.equal(init.redirect, "error");
    assert.equal(init.method, "POST"); mails.push({ key: init.headers["Idempotency-Key"], body: JSON.parse(init.body) });
    return new Response("", { status });
  }) as typeof fetch };
}
test("disabled monitor ignores all credentials and malformed configuration", () => {
  assert.equal(readConfig({}), undefined); assert.equal(readConfig({ ...env, XENIA_ENSAYO_MONITOR_ENABLED: "false", XENIA_ASSISTANT_BACKUP_ENCRYPTION_KEY: "bad" }), undefined);
});
test("configuration binds the exact project, service, installation, private origin, bucket and operator", () => {
  assert.equal(config().storage.region, "us-test-1");
  for (const changed of [
    { RAILWAY_PROJECT_ID: "maran" }, { RAILWAY_ENVIRONMENT_ID: "another" }, { RAILWAY_SERVICE_NAME: "other" },
    { RAILWAY_SERVICE_ID: "c42d6ec1-3cbf-40f6-85ca-5085cda6ae55" }, { SUPPORT_INSTALLATION_ID: "xenia-demo" },
    { SUPPORT_APP_VERSION: "latest" }, { XENIA_ASSISTANT_BACKUP_HEALTH_URL: "https://public.example/health" },
    { XENIA_ASSISTANT_BACKUP_BUCKET: "xenia-assistant-demo-backups" }, { XENIA_ASSISTANT_BACKUP_ENDPOINT: "https://different.invalid" },
    { XENIA_ASSISTANT_BACKUP_ENCRYPTION_KEY: "bad" }, { XENIA_ENSAYO_MONITOR_START: "2026-02-30T06" },
    { XENIA_OPERATIONS_ALERT_TO: "customer@example.test" }, { ASSISTANT_DATABASE_URL: "postgres://private" },
    { OPENAI_API_KEY: "unneeded" }, { RAILWAY_TOKEN: "unneeded" },
  ]) assert.throws(() => readConfig({ ...env, ...changed }));
});
test("scheduled evidence is authenticated and uses only bounded metadata GETs", async () => {
  const s = client(); const evidence = await readScheduledEvidence(config(), slot, now, AbortSignal.timeout(1000), s);
  assert.equal(evidence.backup!.state, "verified"); assert.equal(evidence.backup!.lastVerifiedAt, attempt.startedAt);
  assert.equal(s.calls.length, 5); assert.ok(s.calls.every(p => !p.endsWith(".xab")));
  assert.equal(assess(config(), evidence, true, now).state, "current");
});
test("a manual copy never masks a missing scheduled attempt", async () => {
  const objects = store(); objects.delete(claimKey);
  objects.set(`assistant/${SCOPE.installation}/attempts/2026-12-20Tmanual-${id}.json`, sign({ ...attempt, slot: "2026-12-20Tmanual-" + id }));
  const s = client(objects), evidence = await readScheduledEvidence(config(), slot, now, AbortSignal.timeout(1000), s);
  assert.equal(evidence.backup!.state, "unverified"); assert.equal(assess(config(), evidence, true, now).state, "missing");
  assert.ok(s.calls.every(p => !p.includes("manual")));
});
test("bad signatures, foreign identity, revision mismatch and changed claims are never current", async () => {
  for (const [name, value] of [
    ["xenia-assistant-owner.v1.json", sign({ ...owner, installation: "xenia-demo" })],
    [claimKey, Buffer.from(JSON.stringify({ data: attempt, signature: "0".repeat(64) }))],
    [claimKey, sign({ ...attempt, objectKey: "assistant/foreign/archives/not-authorized.xab" })],
    [objectKey + ".receipt.json", sign({ ...receipt, revision: "8".repeat(40) })],
    [objectKey + ".receipt.json", Buffer.alloc(8193, 1)],
  ] as [string, Buffer][]) {
    const objects = store(); objects.set(name, value);
    await assert.rejects(readScheduledEvidence(config(), slot, now, AbortSignal.timeout(1000), client(objects)));
  }
  const s = client(), original = s.send.bind(s); let count = 0;
  s.send = async command => { if (command.input.Key === claimKey && ++count === 2) return { Body: Readable.from([sign({ ...attempt, startedAt: "2026-12-20T06:01:00.000Z" })]) as any, $metadata: {} }; return original(command); };
  await assert.rejects(readScheduledEvidence(config(), slot, now, AbortSignal.timeout(1000), s));
});
test("missing receipt after thirty minutes is a failed backup, never a successful zero", async () => {
  const objects = store(); objects.delete(objectKey + ".receipt.json");
  const evidence = await readScheduledEvidence(config(), slot, now, AbortSignal.timeout(1000), client(objects));
  assert.equal(evidence.backup!.state, "failed"); const result = assess(config(), evidence, true, now);
  assert.equal(result.state, "failed"); assert.equal(result.needsNotice, true);
});
test("completion grace, previous-day slot and monitoring start are explicit", () => {
  assert.equal(assess(config(), undefined, false, new Date("2026-12-20T06:29:59Z")).needsNotice, false);
  assert.equal(assess(config(), undefined, false, new Date("2026-12-20T06:30:00Z")).needsNotice, true);
  const before = assess(config(), undefined, false, new Date("2026-12-20T05:59:59Z"));
  assert.equal(before.slot, "2026-12-19T18"); assert.equal(before.state, "awaiting_first_window");
});
test("healthy check sends no email and never calls a database or model", async () => {
  const t = transport(), result = await check(config(), { now, client: client(), fetchImpl: t.fetchImpl });
  assert.equal(result.state, "current"); assert.equal(result.needsNotice, false); assert.equal(result.notice, "not_needed");
  assert.equal(result.sourceDatabaseConnected, false); assert.equal(result.modelCalls, 0); assert.equal(result.storageWrites, 0); assert.equal(t.mails.length, 0);
});
test("a real detected incident remains unhealthy after its bounded operator notice is accepted", async () => {
  const t = transport(), objects = store(); objects.delete(claimKey);
  const one = await check(config(), { now, client: client(objects), fetchImpl: t.fetchImpl });
  const two = await check(config(), { now: new Date("2026-12-20T14:10:00Z"), client: client(objects), fetchImpl: t.fetchImpl });
  assert.equal(one.state, "missing"); assert.equal(one.needsNotice, true); assert.equal(one.notice, "accepted"); assert.equal(completionExitCode(one), 0);
  assert.equal(two.needsNotice, true); assert.equal(t.mails.length, 2);
  assert.equal(t.mails[0].key, t.mails[1].key); assert.deepEqual(t.mails[0].body, t.mails[1].body);
  assert.deepEqual(t.mails[0].body.to, [email]);
  assert.notEqual(t.mails[0].key, noticeMessage(config(), "2026-12-20T18").key);
});
test("version mismatch and failed delivery stay visible and fail the monitor", async () => {
  const t = transport(503, { ...health, version: "8".repeat(40) });
  const result = await check(config(), { now, client: client(), fetchImpl: t.fetchImpl });
  assert.equal(result.state, "source_unavailable"); assert.equal(result.sourceMatches, false); assert.equal(result.notice, "failed"); assert.equal(completionExitCode(result), 1);
  assert.equal(completionExitCode({ needsNotice: true, notice: "disabled" }), 1);
});
test("delivery probe is explicitly authorized, expires and is visibly separated from real incidents", () => {
  assert.throws(() => testId(env, now));
  const e = { ...env, XENIA_ENSAYO_MONITOR_TEST_ID: id, XENIA_ENSAYO_MONITOR_TEST_UNTIL: "2026-12-20T15:00:00Z", XENIA_ENSAYO_MONITOR_TEST_AUTHORIZATION: "TEST_OWNED_ALERT_ROUTE_20261220" };
  assert.equal(testId(e, now), id); assert.throws(() => testId({ ...e, XENIA_ENSAYO_MONITOR_TEST_UNTIL: "2026-12-20T19:00:00Z" }, now));
  assert.throws(() => testId(e, new Date("2026-12-20T15:00:00Z")));
  const message = noticeMessage(config(), slot, id); assert.match(message.body.subject, /PRUEBA/); assert.match(message.body.text, /No informa una falla real/);
  assert.notEqual(message.key, noticeMessage(config(), slot).key);
});

const nextRevision='8'.repeat(40), manualSlot='2026-12-20Tmanual-e42d6ec1-3cbf-40f6-85ca-5085cda6ae55';
const manualClaimKey=`assistant/${SCOPE.installation}/attempts/${manualSlot}.json`;
const manualObjectKey=`assistant/${SCOPE.installation}/archives/${manualSlot}-d42d6ec1-3cbf-40f6-85ca-5085cda6ae55.xab`;
const releaseEnv={...env,SUPPORT_APP_VERSION:nextRevision,XENIA_ENSAYO_RELEASE_PREVIOUS_REVISION:revision,
 XENIA_ENSAYO_RELEASE_SLOT:slot,XENIA_ENSAYO_RELEASE_MANUAL_SLOT:manualSlot,XENIA_ENSAYO_RELEASE_PUBLISHED_AT:'2026-12-20T13:00:00.000Z'};
const manualAttempt={...attempt,slot:manualSlot,objectKey:manualObjectKey,startedAt:'2026-12-20T13:05:00.000Z'};
const manualReceipt={...receipt,revision:nextRevision,pointId:'c42d6ec1-3cbf-40f6-85ca-5085cda6ae55',slot:manualSlot,objectKey:manualObjectKey,createdAt:manualAttempt.startedAt};
function releaseStore(){const objects=store();objects.set(manualClaimKey,sign(manualAttempt));objects.set(manualObjectKey+'.receipt.json',sign(manualReceipt));return objects;}
async function releaseCheck(objects=releaseStore(),at=now){return check(readConfig(releaseEnv)!,{now:at,client:client(objects),fetchImpl:transport(200,{...health,version:nextRevision}).fetchImpl,notify:false});}
test('a release requires the previous scheduled point and an additional verified point for the exact running revision',async()=>{
 const s=client(releaseStore()),t=transport(200,{...health,version:nextRevision});
 const result=await check(readConfig(releaseEnv)!,{now,client:s,fetchImpl:t.fetchImpl});
 assert.equal(result.state,'current');assert.equal(result.needsNotice,false);assert.equal(result.releaseTransition,true);
 assert.equal(result.sourceRevision,nextRevision);assert.equal(result.scheduledRevision,revision);assert.equal(result.releasePointVerified,true);
 assert.equal(result.releaseWindowEnds,'2026-12-20T18:00:00.000Z');assert.equal(s.calls.length,10);assert.equal(t.mails.length,0);
 assert.ok(s.calls.every(p=>!p.endsWith('.xab')));assert.equal(result.storageWrites,0);assert.equal(result.modelCalls,0);
});
test('a verified release point never replaces a missing or failed scheduled point',async()=>{
 const missing=releaseStore();missing.delete(claimKey);const a=await releaseCheck(missing);assert.equal(a.state,'missing');assert.equal(a.needsNotice,true);
 const failed=releaseStore();failed.delete(objectKey+'.receipt.json');const b=await releaseCheck(failed);assert.equal(b.state,'failed');assert.equal(b.needsNotice,true);
});
test('an old revision, incomplete point, reused point id, bad signature or invalid time fails the release check',async()=>{
 for(const change of [null,sign({...manualReceipt,revision}),sign({...manualReceipt,pointId:id}),
  Buffer.from(JSON.stringify({data:manualReceipt,signature:'0'.repeat(64)}))]){
  const objects=releaseStore();if(change===null)objects.delete(manualObjectKey+'.receipt.json');else objects.set(manualObjectKey+'.receipt.json',change);
  const result=await releaseCheck(objects);assert.equal(result.state,'release_copy_unverified');assert.equal(result.needsNotice,true);
 }
 for(const startedAt of ['2026-12-20T12:59:59.000Z','2026-12-20T15:00:00.000Z','2026-12-19T13:05:00.000Z']){
  const objects=releaseStore();objects.set(manualClaimKey,sign({...manualAttempt,startedAt}));objects.set(manualObjectKey+'.receipt.json',sign({...manualReceipt,createdAt:startedAt}));
  assert.equal((await releaseCheck(objects)).state,'release_copy_unverified');
 }
});
test('release evidence cannot escape its exact slot and archive prefix or change during the read',async()=>{
 const objects=releaseStore();objects.set(manualClaimKey,sign({...manualAttempt,objectKey:'assistant/foreign/archives/point.xab'}));
 const c=client(objects);const a=await check(readConfig(releaseEnv)!,{now,client:c,fetchImpl:transport(200,{...health,version:nextRevision}).fetchImpl,notify:false});
 assert.equal(a.state,'release_copy_unverified');assert.ok(c.calls.every(p=>!p.startsWith('assistant/foreign')));
 const s=client(releaseStore()),original=s.send.bind(s);let count=0;
 s.send=async command=>command.input.Key===manualClaimKey&&++count===2?{Body:Readable.from([sign({...manualAttempt,startedAt:'2026-12-20T13:06:00.000Z'})]) as any,$metadata:{}}:original(command);
 assert.equal((await check(readConfig(releaseEnv)!,{now,client:s,fetchImpl:transport(200,{...health,version:nextRevision}).fetchImpl,notify:false})).state,'release_copy_unverified');
});
test('the next scheduled window ignores release metadata and requires the current revision again',async()=>{
 const at=new Date('2026-12-20T18:31:00Z'),objects=releaseStore();
 const missing=await releaseCheck(objects,at);assert.equal(missing.state,'missing');assert.equal(missing.needsNotice,true);assert.equal(missing.releaseTransition,undefined);
 const nextSlot='2026-12-20T18',nextObject=objectKey.replace(slot,nextSlot),startedAt='2026-12-20T18:00:00.000Z';
 objects.set(`assistant/${SCOPE.installation}/attempts/${nextSlot}.json`,sign({...attempt,slot:nextSlot,objectKey:nextObject,startedAt}));
 objects.set(nextObject+'.receipt.json',sign({...receipt,revision:nextRevision,slot:nextSlot,objectKey:nextObject,createdAt:startedAt}));
 const s=client(objects),ok=await check(readConfig(releaseEnv)!,{now:at,client:s,fetchImpl:transport(200,{...health,version:nextRevision}).fetchImpl});
 assert.equal(ok.state,'current');assert.ok(s.calls.every(p=>!p.includes('manual')));
});
test('a release window has complete configuration and cannot be extended beyond one scheduled interval',()=>{
 for(const values of [{XENIA_ENSAYO_RELEASE_SLOT:''},{XENIA_ENSAYO_RELEASE_PREVIOUS_REVISION:nextRevision},
  {XENIA_ENSAYO_RELEASE_SLOT:'2026-02-30T06'},{XENIA_ENSAYO_RELEASE_MANUAL_SLOT:'arbitrary'},
  {XENIA_ENSAYO_RELEASE_PUBLISHED_AT:'2026-12-20T05:59:59.000Z'},
  {XENIA_ENSAYO_RELEASE_PUBLISHED_AT:'2026-12-20T18:00:00.000Z'}])assert.throws(()=>readConfig({...releaseEnv,...values}));
});
