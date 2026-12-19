import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readFile, writeFile, mkdir, stat, symlink } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import pg from "pg";
import { ChatStore } from "../chat-store";
import { PersistentAgentBudget } from "../agent/budget";
import { createService } from "../service";
import { assertAssistantRecoveryClear } from "../recovery-hold";
// @ts-expect-error Owns a fresh Unix-socket-only cluster and never accepts an operational URL.
import { createFixture } from "./test-postgres.mjs";
import { BackupError, LIMITS, readConfig, encryptionKey, type Identity } from "./config";
import { capture, restoreReview, unseal, seal, publishArchive, readArchive, sha256 } from "./archive";
import { connection, tool } from "./postgres";
import { runOnce, downloadVerified, slotAt, type Config } from "./offsite";

const exec = promisify(execFile), key = randomBytes(32), revision = "a".repeat(40),
  identity: Identity = { installation: "fixture-assistant", mode: "fixture", revision },
  origin = new Date("2026-12-11T06:01:00.000Z"), pools: pg.Pool[] = [];
let fixture: Awaited<ReturnType<typeof createFixture>>, sourceUrl: string, source: pg.Pool,
  encrypted: Buffer, sourceRows: Record<string, unknown>, manifest: Awaited<ReturnType<typeof capture>>["manifest"],
  fakeEndpoint: string, healthVersion = revision, healthCalls = 0, failHealthAt = 0,
  corruptReadback = false, rejectReceipt = false;
const objects = new Map<string, Map<string, { body: Buffer; size?: number }>>(),
  requests: { method: string; key: string; signed: boolean }[] = [];
const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const server = createServer(async (req, res) => {
  const u = new URL(req.url!, "http://fixture.invalid"), [bucket, ...parts] = decodeURIComponent(u.pathname.slice(1)).split("/"), objectKey = parts.join("/");
  const data = objects.get(bucket) || new Map(); objects.set(bucket, data);
  requests.push({ method: req.method!, key: objectKey, signed: /^AWS4-HMAC-SHA256 /.test(req.headers.authorization || "") });
  const error = (status: number, code: string) => { res.writeHead(status, { "Content-Type": "application/xml" }); res.end(`<Error><Code>${code}</Code></Error>`); };
  if (req.method === "GET" && !objectKey && u.searchParams.get("list-type") === "2") {
    res.setHeader("Content-Type", "application/xml");
    res.end(`<ListBucketResult><IsTruncated>false</IsTruncated>${[...data].map(([k,v]) => `<Contents><Key>${xml(k)}</Key><Size>${v.size ?? v.body.length}</Size><LastModified>2026-12-11T06:00:00.000Z</LastModified></Contents>`).join("")}</ListBucketResult>`); return;
  }
  if (req.method === "PUT") {
    const chunks = []; for await (const part of req) chunks.push(Buffer.from(part));
    if (req.headers["if-none-match"] !== "*") return error(400, "ConditionalWriteRequired");
    if (data.has(objectKey)) return error(412, "PreconditionFailed");
    if (rejectReceipt && objectKey.endsWith(".receipt.json")) return error(503, "ServiceUnavailable");
    data.set(objectKey, { body: Buffer.concat(chunks) }); res.writeHead(200); res.end(); return;
  }
  if (req.method === "GET" && data.has(objectKey)) {
    let value = data.get(objectKey)!.body;
    if (corruptReadback && objectKey.endsWith(".xab")) { value = Buffer.from(value); value[value.length - 1] ^= 1; }
    res.writeHead(200, { "Content-Length": value.length }); res.end(value); return;
  }
  if (req.method === "GET") return error(404, "NoSuchKey");
  error(405, "UnsupportedMethod");
});
const health = createServer((_req, res) => {
  healthCalls++;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ status: "ok", configured: true, conversational: true, workflowSimulation: false,
    engine: "codex", version: failHealthAt && healthCalls >= failHealthAt ? "b".repeat(40) : healthVersion, chatRuntime: { id: "synthetic-runtime" } }));
});
let healthUrl: string;
const pool = (url: string) => { const p = new pg.Pool({ connectionString: url, max: 2 }); pools.push(p); return p; };
async function rows(db: pg.Pool, table: string) {
  assert.match(table, /^[a-z_]+$/);
  return (await db.query(`SELECT to_jsonb(t) AS row FROM public.${table} t ORDER BY to_jsonb(t)::text`)).rows.map(r => r.row);
}
function settings(bucket = "fixture-" + randomUUID().slice(0, 8)): Config {
  return readConfig({ NODE_ENV: "test", XENIA_ASSISTANT_BACKUP_ENABLED: "true", SUPPORT_INSTALLATION_ID: identity.installation,
    SUPPORT_APP_VERSION: revision, XENIA_ASSISTANT_BACKUP_IDENTITY_MODE: "fixture", XENIA_ASSISTANT_BACKUP_FILES_MODE: "database-only-v1",
    XENIA_ASSISTANT_BACKUP_ENCRYPTION_KEY: key.toString("base64"), ASSISTANT_DATABASE_URL: sourceUrl,
    XENIA_ASSISTANT_BACKUP_PG_BIN: fixture.bin, XENIA_ASSISTANT_BACKUP_ENDPOINT: fakeEndpoint,
    XENIA_ASSISTANT_BACKUP_HEALTH_URL: healthUrl, XENIA_ASSISTANT_BACKUP_BUCKET: bucket,
    XENIA_ASSISTANT_BACKUP_ACCESS_KEY_ID: "synthetic-key", XENIA_ASSISTANT_BACKUP_SECRET_ACCESS_KEY: "synthetic-secret" })!;
}
before(async () => {
  fixture = await createFixture(); sourceUrl = await fixture.database(); source = pool(sourceUrl);
  await source.query(`CREATE TABLE support_cases(id uuid PRIMARY KEY,owner text NOT NULL,request_id uuid NOT NULL,data jsonb NOT NULL,UNIQUE(owner,request_id));
    CREATE TABLE support_runs(id uuid PRIMARY KEY,owner text NOT NULL,request_id uuid NOT NULL,case_id uuid REFERENCES support_cases(id),kind text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(owner,request_id));`);
  await new ChatStore(source, 2, 20, undefined, 1000000).initialize();
  await new PersistentAgentBudget(source, identity.installation, "fixture").initialize();
  await source.query(`CREATE TABLE official_agent_sessions(installation text NOT NULL,case_id uuid NOT NULL,owner text NOT NULL,revision text NOT NULL,
    runtime text NOT NULL,history jsonb NOT NULL,last_user_id text,read_ledger jsonb NOT NULL,PRIMARY KEY(installation,case_id));`);
  const caseId = randomUUID(), call = randomUUID(), attempt = randomUUID();
  await source.query("INSERT INTO support_cases VALUES($1,'fixture_owner',$2,$3)", [caseId, randomUUID(), {
    id: caseId, status: "queued", text: "Consulta ficticia de recuperación", createdBy: "fixture_owner",
    messages: [{ role: "user", text: "Historia ficticia que debe conservarse" }], queuedRequestedModel: "fixture-model", version: revision }]);
  await source.query("INSERT INTO support_runs(id,owner,request_id,case_id,kind,payload_digest) VALUES($1,'fixture_owner',$2,$3,'chat','fixture-idempotency')", [randomUUID(),randomUUID(),caseId]);
  await source.query("INSERT INTO support_chat_images VALUES($1,$2,'fixture_owner','fixture.png',$3,now())", [randomUUID(),caseId,"data:image/png;base64," + Buffer.from("FICTITIOUS_IMAGE_ONLY").toString("base64")]);
  await source.query("INSERT INTO support_usage_days VALUES('2026-12-11',12000,30000)");
  await source.query("INSERT INTO support_provider_calls(id,day,case_id,owner,reserved_micros,status,pricing) VALUES($1,'2026-12-11',$2,'fixture_owner',30000,'unknown',$3)", [call,caseId,{ model: "fixture", input: 5, output: 10 }]);
  await source.query("INSERT INTO support_budget_changes VALUES($1,'fixture_owner',1000000,'Cambio ficticio')", [randomUUID()]);
  await source.query("INSERT INTO support_usage_reconciliations VALUES($1,$2,'fixture_owner',12000,'Evidencia ficticia')", [randomUUID(),call]);
  await source.query("INSERT INTO support_sdk_attempts VALUES($1,$2,$3,500000)", [attempt,identity.installation,caseId]);
  await source.query("INSERT INTO support_sdk_calls(id,attempt,reserved_micros,status) VALUES($1,$2,30000,'unknown')", [call,attempt]);
  await source.query("INSERT INTO official_agent_sessions VALUES($1,$2,'fixture_owner',$3,'fixture-runtime',$4,'fixture-user-id',$5)",
    [identity.installation,caseId,revision, JSON.stringify([{ role: "user", text: "Sesión ficticia" }]), JSON.stringify([{ path: "fixture.ts", ranges: [[1,2]] }])]);
  await source.query("INSERT INTO support_notification_target(id,target_hash) VALUES(true,'fixture-target-hash')");
  for (const delivery of ["pending","sending","disabled","sent"]) await source.query(
    "INSERT INTO support_alerts(id,event_key,kind,title,body,case_id,delivery,attempts,mail_payload,lease_until) VALUES($1,$2,'owner_review','Aviso ficticio','Contenido ficticio',$3,$4,1,$5,now()+interval '1 minute')",
    [randomUUID(),"fixture/"+delivery,caseId,delivery,{ to: ["fixture@example.invalid"], text: "No enviar" }]);
  const snapshot = await capture({ databaseUrl: sourceUrl, identity, key, pgBin: fixture.bin, now: origin });
  encrypted = snapshot.encrypted; manifest = snapshot.manifest; sourceRows = {};
  for (const table of manifest.tables) sourceRows[table] = await rows(source, table);
  server.listen(0, "127.0.0.1"); health.listen(0,"127.0.0.1");
  await Promise.all([server,health].map(s=>new Promise<void>(r=>s.once("listening",r))));
  fakeEndpoint = `http://127.0.0.1:${(server.address() as any).port}`;
  healthUrl = `http://127.0.0.1:${(health.address() as any).port}/health`;
});
after(async () => {
  await Promise.all(pools.map(p=>p.end())); await fixture?.close(); key.fill(0);
  await Promise.all([server,health].map(s=>new Promise<void>(r=>{ s.close(()=>r()); s.closeAllConnections(); })));
});

test("disabled configuration touches neither database, keys nor network; unsafe options are refused", async () => {
  assert.equal(readConfig({}), undefined); assert.equal(readConfig({ XENIA_ASSISTANT_BACKUP_ENABLED: "false", ASSISTANT_DATABASE_URL: "invalid" }), undefined);
  assert.throws(()=>readConfig({XENIA_ASSISTANT_BACKUP_ENABLED:"yes"}), /BACKUP_ENABLED_CONFIGURATION/);
  assert.throws(()=>encryptionKey({XENIA_ASSISTANT_BACKUP_ENCRYPTION_KEY:key.toString("base64")+"="}), /BACKUP_KEY_CONFIGURATION/);
  assert.throws(()=>connection(sourceUrl+"&options=-c%20search_path=other",true), /BACKUP_DATABASE_CONFIGURATION/);
  const output = await exec(process.execPath,[fileURLToPath(new URL("./dist/backup.mjs",import.meta.url)),"once"],
    {env:{PATH:process.env.PATH,XENIA_ASSISTANT_BACKUP_ENABLED:"false"}});
  assert.deepEqual(JSON.parse(output.stdout),{status:"disabled"});
});
test("the encrypted custom dump preserves every conversation, capture, session, budget and idempotency record", async () => {
  assert.equal(manifest.serverMajor,18); assert.equal(manifest.dumpMajor,18); assert.equal(manifest.tables.length,14);
  const opened = unseal(encrypted,key,identity); assert.equal(opened.dump.subarray(0,5).toString(),"PGDMP");
  assert.equal(opened.manifest.dumpSha256,sha256(opened.dump)); assert.ok(opened.dump.length>0);
  const targetUrl = await fixture.database(), target=pool(targetUrl);
  const result=await restoreReview({encrypted,key,identity,targetUrl,confirmation:"ISOLATED_REVIEW_ONLY",pgBin:fixture.bin});
  assert.equal(result.status,"restored_review_only"); assert.equal(result.serviceEnabled,false); assert.equal(result.heldAlerts,3);
  for(const table of manifest.tables) if(table!=="support_alerts") assert.deepEqual(await rows(target,table),sourceRows[table],table);
  const alerts=await rows(target,"support_alerts") as any[];
  assert.equal(alerts.filter(x=>x.delivery==="held_recovery").length,3); assert.equal(alerts.filter(x=>x.delivery==="sent").length,1);
  const hold=(await target.query("SELECT * FROM support_recovery_hold")).rows[0];
  assert.equal(hold.point_id,manifest.pointId); assert.equal(hold.outbox_before.length,3);
  assert.deepEqual(hold.outbox_before.map((x:any)=>x.delivery).sort(),["disabled","pending","sending"]);
  await assert.rejects(()=>assertAssistantRecoveryClear(target),/revisión aislada/);
  // The source stays writable and unchanged by the recovery.
  await source.query("INSERT INTO support_budget_changes VALUES($1,'fixture_owner',1000000,'Escritura posterior al respaldo')",[randomUUID()]);
});
test("a restored database refuses real service startup before runtime factories, workers or mail", async () => {
  const targetUrl=await fixture.database(); await restoreReview({encrypted,key,identity,targetUrl,confirmation:"ISOLATED_REVIEW_ONLY",pgBin:fixture.bin});
  let factories=0, sends=0;
  await assert.rejects(()=>createService({databaseUrl:targetUrl,secret:"fixture-secret-".repeat(4),version:revision,sourceRoot:"/synthetic-unused",
    model:"fixture",conversational:true,chatRuntimeFactory:async()=>{factories++;throw Error("Must not start");},
    chatSendNotification:async()=>{sends++;throw Error("Must not send");}}),/revisión aislada/);
  assert.equal(factories,0); assert.equal(sends,0);
});
test("wrong keys, modified ciphertext, wrong identity and missing confirmation fail before any destination writes", async () => {
  const targetUrl=await fixture.database(), target=pool(targetUrl), bad=Buffer.from(encrypted); bad[bad.length-1]^=1;
  for(const options of [{key:randomBytes(32)}, {encrypted:bad}, {identity:{...identity,installation:"other-fixture"}}, {confirmation:""}]) {
    await assert.rejects(()=>restoreReview({encrypted,key,identity,targetUrl,confirmation:"ISOLATED_REVIEW_ONLY",pgBin:fixture.bin,...options}));
    assert.equal((await target.query("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname='public'")).rows[0].n,0);
  }
});
test("existing destinations and the live source are never overwritten",async()=>{
  const targetUrl=await fixture.database(),target=pool(targetUrl);await target.query("CREATE TABLE sentinel(value text); INSERT INTO sentinel VALUES('KEEP_FIXTURE')");
  for(const destination of [targetUrl,sourceUrl])await assert.rejects(()=>restoreReview({encrypted,key,identity,targetUrl:destination,confirmation:"ISOLATED_REVIEW_ONLY",pgBin:fixture.bin}),/RESTORE_TARGET_NOT_EMPTY/);
  assert.equal((await target.query("SELECT value FROM sentinel")).rows[0].value,"KEEP_FIXTURE");
  assert.equal((await target.query("SELECT to_regclass('support_recovery_hold') AS held")).rows[0].held,null);
  const enumUrl=await fixture.database(),enumPool=pool(enumUrl);await enumPool.query("CREATE TYPE fixture_sentinel AS ENUM ('keep')");
  await assert.rejects(()=>restoreReview({encrypted,key,identity,targetUrl:enumUrl,confirmation:"ISOLATED_REVIEW_ONLY",pgBin:fixture.bin}),/RESTORE_TARGET_NOT_EMPTY/);
  assert.equal((await enumPool.query("SELECT to_regclass('support_recovery_hold') AS held")).rows[0].held,null);
});
test("a PMS table or a different installation prevents capture, with no source mutation",async()=>{
  await source.query("CREATE TABLE reservations(id integer)");
  try{await assert.rejects(()=>capture({databaseUrl:sourceUrl,identity,key,pgBin:fixture.bin}),/ASSISTANT_SCHEMA_MISMATCH/);}
  finally{await source.query("DROP TABLE reservations");}
  await assert.rejects(()=>capture({databaseUrl:sourceUrl,identity:{...identity,installation:"another-fixture"},key,pgBin:fixture.bin}),/ASSISTANT_IDENTITY_MISMATCH/);
  await source.query("CREATE SCHEMA unrelated_fixture");
  try{await assert.rejects(()=>capture({databaseUrl:sourceUrl,identity,key,pgBin:fixture.bin}),/ASSISTANT_SCHEMA_MISMATCH/);}
  finally{await source.query("DROP SCHEMA unrelated_fixture");}
});
test("archives publish atomically with private permissions, never overwrite and refuse symlinks",async()=>{
  const path=join(fixture.base,"snapshot.xab"); await publishArchive(path,encrypted);
  assert.equal((await stat(path)).mode&0o777,0o600); assert.deepEqual(await readArchive(path),encrypted);
  await assert.rejects(()=>publishArchive(path,encrypted)); const link=join(fixture.base,"linked.xab");await symlink(path,link);
  await assert.rejects(()=>readArchive(link)); assert.deepEqual(await readFile(path),encrypted);
});

test("a signed encrypted remote copy is read back, authenticated and recovered without a surviving source URL",async()=>{
  const c=settings(),start=requests.length,result=await runOnce(c,origin);
  assert.equal(result.status,"stored_verified");if(result.status!=="stored_verified")throw Error("Expected fixture backup");
  assert.ok(result.dumpBytes>0);assert.ok(result.encryptedBytes<=LIMITS.archiveBytes);
  assert.ok(requests.slice(start).every(r=>r.signed));assert.ok(requests.slice(start).every(r=>["GET","PUT"].includes(r.method)));
  const downloaded=await downloadVerified({...c,databaseUrl:"not-a-source-url"},result.objectKey);
  const targetUrl=await fixture.database(),target=pool(targetUrl);
  await restoreReview({encrypted:downloaded,key,identity,targetUrl,confirmation:"ISOLATED_REVIEW_ONLY",pgBin:fixture.bin});
  assert.deepEqual(await rows(target,"support_cases"),await rows(source,"support_cases"));
  assert.deepEqual(await rows(target,"support_chat_images"),await rows(source,"support_chat_images"));
  assert.deepEqual(await rows(target,"support_usage_days"),await rows(source,"support_usage_days"));
  assert.equal((await runOnce(c,origin)).status,"already_attempted");
  assert.equal(requests.slice(start).filter(r=>r.method==="PUT"&&r.key.endsWith(".xab")).length,1);
});
test("overlapping workers publish at most one archive for a source and a scheduled slot",async()=>{
  const c=settings(),start=requests.length,results=await Promise.all([runOnce(c,origin),runOnce(c,origin)]);
  assert.equal(results.filter(r=>r.status==="stored_verified").length,1);
  assert.ok(results.some(r=>r.status==="busy"||r.status==="already_attempted"));
  assert.equal(requests.slice(start).filter(r=>r.method==="PUT"&&r.key.endsWith(".xab")).length,1);
});
test("the two one-hour windows skip all other times without database or storage activity",async()=>{
  assert.equal(slotAt(new Date("2026-12-11T06:59:59Z")),"2026-12-11T06");
  assert.equal(slotAt(new Date("2026-12-11T18:00:00Z")),"2026-12-11T18");
  const c=settings(),start=requests.length;
  assert.deepEqual(await runOnce({...c,databaseUrl:"invalid"},new Date("2026-12-11T07:00:00Z")),{status:"outside_window"});
  assert.equal(requests.length,start);
});
test("scheduled jobs refuse public database traffic before health, database or object storage requests",async()=>{
  const c=settings(),start=requests.length,checks=healthCalls;
  await assert.rejects(()=>runOnce({...c,testMode:false,databaseUrl:"postgresql://synthetic:fake@public.example.invalid/source"},origin),/BACKUP_PRIVATE_DATABASE_REQUIRED/);
  await assert.rejects(()=>runOnce({...c,testMode:false,databaseUrl:sourceUrl},origin),/BACKUP_PRIVATE_DATABASE_REQUIRED/);
  assert.equal(requests.length,start);assert.equal(healthCalls,checks);
});
test("corrupt remote read-back cannot create a success receipt and the failed slot cannot retry",async()=>{
  const c=settings();corruptReadback=true;
  try{await assert.rejects(()=>runOnce(c,origin),/REMOTE_READBACK_MISMATCH/);}finally{corruptReadback=false;}
  assert.equal([...objects.get(c.storage.bucket)!.keys()].filter(k=>k.endsWith(".receipt.json")).length,0);
  assert.equal((await runOnce(c,origin)).status,"already_attempted");
});
test("a provider error causes one write attempt; an uploaded object without a receipt is not reported verified",async()=>{
  const c=settings(),start=requests.length;rejectReceipt=true;
  try{await assert.rejects(()=>runOnce(c,origin),/REMOTE_WRITE_FAILED/);}finally{rejectReceipt=false;}
  const puts=requests.slice(start).filter(r=>r.method==="PUT"&&r.key.endsWith(".receipt.json"));assert.equal(puts.length,1);
  const objectKey=[...objects.get(c.storage.bucket)!.keys()].find(k=>k.endsWith(".xab"))!;assert.ok(objectKey);
  await assert.rejects(()=>downloadVerified(c,objectKey),/REMOTE_RECEIPT_INVALID/);
  assert.equal((await runOnce(c,origin)).status,"already_attempted");
});
test("the dedicated bucket and key binding prevents adoption, and storage limits never delete existing copies",async()=>{
  const foreign=settings();objects.set(foreign.storage.bucket,new Map([["unrelated-private-object",{body:Buffer.from("KEEP")}]]));
  await assert.rejects(()=>runOnce(foreign,origin),/REMOTE_BUCKET_NOT_EMPTY/);
  assert.equal(objects.get(foreign.storage.bucket)!.size,1);
  const c=settings(),saved=await runOnce(c,origin);assert.equal(saved.status,"stored_verified");
  await assert.rejects(()=>runOnce({...c,key:randomBytes(32)},new Date("2026-12-11T18:01:00Z")),/REMOTE_RECEIPT_INVALID/);
  const bucket=objects.get(c.storage.bucket)!;
  bucket.set("unrelated-capacity",{body:Buffer.alloc(0),size:LIMITS.remoteBytes});
  const old=[...bucket].map(([k,v])=>[k,sha256(v.body)]),start=requests.length;
  await assert.rejects(()=>runOnce(c,new Date("2026-12-11T18:01:00Z")),/REMOTE_STORAGE_LIMIT/);
  assert.deepEqual([...bucket].map(([k,v])=>[k,sha256(v.body)]),old);
  assert.equal(requests.slice(start).filter(r=>r.method==="DELETE").length,0);
});
test("portable receipts reject metadata tampering and other installations without writing a recovery database",async()=>{
  const c=settings(),saved=await runOnce(c,origin);if(saved.status!=="stored_verified")throw Error("Expected fixture backup");
  const receipt=objects.get(c.storage.bucket)!.get(saved.objectKey+".receipt.json")!,old=receipt.body;
  const parsed=JSON.parse(old.toString());parsed.data.bytes++;receipt.body=Buffer.from(JSON.stringify(parsed));
  try{await assert.rejects(()=>downloadVerified(c,saved.objectKey),/REMOTE_RECEIPT_INVALID/);}finally{receipt.body=old;}
  await assert.rejects(()=>downloadVerified({...c,id:{...identity,installation:"different-fixture"}},saved.objectKey),/REMOTE_KEY_INVALID/);
});
test("a live revision mismatch stops before upload, including a change after the snapshot was captured",async()=>{
  const c=settings(),start=requests.length;healthVersion="b".repeat(40);
  try{await assert.rejects(()=>runOnce(c,origin),/ASSISTANT_HEALTH_MISMATCH/);}finally{healthVersion=revision;}
  assert.equal(requests.length,start);
  failHealthAt=healthCalls+2;
  try{await assert.rejects(()=>runOnce(c,origin),/ASSISTANT_HEALTH_MISMATCH/);}finally{failHealthAt=0;}
  assert.equal([...objects.get(c.storage.bucket)!.keys()].filter(k=>k.endsWith(".xab")).length,0);
  assert.equal((await runOnce(c,origin)).status,"already_attempted");
});
test("partial tools, oversized output and deadlines fail closed and redact stdout/stderr",async()=>{
  const bin=join(fixture.base,"fake-tools");await mkdir(bin);
  await writeFile(join(bin,"pg_dump"),'#!/bin/sh\nif [ "$1" = "--version" ]; then printf "pg_dump (PostgreSQL) 18.7\\n"; exit 0; fi\nprintf "SYNTHETIC_PRIVATE_DUMP"\nprintf "SYNTHETIC_PRIVATE_PASSWORD" >&2\nexit 7\n',{mode:0o700});
  await assert.rejects(()=>capture({databaseUrl:sourceUrl,identity,key,pgBin:bin}),/POSTGRES_OPERATION_FAILED/);
  const env={PATH:process.env.PATH,LD_LIBRARY_PATH:process.env.LD_LIBRARY_PATH,SUPPORT_INSTALLATION_ID:identity.installation,
    SUPPORT_APP_VERSION:revision,XENIA_ASSISTANT_BACKUP_IDENTITY_MODE:"fixture",XENIA_ASSISTANT_BACKUP_FILES_MODE:"database-only-v1",
    XENIA_ASSISTANT_BACKUP_ENCRYPTION_KEY:key.toString("base64"),XENIA_ASSISTANT_BACKUP_ENABLED:"true",
    ASSISTANT_DATABASE_URL:sourceUrl,XENIA_ASSISTANT_BACKUP_PG_BIN:bin};
  let output="";try{await exec(process.execPath,[fileURLToPath(new URL("./dist/backup.mjs",import.meta.url)),"backup",join(fixture.base,"must-not-exist.xab")],{env});assert.fail("Must fail");}
  catch(error:any){output=String(error.stdout)+String(error.stderr);assert.equal(error.code,1);}
  assert.match(output,/POSTGRES_OPERATION_FAILED/);assert.ok(!output.includes("SYNTHETIC_PRIVATE"));assert.ok(!output.includes(key.toString("base64")));
  await assert.rejects(()=>stat(join(fixture.base,"must-not-exist.xab")));
  await writeFile(join(bin,"pg_dump"),'#!/bin/sh\nexec head -c 16777217 /dev/zero\n',{mode:0o700});
  await assert.rejects(()=>tool("pg_dump",[],{bin,maxBytes:LIMITS.dumpBytes,timeoutMs:5000}),/POSTGRES_OUTPUT_LIMIT/);
  await writeFile(join(bin,"pg_dump"),'#!/bin/sh\nexec sleep 5\n',{mode:0o700});
  await assert.rejects(()=>tool("pg_dump",[],{bin,maxBytes:100,timeoutMs:50}),/POSTGRES_TIMEOUT/);
});
test("an authenticated but malformed dump is rejected before the review marker or any imported data",async()=>{
  const dump=Buffer.from("PGDMPnot-a-complete-custom-dump"),bad=seal({...manifest,dumpBytes:dump.length,dumpSha256:sha256(dump)},dump,key);
  const targetUrl=await fixture.database(),target=pool(targetUrl);
  await assert.rejects(()=>restoreReview({encrypted:bad,key,identity,targetUrl,confirmation:"ISOLATED_REVIEW_ONLY",pgBin:fixture.bin}));
  assert.equal((await target.query("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname='public'")).rows[0].n,0);
});
test("a restore tool failure leaves the destination held and cannot turn it into a new backup source",async()=>{
  const bin=join(fixture.base,"failed-restore");await mkdir(bin);
  const real=join(fixture.bin,"pg_restore").replace(/'/g,"'\\''");
  await writeFile(join(bin,"pg_restore"),`#!/bin/sh\nif [ "$1" = "--version" ]; then printf "pg_restore (PostgreSQL) 18.7\\n"; exit 0; fi\nif [ "$1" = "--list" ]; then exec '${real}' "$@"; fi\nexit 7\n`,{mode:0o700});
  const targetUrl=await fixture.database(),target=pool(targetUrl);
  await assert.rejects(()=>restoreReview({encrypted,key,identity,targetUrl,confirmation:"ISOLATED_REVIEW_ONLY",pgBin:bin}),/POSTGRES_OPERATION_FAILED/);
  await assert.rejects(()=>assertAssistantRecoveryClear(target),/revisión aislada/);
  assert.equal((await target.query("SELECT count(*)::int AS n FROM support_recovery_hold")).rows[0].n,1);
  await assert.rejects(()=>capture({databaseUrl:targetUrl,identity,key,pgBin:fixture.bin}),/ASSISTANT_RECOVERY_HELD/);
});

test("known table names cannot hide a view or foreign-table replacement that a dump would not copy as table data",async()=>{
  const url=await fixture.database(),db=pool(url);
  await db.query(`CREATE TABLE support_cases(id uuid PRIMARY KEY,owner text NOT NULL,request_id uuid NOT NULL,data jsonb NOT NULL,UNIQUE(owner,request_id));
    CREATE TABLE support_runs(id uuid PRIMARY KEY,owner text NOT NULL,request_id uuid NOT NULL,case_id uuid REFERENCES support_cases(id),kind text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(owner,request_id));`);
  await new ChatStore(db,2,20,undefined,1000000).initialize();
  await new PersistentAgentBudget(db,identity.installation,"fixture").initialize();
  await db.query("CREATE VIEW official_agent_sessions AS SELECT 'fixture-assistant'::text AS installation");
  await assert.rejects(()=>capture({databaseUrl:url,identity,key,pgBin:fixture.bin}),/ASSISTANT_SCHEMA_MISMATCH/);
});

test("manual snapshots use the real date, authenticate on download and deduplicate the explicit request",async()=>{
  const c=settings(),requestId=randomUUID(),now=new Date('2026-12-12T15:47:11Z');
  const saved=await runOnce(c,now,requestId);assert.equal(saved.status,'stored_verified');
  if(saved.status!=='stored_verified')throw Error('Expected manual archive');
  assert.ok(saved.objectKey.includes('2026-12-12Tmanual-'+requestId));
  const decoded=unseal(await downloadVerified(c,saved.objectKey),key,identity);assert.equal(decoded.manifest.identity.installation,identity.installation);
  assert.equal((await runOnce(c,now,requestId)).status,'already_attempted');
  await assert.rejects(()=>runOnce(c,now,'not-a-request'),/BACKUP_COMMAND_INVALID/);
});
