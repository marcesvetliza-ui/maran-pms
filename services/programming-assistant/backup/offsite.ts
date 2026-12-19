import { S3Client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { createHmac, timingSafeEqual, randomUUID } from "node:crypto";
import { z } from "zod";
import type pg from "pg";
import { BackupError, LIMITS, requirePrivateDatabase, type readConfig } from "./config";
import { capture, sha256, sourceIdentity, unseal } from "./archive";
import { connection } from "./postgres";

export type Config = NonNullable<ReturnType<typeof readConfig>>;
const LOCK = 89421675, OWNER = "xenia-assistant-owner.v1.json";
const receiptSchema = z.object({ format: z.literal(1), profile: z.literal("xenia-assistant"), installation: z.string(),
  revision: z.string().regex(/^[a-f0-9]{40}$/), pointId: z.string().uuid(), slot: z.string().regex(/^\d{4}-\d{2}-\d{2}T(?:(?:06|18)|manual-[a-f0-9-]{36})$/),
  objectKey: z.string().max(256), digest: z.string().regex(/^[a-f0-9]{64}$/),
  bytes: z.number().int().positive().max(LIMITS.archiveBytes), createdAt: z.string().datetime() }).strict();
type Receipt = z.infer<typeof receiptSchema>;
function signature(data: unknown, key: Buffer) {
  return createHmac("sha256", createHmac("sha256", key).update("xenia-assistant-receipt-v1").digest())
    .update(JSON.stringify(data)).digest("hex");
}
function signed(data: unknown, key: Buffer) { return Buffer.from(JSON.stringify({ data, signature: signature(data, key) })); }
function authenticated(raw: Buffer, key: Buffer) {
  try {
    const value = JSON.parse(raw.toString());
    if (!value || Object.keys(value).sort().join(",") !== "data,signature" || !/^[a-f0-9]{64}$/.test(value.signature) ||
        !timingSafeEqual(Buffer.from(value.signature, "hex"), Buffer.from(signature(value.data, key), "hex"))) throw Error();
    return value.data;
  } catch { throw new BackupError("REMOTE_RECEIPT_INVALID"); }
}
export function slotAt(now: Date) {
  if (!Number.isFinite(now.getTime())) throw new BackupError("BACKUP_CLOCK_INVALID");
  return [6, 18].includes(now.getUTCHours()) ? now.toISOString().slice(0, 13) : undefined;
}
function client(c: Config) { return new S3Client({ endpoint: c.storage.endpoint, region: c.storage.region,
  forcePathStyle: true, maxAttempts: 1,
  credentials: { accessKeyId: c.storage.accessKeyId, secretAccessKey: c.storage.secretAccessKey } }); }
function requestSignal(signal: AbortSignal) { return AbortSignal.any([signal, AbortSignal.timeout(LIMITS.requestMs)]); }
async function body(raw: any, max: number) {
  if (!raw?.Body || raw.ContentLength !== undefined && (raw.ContentLength < 0 || raw.ContentLength > max))
    throw new BackupError("REMOTE_OBJECT_SIZE");
  let length = 0; const chunks: Buffer[] = [];
  for await (const chunk of raw.Body as AsyncIterable<Uint8Array>) {
    const data = Buffer.from(chunk); length += data.length;
    if (length > max) { raw.Body.destroy?.(); throw new BackupError("REMOTE_OBJECT_SIZE"); }
    chunks.push(data);
  }
  if (raw.ContentLength !== undefined && length !== raw.ContentLength) throw new BackupError("REMOTE_OBJECT_SIZE");
  return Buffer.concat(chunks);
}
async function get(s3: S3Client, c: Config, objectKey: string, max: number, signal: AbortSignal) {
  return body(await s3.send(new GetObjectCommand({ Bucket: c.storage.bucket, Key: objectKey }), { abortSignal: requestSignal(signal) }), max);
}
async function put(s3: S3Client, c: Config, objectKey: string, data: Buffer, signal: AbortSignal) {
  try {
    await s3.send(new PutObjectCommand({ Bucket: c.storage.bucket, Key: objectKey, Body: data,
      ContentLength: data.length, ContentType: "application/octet-stream", IfNoneMatch: "*" }), { abortSignal: requestSignal(signal) });
    return true;
  } catch (error: any) {
    if (error?.$metadata?.httpStatusCode === 412) return false;
    throw new BackupError("REMOTE_WRITE_FAILED");
  }
}
async function storageBytes(s3: S3Client, c: Config, signal: AbortSignal) {
  let total = 0, token: string | undefined;
  for (let page = 0; page < LIMITS.listPages; page++) {
    const listing = await s3.send(new ListObjectsV2Command({ Bucket: c.storage.bucket, MaxKeys: 1000,
      ContinuationToken: token }), { abortSignal: requestSignal(signal) });
    for (const item of listing.Contents || []) {
      if (!Number.isSafeInteger(item.Size) || item.Size! < 0) throw new BackupError("REMOTE_LIST_INVALID");
      total += item.Size!;
      if (!Number.isSafeInteger(total) || total > LIMITS.remoteBytes) throw new BackupError("REMOTE_STORAGE_LIMIT");
    }
    if (!listing.IsTruncated) return total;
    if (!listing.NextContinuationToken || listing.NextContinuationToken === token) throw new BackupError("REMOTE_LIST_INVALID");
    token = listing.NextContinuationToken;
  }
  throw new BackupError("REMOTE_LIST_LIMIT");
}
async function requireOwner(s3: S3Client, c: Config, signal: AbortSignal, create: boolean) {
  const expected = { format: 1, profile: "xenia-assistant", installation: c.id.installation,
    mode: c.id.mode, keyId: sha256(c.key), files: "database-only-v1" };
  if (create) {
    try {
      const current = authenticated(await get(s3, c, OWNER, 8192, signal), c.key);
      if (JSON.stringify(current) !== JSON.stringify(expected)) throw new BackupError("REMOTE_OWNER_MISMATCH");
      return;
    } catch (error: any) {
      if (error?.$metadata?.httpStatusCode !== 404) throw error;
      // An unbound bucket must be empty; never adopt another installation's objects.
      if (await storageBytes(s3, c, signal) !== 0) throw new BackupError("REMOTE_BUCKET_NOT_EMPTY");
      await put(s3, c, OWNER, signed(expected, c.key), signal);
    }
  }
  const current = authenticated(await get(s3, c, OWNER, 8192, signal), c.key);
  if (JSON.stringify(current) !== JSON.stringify(expected)) throw new BackupError("REMOTE_OWNER_MISMATCH");
}
async function requireHealth(c: Config, signal: AbortSignal) {
  const response = await fetch(c.healthUrl, { redirect: "error", signal: requestSignal(signal), headers: { "User-Agent": "Xenia-assistant-backup-review/1" } });
  if (!response.ok || Number(response.headers.get("content-length") || 0) > 16384 || !response.body) throw new BackupError("ASSISTANT_HEALTH_MISMATCH");
  let length = 0; const chunks: Buffer[] = [];
  for await (const chunk of response.body as any as AsyncIterable<Uint8Array>) {
    const data = Buffer.from(chunk); length += data.length;
    if (length > 16384) throw new BackupError("ASSISTANT_HEALTH_MISMATCH"); chunks.push(data);
  }
  let data: any; try { data = JSON.parse(Buffer.concat(chunks).toString()); } catch { throw new BackupError("ASSISTANT_HEALTH_MISMATCH"); }
  if (data.status !== "ok" || data.version !== c.id.revision || data.conversational !== true ||
      data.configured !== true || data.workflowSimulation !== false || data.engine !== "codex" || !data.chatRuntime?.id)
    throw new BackupError("ASSISTANT_HEALTH_MISMATCH");
}
/** One claim per 12-hour window, no SDK retries, no delete operations. */
export async function runOnce(c: Config, now = new Date(), manualRequest?:string) {
  if(manualRequest!==undefined&&!z.string().uuid().safeParse(manualRequest).success)throw new BackupError('BACKUP_COMMAND_INVALID');
  if(!Number.isFinite(now.getTime()))throw new BackupError('BACKUP_CLOCK_INVALID');
  const slot = manualRequest?now.toISOString().slice(0,10)+'Tmanual-'+manualRequest:slotAt(now); if (!slot) return { status: "outside_window" as const };
  if (!c.databaseUrl) throw new BackupError("BACKUP_DATABASE_CONFIGURATION");
  requirePrivateDatabase(c.databaseUrl, c.testMode);
  const signal = AbortSignal.timeout(LIMITS.jobMs), pool = connection(c.databaseUrl, true).pool(), s3 = client(c);
  let lock: pg.PoolClient | undefined;
  try {
    lock = await pool.connect();
    if (!(await lock.query("SELECT pg_try_advisory_lock($1) AS locked", [LOCK])).rows[0]?.locked)
      return { status: "busy" as const };
    await requireHealth(c, signal);
    await sourceIdentity(pool, c.id);
    await requireOwner(s3, c, signal, true);
    const prefix = "assistant/" + c.id.installation,
      objectKey = `${prefix}/archives/${slot}-${randomUUID()}.xab`, claim = `${prefix}/attempts/${slot}.json`;
    const claimData = signed({ format: 1, slot, objectKey, startedAt: now.toISOString() }, c.key);
    if (await storageBytes(s3, c, signal) + claimData.length > LIMITS.remoteBytes) throw new BackupError("REMOTE_STORAGE_LIMIT");
    if (!await put(s3, c, claim, claimData, signal))
      return { status: "already_attempted" as const };
    const snapshot = await capture({ databaseUrl: c.databaseUrl, identity: c.id, key: c.key, pgBin: c.pgBin, now });
    await requireHealth(c, signal);
    const receipt: Receipt = { format: 1, profile: "xenia-assistant", installation: c.id.installation, revision: c.id.revision,
      pointId: snapshot.manifest.pointId, slot, objectKey, digest: snapshot.digest, bytes: snapshot.encrypted.length, createdAt: now.toISOString() };
    const receiptData = signed(receipt, c.key), current = await storageBytes(s3, c, signal);
    if (current + snapshot.encrypted.length + receiptData.length > LIMITS.remoteBytes) throw new BackupError("REMOTE_STORAGE_LIMIT");
    if (!await put(s3, c, objectKey, snapshot.encrypted, signal)) throw new BackupError("REMOTE_OBJECT_EXISTS");
    const downloaded = await get(s3, c, objectKey, LIMITS.archiveBytes, signal);
    if (downloaded.length !== snapshot.encrypted.length || sha256(downloaded) !== snapshot.digest) throw new BackupError("REMOTE_READBACK_MISMATCH");
    unseal(downloaded, c.key, c.id); await requireHealth(c, signal);
    if (!await put(s3, c, objectKey + ".receipt.json", receiptData, signal)) throw new BackupError("REMOTE_RECEIPT_EXISTS");
    const confirmed = authenticated(await get(s3, c, objectKey + ".receipt.json", 8192, signal), c.key);
    if (JSON.stringify(confirmed) !== JSON.stringify(receipt)) throw new BackupError("REMOTE_RECEIPT_INVALID");
    return { status: "stored_verified" as const, objectKey, dumpBytes: snapshot.manifest.dumpBytes,
      encryptedBytes: snapshot.encrypted.length, remoteBytes: current + snapshot.encrypted.length + receiptData.length };
  } finally {
    // Session-scoped advisory locks disappear when this physical connection closes.
    lock?.release(true); await pool.end(); s3.destroy();
  }
}
export async function downloadVerified(c: Config, objectKey: string) {
  const prefix = "assistant/" + c.id.installation + "/archives/";
  if (!objectKey.startsWith(prefix) || objectKey.length > 256 || objectKey.includes("..") || !objectKey.endsWith(".xab"))
    throw new BackupError("REMOTE_KEY_INVALID");
  const s3 = client(c), signal = AbortSignal.timeout(LIMITS.jobMs);
  try {
    await requireOwner(s3, c, signal, false);
    let receipt: Receipt;
    try { receipt = receiptSchema.parse(authenticated(await get(s3, c, objectKey + ".receipt.json", 8192, signal), c.key)); }
    catch { throw new BackupError("REMOTE_RECEIPT_INVALID"); }
    if (receipt.objectKey !== objectKey || receipt.installation !== c.id.installation || receipt.revision !== c.id.revision)
      throw new BackupError("REMOTE_RECEIPT_INVALID");
    const encrypted = await get(s3, c, objectKey, LIMITS.archiveBytes, signal);
    if (encrypted.length !== receipt.bytes || sha256(encrypted) !== receipt.digest) throw new BackupError("REMOTE_READBACK_MISMATCH");
    const { manifest } = unseal(encrypted, c.key, c.id);
    if (manifest.pointId !== receipt.pointId || manifest.createdAt !== receipt.createdAt) throw new BackupError("REMOTE_RECEIPT_INVALID");
    return encrypted;
  } finally { s3.destroy(); }
}
