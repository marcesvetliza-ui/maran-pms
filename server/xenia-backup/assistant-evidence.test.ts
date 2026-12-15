import { before, after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { S3Client } from "@aws-sdk/client-s3";
import { assistantBackupStorageSource, createAssistantBackupEvidenceReader, AssistantEvidenceReadError } from "./assistant-evidence";

const bucket = "fixture-evidence-only", installation = "assistant-fixture-reader", revision = "a".repeat(40);
const key = randomBytes(32), clock = new Date("2026-12-13T18:05:00Z");
const OWNER = "xenia-assistant-owner.v1.json", prefix = `assistant/${installation}/attempts/`;
const objects = new Map<string, Buffer>();
const requests: { method: string; key: string; list: boolean }[] = [];
let server: Server, client: S3Client, endpoint: string;
let lists = 0, pages: string[][] | undefined, repeatedToken = false, endlessPages = false;
let failureKey: string | undefined, hangingOwner = false, chunkedOwner = false;
let hook: ((name: string, count: number) => void) | undefined;
const reads = new Map<string, number>();
const xml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function signed(data: unknown) {
  const signature = createHmac("sha256", createHmac("sha256", key).update("xenia-assistant-receipt-v1").digest())
    .update(JSON.stringify(data)).digest("hex");
  return Buffer.from(JSON.stringify({ data, signature }));
}
function owner(overrides = {}) {
  return signed({ format: 1, profile: "xenia-assistant", installation, mode: "fixture",
    keyId: createHash("sha256").update(key).digest("hex"), files: "database-only-v1", ...overrides });
}
function attempt(slot = "2026-12-13T18") {
  const objectKey = `assistant/${installation}/archives/${slot}-${randomUUID()}.xab`;
  const claim = { format: 1, slot, objectKey, startedAt: slot + ":00:00.000Z" };
  const receipt = { format: 1, profile: "xenia-assistant", installation, revision, pointId: randomUUID(), slot,
    objectKey, digest: "b".repeat(64), bytes: 2048, createdAt: claim.startedAt };
  const claimKey = prefix + slot + ".json", receiptKey = objectKey + ".receipt.json";
  objects.set(claimKey, signed(claim)); objects.set(receiptKey, signed(receipt));
  return { claim, receipt, claimKey, receiptKey };
}
const reader = (s3 = client) => createAssistantBackupEvidenceReader({
  client: s3, bucket, installation, revision, key, mode: "fixture", now: () => clock,
});
const source = () => assistantBackupStorageSource({ client, bucket, installation, revision, key, mode: "fixture", now: () => clock });
const signal = () => AbortSignal.timeout(2000);
before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url!, "http://fixture.invalid");
    const objectKey = decodeURIComponent(url.pathname.slice(("/" + bucket + "/").length));
    const list = url.searchParams.get("list-type") === "2";
    requests.push({ method: req.method!, key: objectKey, list });
    if (req.method !== "GET") { res.writeHead(405).end(); return; }
    res.setHeader("Content-Type", "application/xml");
    if (list) {
      lists++; hook?.("list", lists);
      if (url.searchParams.get("prefix") !== prefix) { res.writeHead(403).end(); return; }
      const page = Number(url.searchParams.get("continuation-token") ?? "0");
      const names = pages?.[page] ?? [...objects.keys()].filter(name => name.startsWith(prefix)).reverse();
      const truncated = endlessPages || repeatedToken || !!pages && page < pages.length - 1;
      const token = repeatedToken ? "1" : String(page + 1);
      res.end(`<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><IsTruncated>${truncated}</IsTruncated><KeyCount>${names.length}</KeyCount>` +
        (truncated ? `<NextContinuationToken>${token}</NextContinuationToken>` : "") +
        names.map(name => `<Contents><Key>${xml(name)}</Key><Size>${objects.get(name)?.length ?? 100}</Size><LastModified>2000-01-01T00:00:00.000Z</LastModified></Contents>`).join("") + "</ListBucketResult>");
      return;
    }
    const count = (reads.get(objectKey) ?? 0) + 1; reads.set(objectKey, count); hook?.(objectKey, count);
    if (objectKey === OWNER && hangingOwner) return;
    if (objectKey === failureKey) { res.writeHead(403).end("<Error><Code>AccessDenied</Code><Message>PRIVATE-PROVIDER-ERROR</Message></Error>"); return; }
    const body = objects.get(objectKey);
    if (!body) { res.writeHead(404).end("<Error><Code>NoSuchKey</Code></Error>"); return; }
    res.setHeader("Content-Type", "application/octet-stream");
    if (objectKey === OWNER && chunkedOwner) { res.write(body.subarray(0, 4000)); res.end(body.subarray(4000)); }
    else { res.setHeader("Content-Length", body.length); res.end(body); }
  });
  server.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  client = new S3Client({ endpoint, region: "auto", forcePathStyle: true, maxAttempts: 1,
    credentials: { accessKeyId: "FIXTURE-ONLY", secretAccessKey: "fixture-only-not-a-live-key" } });
});
beforeEach(() => {
  objects.clear(); objects.set(OWNER, owner()); requests.length = 0; reads.clear();
  lists = 0; pages = undefined; repeatedToken = endlessPages = hangingOwner = chunkedOwner = false;
  failureKey = undefined; hook = undefined;
});
after(async () => { client?.destroy(); server?.closeAllConnections(); if (server) await new Promise<void>(resolve => server.close(() => resolve())); key.fill(0); });

test("a stable latest receipt passes through the real S3 SDK and the shared evidence validator", async () => {
  const last = attempt();
  const result = await source().read(signal(), clock);
  assert.equal(result.backup?.state, "verified"); assert.equal(result.backup?.verificationId, last.receipt.pointId);
  assert.equal(result.backup?.archiveBytes, 2048); assert.equal(lists, 2);
  assert.ok(requests.every(request => request.method === "GET"));
  assert.equal(requests.filter(request => !request.list && request.key.endsWith(".xab")).length, 0);
  for (const hidden of ["objectKey", "signature", "keyId", "fixture-only-not-a-live-key", endpoint]) assert.equal(JSON.stringify(result).includes(hidden), false);
});
test("constructing the worker source neither reads storage nor exposes its key", () => {
  const value = source();
  assert.equal(requests.length, 0);
  assert.deepEqual(Object.keys(value).sort(), ["installation", "read", "revision"]);
  assert.equal(JSON.stringify(value).includes(key.toString("hex")), false);
});
test("a bound empty bucket reports unverified; an absent owner never adopts a bucket", async () => {
  assert.equal((await source().read(signal(), clock)).backup?.state, "unverified");
  objects.delete(OWNER); requests.length = 0; lists = 0;
  await assert.rejects(reader()(signal()), error => error instanceof AssistantEvidenceReadError && error.code === "unavailable");
  assert.equal(lists, 0);
});
test("foreign, rotated and unsigned owner records stop before the first list", async () => {
  for (const value of [owner({ installation: "someone-else" }), owner({ mode: "live" }), owner({ keyId: "c".repeat(64) }), Buffer.from('{"data":{}}')]) {
    objects.set(OWNER, value); lists = 0;
    await assert.rejects(reader()(signal()), error => error instanceof AssistantEvidenceReadError && error.code === "invalid_evidence");
    assert.equal(lists, 0);
  }
});
test("pagination selects the latest canonical slot without relying on storage timestamps or page order", async () => {
  const newest = attempt(), older = attempt("2026-12-13T06");
  pages = [[newest.claimKey], [older.claimKey]];
  assert.equal((await source().read(signal(), clock)).backup?.verificationId, newest.receipt.pointId);
  assert.equal(lists, 4);
  assert.equal(requests.some(request => request.key === older.receiptKey), false);
});
test("an interrupted latest attempt cannot be concealed by a previous verified copy", async () => {
  const old = attempt("2026-12-13T06"), latest = attempt(); objects.delete(latest.receiptKey);
  const result = await source().read(signal(), clock);
  assert.equal(result.backup?.state, "running"); assert.equal(result.backup?.lastVerifiedAt, null);
  assert.equal(requests.some(request => request.key === old.receiptKey), false);
});
test("a late attempt becomes failed and receipt access errors never masquerade as a missing receipt", async () => {
  const latest = attempt("2026-12-13T06"); objects.delete(latest.receiptKey);
  assert.equal((await source().read(signal(), clock)).backup?.state, "failed");
  failureKey = latest.receiptKey;
  await assert.rejects(reader()(signal()), error => error instanceof AssistantEvidenceReadError && error.code === "unavailable" && !error.message.includes("PRIVATE-PROVIDER-ERROR"));
});
test("a replaced receipt, claim-slot mismatch or archive outside this installation is rejected", async () => {
  const latest = attempt();
  const altered = JSON.parse(objects.get(latest.receiptKey)!.toString()); altered.data.bytes++;
  objects.set(latest.receiptKey, Buffer.from(JSON.stringify(altered)));
  await assert.rejects(reader()(signal()), /invalid_evidence/);
  objects.set(latest.claimKey, signed({ ...latest.claim, objectKey: `assistant/another/archives/${latest.claim.slot}-${randomUUID()}.xab` }));
  await assert.rejects(reader()(signal()), /invalid_evidence/);
  const old = attempt("2026-12-13T06"); objects.set(latest.claimKey, signed(old.claim));
  await assert.rejects(reader()(signal()), /invalid_evidence/);
  assert.equal(requests.some(request => request.key.startsWith("assistant/another/")), false);
});
test("a newly started backup during receipt reads invalidates the older result", async () => {
  attempt("2026-12-13T06");
  hook = (name, count) => { if (name === "list" && count === 2) { const next = attempt(); objects.delete(next.receiptKey); } };
  await assert.rejects(reader()(signal()), error => error instanceof AssistantEvidenceReadError && error.code === "evidence_changed");
});
test("owner and claim replacement during the read is detected before returning evidence", async () => {
  const latest = attempt();
  hook = (name, count) => { if (name === OWNER && count === 2) objects.set(OWNER, owner({ mode: "live" })); };
  await assert.rejects(reader()(signal()), /evidence_changed/);
  hook = undefined; objects.set(OWNER, owner()); reads.clear(); lists = 0;
  hook = (name, count) => { if (name === latest.claimKey && count === 2) objects.set(name, signed({ ...latest.claim, objectKey: latest.claim.objectKey.replace(/[^/]+$/, randomUUID() + ".xab") })); };
  await assert.rejects(reader()(signal()), /evidence_changed/);
});
test("noncanonical and future listing keys fail closed instead of falling back to older evidence", async () => {
  for (const name of [prefix + "2026-12-14T06.json", prefix + "2026-02-31T06.json", prefix + "../escape.json", "assistant/another/attempts/2026-12-13T18.json"]) {
    pages = [[name]];
    await assert.rejects(reader()(signal()), /invalid_evidence/);
  }
});
test("looping pagination and listings above ten pages have a fixed read budget", async () => {
  pages = [[], []]; repeatedToken = true;
  await assert.rejects(reader()(signal()), /read_limit/); assert.equal(lists, 2);
  repeatedToken = false; endlessPages = true; lists = 0;
  await assert.rejects(reader()(signal()), /read_limit/); assert.equal(lists, 10);
});
test("both declared and streamed metadata above 8 KiB are rejected without listing", async () => {
  objects.set(OWNER, Buffer.from("x".repeat(9000)));
  await assert.rejects(reader()(signal()), /read_limit/); assert.equal(lists, 0);
  chunkedOwner = true;
  await assert.rejects(reader()(signal()), /read_limit/); assert.equal(lists, 0);
});
test("cancellation stops a stalled request and a retrying client is rejected before network access", async () => {
  hangingOwner = true;
  await assert.rejects(reader()(AbortSignal.timeout(50)), /unavailable/);
  hangingOwner = false; requests.length = 0;
  const retrying = new S3Client({ endpoint, region: "auto", forcePathStyle: true, maxAttempts: 3,
    credentials: { accessKeyId: "FIXTURE-ONLY", secretAccessKey: "fixture-only-not-a-live-key" } });
  try { await assert.rejects(reader(retrying)(signal()), /invalid_configuration/); assert.equal(requests.length, 0); }
  finally { retrying.destroy(); }
});
