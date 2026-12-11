import { z } from "zod";

export const LIMITS = Object.freeze({
  dumpBytes: 16 * 1024 * 1024,
  manifestBytes: 64 * 1024,
  archiveBytes: 16 * 1024 * 1024 + 64 * 1024 + 128,
  remoteBytes: 1024 ** 3,
  listPages: 10,
  dumpMs: 60_000,
  restoreMs: 120_000,
  jobMs: 120_000,
  requestMs: 10_000,
});
export class BackupError extends Error {
  constructor(readonly code: string) { super(code); }
}
export const identitySchema = z.object({
  installation: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
  mode: z.enum(["live", "fixture"]),
  revision: z.string().regex(/^[a-f0-9]{40}$/),
}).strict();
export type Identity = z.infer<typeof identitySchema>;
export function identity(env: NodeJS.ProcessEnv): Identity {
  const parsed = identitySchema.safeParse({ installation: env.SUPPORT_INSTALLATION_ID,
    mode: env.XENIA_ASSISTANT_BACKUP_IDENTITY_MODE || "live", revision: env.SUPPORT_APP_VERSION });
  if (!parsed.success || env.XENIA_ASSISTANT_BACKUP_FILES_MODE !== "database-only-v1")
    throw new BackupError("BACKUP_IDENTITY_CONFIGURATION");
  return parsed.data;
}
export function encryptionKey(env: NodeJS.ProcessEnv) {
  const raw = env.XENIA_ASSISTANT_BACKUP_ENCRYPTION_KEY || "", key = Buffer.from(raw, "base64");
  if (key.length !== 32 || key.toString("base64") !== raw) throw new BackupError("BACKUP_KEY_CONFIGURATION");
  return key;
}
export type Storage = {
  endpoint: string; bucket: string; region: string; accessKeyId: string; secretAccessKey: string;
};
export function requirePrivateDatabase(url: string, testMode: boolean) {
  if (!url) return;
  let u: URL;
  try { u = new URL(url); } catch { throw new BackupError("BACKUP_DATABASE_CONFIGURATION"); }
  const host = u.searchParams.get("host") || u.hostname;
  const privateDns = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.railway\.internal$/i.test(host);
  const localTest = testMode && (host.startsWith("/") || ["localhost", "127.0.0.1", "[::1]"].includes(host));
  if (!privateDns && !localTest) throw new BackupError("BACKUP_PRIVATE_DATABASE_REQUIRED");
}
/** Disabled is evaluated before identity, keys, database or network setup. */
export function readConfig(env: NodeJS.ProcessEnv = process.env) {
  if (env.XENIA_ASSISTANT_BACKUP_ENABLED === undefined || env.XENIA_ASSISTANT_BACKUP_ENABLED === "false") return;
  if (env.XENIA_ASSISTANT_BACKUP_ENABLED !== "true") throw new BackupError("BACKUP_ENABLED_CONFIGURATION");
  const id = identity(env), key = encryptionKey(env);
  requirePrivateDatabase(env.ASSISTANT_DATABASE_URL || "", env.NODE_ENV === "test");
  let endpoint: URL;
  try { endpoint = new URL(env.XENIA_ASSISTANT_BACKUP_ENDPOINT || ""); }
  catch { throw new BackupError("BACKUP_STORAGE_CONFIGURATION"); }
  const localTest = env.NODE_ENV === "test" && ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);
  const bucket = env.XENIA_ASSISTANT_BACKUP_BUCKET || "",
    accessKeyId = env.XENIA_ASSISTANT_BACKUP_ACCESS_KEY_ID || "",
    secretAccessKey = env.XENIA_ASSISTANT_BACKUP_SECRET_ACCESS_KEY || "",
    region = env.XENIA_ASSISTANT_BACKUP_REGION || "auto";
  if ((endpoint.protocol !== "https:" && !(localTest && endpoint.protocol === "http:")) ||
      endpoint.username || endpoint.password || endpoint.search || endpoint.hash || endpoint.pathname !== "/" ||
      !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) || !accessKeyId || !secretAccessKey ||
      /[\r\n]/.test(accessKeyId + secretAccessKey) || !/^[a-z0-9-]{1,40}$/.test(region))
    throw new BackupError("BACKUP_STORAGE_CONFIGURATION");
  let health: URL;
  try { health = new URL(env.XENIA_ASSISTANT_BACKUP_HEALTH_URL || ""); }
  catch { throw new BackupError("BACKUP_HEALTH_CONFIGURATION"); }
  const privateHttp = health.protocol === "http:" && (health.hostname.endsWith(".railway.internal") ||
    env.NODE_ENV === "test" && ["localhost", "127.0.0.1", "[::1]"].includes(health.hostname));
  if ((health.protocol !== "https:" && !privateHttp) || health.username || health.password || health.search || health.hash || health.pathname !== "/health")
    throw new BackupError("BACKUP_HEALTH_CONFIGURATION");
  return { id, key, testMode: env.NODE_ENV === "test", databaseUrl: env.ASSISTANT_DATABASE_URL || "", healthUrl: health.href, pgBin: env.XENIA_ASSISTANT_BACKUP_PG_BIN,
    storage: { endpoint: endpoint.origin, bucket, region, accessKeyId, secretAccessKey } satisfies Storage };
}
