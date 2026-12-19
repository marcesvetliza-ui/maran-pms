import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { randomUUID, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import { BACKUP_LIMITS, regularRead, sha } from "./io";
import { journalTable, type BackupSchema } from "./journal";
import { readControlConfig, type ControlConfig } from "../xenia-control/config";
import { readXeniaPmsConfig, type XeniaPmsConfig } from "../xenia-pms/config";
import { requireReadyCentral } from "../xenia-control/recovery-state";
import { requireReadyInstance } from "../xenia-pms/recovery-state";
import { assertXeniaPmsBinding } from "../xenia-pms/binding";
import { backupCentral, readCentralArchive } from "../xenia-control/recovery";
import { twoFactorKeyId } from "../xenia-control/two-factor-crypto";
import { backupOnline, readRecoveryArchive } from "../xenia-pms/recovery";

export type BackupProfile =
  | { kind: "control"; config: ControlConfig }
  | { kind: "pms"; config: XeniaPmsConfig };
export type OffsiteConfig = {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  prefix: string;
  retentionDays: number;
  maxRemoteBytes: number;
};
const MARKER = "xenia-backup-owner.v1.json",
  JOB_LOCK = 87934258,
  MAX_ATTEMPTS = 3;
const receiptSchema = z
  .object({
    format: z.literal(1),
    profile: z.enum(["control", "pms"]),
    installationId: z.string().uuid(),
    runtimeId: z.string().uuid(),
    pointId: z.string().uuid(),
    objectKey: z.string().max(512),
    archiveDigest: z.string().regex(/^[a-f0-9]{64}$/),
    archiveBytes: z.number().int().min(1).max(BACKUP_LIMITS.archive),
    keyId: z.string().regex(/^[a-f0-9]{64}$/),
    createdAt: z.string().datetime(),
  })
  .strict();
type Receipt = z.infer<typeof receiptSchema>;
const signReceipt = (value: Receipt, key: Buffer) =>
  createHmac(
    "sha256",
    createHmac("sha256", key).update("xenia-offsite-receipt-key-v1").digest(),
  )
    .update(JSON.stringify(receiptSchema.parse(value)))
    .digest("hex");
export class OffsiteError extends Error {
  constructor(readonly code: string) {
    super("El respaldo externo no pudo verificarse (" + code + ").");
  }
}
export function readOffsiteConfig(
  env: NodeJS.ProcessEnv = process.env,
): OffsiteConfig | undefined {
  if (
    env.XENIA_BACKUP_ENABLED === undefined ||
    env.XENIA_BACKUP_ENABLED === "false"
  )
    return;
  if (env.XENIA_BACKUP_ENABLED !== "true")
    throw Error("XENIA_BACKUP_ENABLED requiere true o false.");
  let endpoint: URL;
  try {
    endpoint = new URL(env.XENIA_BACKUP_ENDPOINT || "");
  } catch {
    throw Error("Falta un endpoint S3 compatible válido.");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);
  if (
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash ||
    endpoint.pathname !== "/" ||
    (endpoint.protocol !== "https:" &&
      !(env.NODE_ENV === "test" && local && endpoint.protocol === "http:"))
  )
    throw Error(
      "El endpoint de respaldos debe ser HTTPS y no incluir rutas ni credenciales.",
    );
  const bucket = env.XENIA_BACKUP_BUCKET || "",
    accessKeyId = env.XENIA_BACKUP_ACCESS_KEY_ID || "",
    secretAccessKey = env.XENIA_BACKUP_SECRET_ACCESS_KEY || "",
    region = env.XENIA_BACKUP_REGION || "auto",
    prefix = env.XENIA_BACKUP_PREFIX || "xenia-backups";
  if (
    !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) ||
    !accessKeyId ||
    !secretAccessKey ||
    /[\r\n]/.test(accessKeyId + secretAccessKey) ||
    !/^[-a-z0-9]{1,40}$/.test(region) ||
    !/^[-a-zA-Z0-9_]{1,60}$/.test(prefix)
  )
    throw Error(
      "Revisá el bucket, sus claves privadas, región y prefijo de respaldos.",
    );
  const retentionDays = Number(env.XENIA_BACKUP_RETENTION_DAYS || 7),
    maxRemoteBytes = Number(env.XENIA_BACKUP_MAX_REMOTE_BYTES || 1073741824);
  if (
    !Number.isInteger(retentionDays) ||
    retentionDays < 1 ||
    retentionDays > 365 ||
    !Number.isSafeInteger(maxRemoteBytes) ||
    maxRemoteBytes < 16 * 1024 * 1024 ||
    maxRemoteBytes > 100 * 1024 ** 3
  )
    throw Error(
      "Revisá la retención (1–365 días) y el límite de almacenamiento (16 MiB–100 GiB).",
    );
  return {
    endpoint: endpoint.origin,
    bucket,
    accessKeyId,
    secretAccessKey,
    sessionToken: env.XENIA_BACKUP_SESSION_TOKEN,
    region,
    prefix,
    retentionDays,
    maxRemoteBytes,
  };
}
export function readBackupProfile(
  env: NodeJS.ProcessEnv = process.env,
): BackupProfile {
  if (env.XENIA_BACKUP_PROFILE === "control")
    return { kind: "control", config: readControlConfig(env) };
  if (env.XENIA_BACKUP_PROFILE === "pms") {
    const config = readXeniaPmsConfig(env);
    if (!config || config.template !== "custom")
      throw Error(
        "El respaldo de hotel requiere la ficha custom de su instalación.",
      );
    return { kind: "pms", config };
  }
  throw Error("XENIA_BACKUP_PROFILE requiere control o pms.");
}
function clientFor(c: OffsiteConfig) {
  return new S3Client({
    endpoint: c.endpoint,
    region: c.region,
    forcePathStyle: true,
    credentials: {
      accessKeyId: c.accessKeyId,
      secretAccessKey: c.secretAccessKey,
      ...(c.sessionToken ? { sessionToken: c.sessionToken } : {}),
    },
    maxAttempts: 2,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
}
async function getObject(
  client: S3Client,
  c: OffsiteConfig,
  key: string,
  limit = BACKUP_LIMITS.archive,
) {
  const result = await client.send(
    new GetObjectCommand({ Bucket: c.bucket, Key: key }),
    { abortSignal: AbortSignal.timeout(60000) },
  );
  if (
    !result.Body ||
    !Number.isFinite(result.ContentLength) ||
    result.ContentLength! > limit
  ) {
    (result.Body as any)?.destroy?.();
    throw new OffsiteError("invalid_remote_size");
  }
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of result.Body as AsyncIterable<Uint8Array>) {
      const b = Buffer.from(chunk);
      size += b.length;
      if (size > limit) throw new OffsiteError("invalid_remote_size");
      chunks.push(b);
    }
  } finally {
    (result.Body as any).destroy?.();
  }
  if (size !== result.ContentLength)
    throw new OffsiteError("incomplete_remote_object");
  return Buffer.concat(chunks);
}
async function bindBucket(
  client: S3Client,
  c: OffsiteConfig,
  profile: "control" | "pms",
  installationId: string,
  create = true,
) {
  let bytes: Buffer | undefined;
  try {
    bytes = await getObject(client, c, MARKER, 4096);
  } catch (e) {
    if ((e as any).$metadata?.httpStatusCode !== 404) throw e;
  }
  if (!bytes) {
    if (!create) throw new OffsiteError("missing_bucket_identity");
    const marker = Buffer.from(
      JSON.stringify({ format: 1, profile, installationId }),
    );
    try {
      await client.send(
        new PutObjectCommand({
          Bucket: c.bucket,
          Key: MARKER,
          Body: marker,
          ContentType: "application/json",
          IfNoneMatch: "*",
        }),
        { abortSignal: AbortSignal.timeout(60000) },
      );
    } catch (e) {
      if (![409, 412].includes((e as any).$metadata?.httpStatusCode)) throw e;
    }
    bytes = await getObject(client, c, MARKER, 4096);
  }
  let parsed: any;
  try {
    parsed = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new OffsiteError("invalid_bucket_identity");
  }
  if (
    parsed.format !== 1 ||
    parsed.profile !== profile ||
    parsed.installationId !== installationId
  )
    throw new OffsiteError("bucket_belongs_to_another_installation");
}
async function listBucket(client: S3Client, c: OffsiteConfig) {
  const objects: Array<{ key: string; size: number; modified: Date }> = [];
  let token: string | undefined;
  for (let page = 0; page < 10; page++) {
    const result = await client.send(
      new ListObjectsV2Command({
        Bucket: c.bucket,
        ContinuationToken: token,
        MaxKeys: 1000,
      }),
      { abortSignal: AbortSignal.timeout(60000) },
    );
    for (const item of result.Contents || []) {
      if (
        !item.Key ||
        !Number.isSafeInteger(item.Size) ||
        item.Size! < 0 ||
        !item.LastModified
      )
        throw new OffsiteError("invalid_storage_listing");
      objects.push({
        key: item.Key,
        size: item.Size!,
        modified: item.LastModified,
      });
    }
    if (!result.IsTruncated) return objects;
    token = result.NextContinuationToken;
    if (!token) throw new OffsiteError("incomplete_storage_listing");
  }
  throw new OffsiteError("storage_listing_limit");
}
function errorCode(e: unknown) {
  return e instanceof OffsiteError
    ? e.code
    : [401, 403].includes((e as any)?.$metadata?.httpStatusCode)
      ? "storage_access_denied"
      : "backup_or_storage_failed";
}
async function validateArchive(
  profile: BackupProfile,
  options: {
    archive: string;
    key: Buffer;
    filesRoot: string;
    revision: string;
    pgBin?: string;
  },
  installationId: string,
) {
  if (profile.kind === "control") {
    const { bundle } = await readCentralArchive({
      ...options,
      config: profile.config,
    });
    if (bundle.centralId !== installationId)
      throw new OffsiteError("archive_identity_mismatch");
    return { pointId: bundle.backupId, runtimeId: bundle.sourceRuntimeId, securityKeyId: bundle.twoFactor?.keyId ?? null };
  } else {
    const { bundle } = await readRecoveryArchive({
      ...options,
      config: profile.config,
    });
    if (bundle.identity.propertyId !== installationId)
      throw new OffsiteError("archive_identity_mismatch");
    return { pointId: bundle.pointId, runtimeId: bundle.runtimeId, securityKeyId: null };
  }
}
async function getPortableObject(
  client: S3Client,
  storage: OffsiteConfig,
  profile: "control" | "pms",
  installationId: string,
  objectKey: string,
  key: Buffer,
  expectedDigest?: string,
) {
  let receipt: Receipt;
  try {
    const raw = JSON.parse(
      (
        await getObject(client, storage, objectKey + ".receipt.json", 16384)
      ).toString("utf8"),
    );
    const signed = z
      .object({
        receipt: receiptSchema,
        signature: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .strict()
      .parse(raw);
    receipt = signed.receipt;
    if (
      receipt.profile !== profile ||
      receipt.installationId !== installationId ||
      receipt.objectKey !== objectKey ||
      receipt.keyId !== sha(key) ||
      !timingSafeEqual(
        Buffer.from(signed.signature, "hex"),
        Buffer.from(signReceipt(receipt, key), "hex"),
      ) ||
      (expectedDigest && receipt.archiveDigest !== expectedDigest)
    )
      throw Error();
  } catch {
    throw new OffsiteError("invalid_backup_receipt");
  }
  const bytes = await getObject(client, storage, objectKey);
  if (
    bytes.length !== receipt.archiveBytes ||
    sha(bytes) !== receipt.archiveDigest
  )
    throw new OffsiteError("remote_verification_failed");
  return { bytes, receipt };
}
export function backupSlot(now: Date) {
  const interval = 12 * 60 * 60 * 1000;
  return new Date(
    Math.floor((now.getTime() - 6 * 60 * 60 * 1000) / interval) * interval +
      6 * 60 * 60 * 1000,
  ).toISOString();
}
async function verifyLiveSource(
  profile: BackupProfile,
  revision: string,
  installationId: string,
  runtimeId: string,
) {
  try {
    const response = await fetch(new URL("/healthz", profile.config.origin), {
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw Error();
    const body = await response.json();
    if (
      body.status !== "ok" ||
      body.revision !== revision ||
      body.runtimeId !== runtimeId ||
      (profile.kind === "control"
        ? body.controlId !== installationId
        : body.propertyId !== installationId ||
          body.clientId !== profile.config.clientId)
    )
      throw Error();
  } catch {
    throw new OffsiteError("source_not_verified");
  }
}
export async function runOffsiteBackup(input: {
  profile: BackupProfile;
  storage: OffsiteConfig;
  key: Buffer;
  filesRoot: string;
  revision: string;
  pgBin?: string;
  now?: Date;
}) {
  const { profile, storage, key } = input,
    now = input.now || new Date();
  if (key.length !== 32) throw new OffsiteError("invalid_private_key");
  const schema: BackupSchema =
      profile.kind === "control" ? "xenia_control" : "xenia_pms",
    url =
      profile.kind === "control"
        ? profile.config.controlUrl
        : profile.config.databaseUrl;
  const pool = new pg.Pool({
      connectionString: url,
      max: 2,
      connectionTimeoutMillis: 5000,
    }),
    c = await pool.connect(),
    client = clientFor(storage);
  let runId: string | undefined,
    scratch: string | undefined,
    locked = false,
    verified = false;
  try {
    locked = (
      await c.query("SELECT pg_try_advisory_lock($1) AS locked", [JOB_LOCK])
    ).rows[0].locked;
    if (!locked) return { status: "busy" };
    let installationId: string, runtimeId: string;
    if (profile.kind === "control") {
      const s = await requireReadyCentral(c);
      installationId = s.control_id;
      runtimeId = s.runtime_id;
    } else {
      await assertXeniaPmsBinding(c, profile.config);
      const s = await requireReadyInstance(c);
      installationId = profile.config.propertyId;
      runtimeId = s.runtime_id;
    }
    const table = journalTable(schema),
      destination = sha(
        JSON.stringify([
          storage.endpoint,
          storage.bucket,
          storage.region,
          storage.prefix,
        ]),
      ),
      slot = backupSlot(now),
      securityKeyId = profile.kind === "control" && profile.config.twoFactorKey ? twoFactorKeyId(profile.config.twoFactorKey) : null;
    const ownPrefix =
      storage.prefix + "/" + profile.kind + "/" + installationId + "/";
    const attempts = (
      await c.query(
        `SELECT * FROM ${table} WHERE slot=$1 AND destination_digest=$2 AND runtime_id=$3 ORDER BY started_at DESC`,
        [slot, destination, runtimeId],
      )
    ).rows;
    const good = attempts.find(
      (r) => r.status === "verified" && r.key_id === sha(key) && r.source_revision === input.revision && r.security_key_id === securityKeyId,
    );
    if (good) {
      try {
        await verifyLiveSource(
          profile,
          input.revision,
          installationId,
          runtimeId,
        );
        await bindBucket(client, storage, profile.kind, installationId);
        const existing = await getPortableObject(
          client,
          storage,
          profile.kind,
          installationId,
          good.object_key,
          key,
          good.archive_digest,
        );
        scratch = await mkdtemp(join(tmpdir(), "xenia-offsite-recheck-"));
        const rechecked = join(scratch, "existing.enc");
        await writeFile(rechecked, existing.bytes, { flag: "wx", mode: 0o600 });
        const identity = await validateArchive(profile, { archive: rechecked, key, revision: input.revision, filesRoot: input.filesRoot, pgBin: input.pgBin }, installationId);
        if (identity.securityKeyId !== securityKeyId) throw new OffsiteError("security_key_mismatch");
      } catch (e) {
        await c.query(
          `UPDATE ${table} SET status='failed',finished_at=$2,failure_code=$3 WHERE run_id=$1`,
          [good.run_id, now, errorCode(e)],
        );
        throw e;
      }
      return { status: "already_verified", verifiedAt: good.verified_at, securityKeyIncluded: !!securityKeyId };
    }
    if (attempts.length >= MAX_ATTEMPTS)
      throw new OffsiteError("attempt_limit");
    await c.query(
      `UPDATE ${table} SET status='failed',finished_at=$4,failure_code='interrupted' WHERE slot=$1 AND destination_digest=$2 AND runtime_id=$3 AND status='running'`,
      [slot, destination, runtimeId, now],
    );
    runId = randomUUID();
    const objectKey =
      ownPrefix + slot.replace(/[:.]/g, "-") + "/" + runId + ".enc";
    await c.query(
      `INSERT INTO ${table}(run_id,slot,destination_digest,runtime_id,key_id,status,object_key,started_at,source_revision,security_key_id)
     VALUES($1,$2,$3,$4,$5,'running',$6,$7,$8,$9)`,
      [runId, slot, destination, runtimeId, sha(key), objectKey, now, input.revision, securityKeyId],
    );
    await verifyLiveSource(profile, input.revision, installationId, runtimeId);
    // A fixed root marker makes the entire bucket exclusive to this identity,
    // even if an operator changes the configured prefix accidentally.
    await bindBucket(client, storage, profile.kind, installationId);
    scratch = await mkdtemp(join(tmpdir(), "xenia-offsite-"));
    const archive = join(scratch, "backup.enc"),
      opts = {
        archive,
        key,
        filesRoot: input.filesRoot,
        revision: input.revision,
        pgBin: input.pgBin,
      };
    if (profile.kind === "control")
      await backupCentral({ ...opts, config: profile.config });
    else await backupOnline({ ...opts, config: profile.config });
    await verifyLiveSource(profile, input.revision, installationId, runtimeId);
    const bytes = await regularRead(archive, BACKUP_LIMITS.archive),
      digest = sha(bytes),
      objects = await listBucket(client, storage),
      archiveIdentity = await validateArchive(profile, opts, installationId);
    if (archiveIdentity.securityKeyId !== securityKeyId) throw new OffsiteError("security_key_mismatch");
    const receipt: Receipt = {
      format: 1,
      profile: profile.kind,
      installationId,
      runtimeId,
      pointId: archiveIdentity.pointId,
      objectKey,
      archiveDigest: digest,
      archiveBytes: bytes.length,
      keyId: sha(key),
      createdAt: now.toISOString(),
    };
    const receiptBytes = Buffer.from(
      JSON.stringify({ receipt, signature: signReceipt(receipt, key) }),
    );
    if (
      objects.reduce((n, o) => n + o.size, 0) +
        bytes.length +
        receiptBytes.length >
      storage.maxRemoteBytes
    )
      throw new OffsiteError("storage_budget_exceeded");
    await c.query(
      `UPDATE ${table} SET archive_digest=$2,archive_bytes=$3 WHERE run_id=$1`,
      [runId, digest, bytes.length],
    );
    await client.send(
      new PutObjectCommand({
        Bucket: storage.bucket,
        Key: objectKey,
        Body: bytes,
        ContentType: "application/octet-stream",
        IfNoneMatch: "*",
        Metadata: {
          "xenia-sha256": digest,
          "xenia-key-id": sha(key),
          "xenia-installation": installationId,
        },
      }),
      { abortSignal: AbortSignal.timeout(60000) },
    );
    await client.send(
      new PutObjectCommand({
        Bucket: storage.bucket,
        Key: objectKey + ".receipt.json",
        Body: receiptBytes,
        ContentType: "application/json",
        IfNoneMatch: "*",
      }),
      { abortSignal: AbortSignal.timeout(60000) },
    );
    const { bytes: downloaded } = await getPortableObject(
      client,
      storage,
      profile.kind,
      installationId,
      objectKey,
      key,
      digest,
    );
    const checked = join(scratch, "verified.enc");
    await writeFile(checked, downloaded, { flag: "wx", mode: 0o600 });
    const downloadedIdentity = await validateArchive(
      profile,
      { ...opts, archive: checked },
      installationId,
    );
    if (downloadedIdentity.securityKeyId !== securityKeyId) throw new OffsiteError("security_key_mismatch");
    await c.query(
      `UPDATE ${table} SET status='verified',verified_at=$2,finished_at=$2 WHERE run_id=$1`,
      [runId, now],
    );
    verified = true;
    // Delete only old objects with an owned journal entry, only in this UUID's
    // prefix, and only after the new encrypted copy has been read and validated.
    const cutoff = new Date(now.getTime() - storage.retentionDays * 86400000),
      candidates = (
        await c.query(
          `SELECT run_id,object_key FROM ${table}
     WHERE destination_digest=$1 AND started_at<$2 AND status IN ('verified','failed') AND run_id<>$3`,
          [destination, cutoff, runId],
        )
      ).rows;
    let expired = 0;
    for (const old of candidates) {
      const object = objects.find((o) => o.key === old.object_key),
        receipt = objects.find(
          (o) => o.key === old.object_key + ".receipt.json",
        );
      if (
        !old.object_key.startsWith(ownPrefix) ||
        old.object_key.includes("..") ||
        !old.object_key.endsWith(".enc") ||
        (!object && !receipt) ||
        (object && object.modified >= cutoff) ||
        (receipt && receipt.modified >= cutoff)
      )
        continue;
      if (object)
        await client.send(
          new DeleteObjectCommand({ Bucket: storage.bucket, Key: object.key }),
          { abortSignal: AbortSignal.timeout(60000) },
        );
      if (receipt)
        await client.send(
          new DeleteObjectCommand({ Bucket: storage.bucket, Key: receipt.key }),
          { abortSignal: AbortSignal.timeout(60000) },
        );
      await c.query(`UPDATE ${table} SET status='expired' WHERE run_id=$1`, [
        old.run_id,
      ]);
      expired++;
    }
    return {
      status: "verified",
      archiveBytes: bytes.length,
      verifiedAt: now.toISOString(),
      expired,
      securityKeyIncluded: !!securityKeyId,
    };
  } catch (e) {
    const code = errorCode(e);
    if (runId)
      await c
        .query(
          `UPDATE ${journalTable(schema)} SET status=$4,finished_at=$2,failure_code=$3 WHERE run_id=$1`,
          [
            runId,
            now,
            verified ? "retention_failed" : code,
            verified ? "verified" : "failed",
          ],
        )
        .catch(() => {});
    if (verified) return { status: "verified", warning: "retention_failed" };
    throw new OffsiteError(code);
  } finally {
    if (locked)
      await c
        .query("SELECT pg_advisory_unlock($1)", [JOB_LOCK])
        .catch(() => {});
    c.release();
    await pool.end();
    client.destroy();
    if (scratch) await rm(scratch, { recursive: true, force: true });
  }
}
export async function downloadOffsiteArchive(input: {
  profile: BackupProfile;
  storage: OffsiteConfig;
  installationId: string;
  objectKey: string;
  expectedDigest?: string;
  output: string;
  key: Buffer;
  filesRoot: string;
  revision: string;
  pgBin?: string;
}) {
  if (
    !/^[a-f0-9-]{36}$/.test(input.installationId) ||
    (input.expectedDigest && !/^[a-f0-9]{64}$/.test(input.expectedDigest))
  )
    throw new OffsiteError("invalid_backup_reference");
  const prefix =
    input.storage.prefix +
    "/" +
    input.profile.kind +
    "/" +
    input.installationId +
    "/";
  if (
    !input.objectKey.startsWith(prefix) ||
    input.objectKey.includes("..") ||
    !input.objectKey.endsWith(".enc")
  )
    throw new OffsiteError("invalid_backup_reference");
  const client = clientFor(input.storage);
  let scratch: string | undefined;
  try {
    await bindBucket(
      client,
      input.storage,
      input.profile.kind,
      input.installationId,
      false,
    );
    const { bytes, receipt } = await getPortableObject(
      client,
      input.storage,
      input.profile.kind,
      input.installationId,
      input.objectKey,
      input.key,
      input.expectedDigest,
    );
    scratch = await mkdtemp(join(tmpdir(), "xenia-downloaded-"));
    const path = join(scratch, "checked.enc");
    await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
    const metadata = await validateArchive(
      input.profile,
      {
        archive: path,
        key: input.key,
        filesRoot: input.filesRoot,
        revision: input.revision,
        pgBin: input.pgBin,
      },
      input.installationId,
    );
    if (
      metadata.pointId !== receipt.pointId ||
      metadata.runtimeId !== receipt.runtimeId
    )
      throw new OffsiteError("archive_identity_mismatch");
    await writeFile(input.output, bytes, { flag: "wx", mode: 0o600 });
    return { status: "downloaded", archiveBytes: bytes.length };
  } catch (e) {
    throw new OffsiteError(errorCode(e));
  } finally {
    client.destroy();
    if (scratch) await rm(scratch, { recursive: true, force: true });
  }
}
