import { S3Client, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { BackupError, LIMITS } from "./config";
import { checkSecrets } from "./secret-check";

const PREFIX = "XENIA_ASSISTANT_BACKUP_";

function settings(env: NodeJS.ProcessEnv) {
  let endpoint: URL;
  try { endpoint = new URL(env[PREFIX + "ENDPOINT"] || ""); }
  catch { throw new BackupError("R2_ENDPOINT_CONFIGURATION"); }
  const local = env.NODE_ENV === "test" && ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);
  const r2 = /^[a-f0-9]{32}\.(?:(?:eu|us|fedramp)\.)?r2\.cloudflarestorage\.com$/i.test(endpoint.hostname);
  if ((!local && (!r2 || endpoint.protocol !== "https:" || endpoint.port)) ||
      (local && !["http:", "https:"].includes(endpoint.protocol)) ||
      endpoint.username || endpoint.password || endpoint.pathname !== "/" || endpoint.search || endpoint.hash)
    throw new BackupError("R2_ENDPOINT_CONFIGURATION");
  const bucket = env[PREFIX + "BUCKET"] || "", region = env[PREFIX + "REGION"] || "auto";
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) || /\s/.test(bucket))
    throw new BackupError("R2_BUCKET_CONFIGURATION");
  if (region !== "auto") throw new BackupError("R2_REGION_CONFIGURATION");
  return { endpoint: endpoint.origin, bucket, region };
}

function failure(error: unknown) {
  if (error instanceof BackupError) return error.code;
  const name = error instanceof Error ? error.name : "";
  if (["InvalidAccessKeyId", "SignatureDoesNotMatch", "ExpiredToken", "InvalidToken"].includes(name))
    return "R2_CREDENTIALS_REJECTED";
  if (name === "AccessDenied") return "R2_ACCESS_DENIED";
  if (name === "NoSuchBucket") return "R2_BUCKET_UNAVAILABLE";
  if (["AbortError", "TimeoutError"].includes(name)) return "R2_REQUEST_TIMED_OUT";
  return "R2_REQUEST_FAILED";
}

/** One signed listing request; never downloads, creates, replaces, or deletes an object. */
export async function checkStorage(env: NodeJS.ProcessEnv, options: { requestMs?: number } = {}) {
  const format = checkSecrets(env);
  if (format.status !== "secrets_format_valid") return format;
  const config = settings(env);
  const ms = Number.isSafeInteger(options.requestMs) && options.requestMs! > 0
    ? Math.min(options.requestMs!, LIMITS.requestMs) : LIMITS.requestMs;
  const s3 = new S3Client({ endpoint: config.endpoint, region: config.region, forcePathStyle: true,
    followRegionRedirects: false, maxAttempts: 1,
    credentials: { accessKeyId: env[PREFIX + "ACCESS_KEY_ID"]!, secretAccessKey: env[PREFIX + "SECRET_ACCESS_KEY"]! } });
  try {
    const result = await s3.send(new ListObjectsV2Command({ Bucket: config.bucket, MaxKeys: 1 }),
      { abortSignal: AbortSignal.timeout(ms) });
    if (result.$metadata.httpStatusCode !== 200 || result.Name !== config.bucket ||
        typeof result.IsTruncated !== "boolean" || (result.Contents?.length || 0) > 1)
      throw new BackupError("R2_RESPONSE_UNEXPECTED");
    return { status: "storage_read_access_verified", verification: "read_only", backupEnabled: false,
      writesPerformed: 0 } as const;
  } catch (error) {
    return { status: "storage_read_access_not_verified", verification: "read_only", code: failure(error),
      backupEnabled: false, writesPerformed: 0 } as const;
  } finally { s3.destroy(); }
}
