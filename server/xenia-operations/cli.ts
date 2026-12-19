import { S3Client } from "@aws-sdk/client-s3";
import { z } from "zod";
import { operationSource, type OperationSignal } from "../../shared/xeniaOperations";
import { assistantSupervisionSource } from "../xenia-pms/supervision-assistant";
import { assistantBackupStorageSource } from "../xenia-backup/assistant-evidence";
import { boundedJson, publishOperation } from "./publisher";
import { noticeConfig, notifyAssistantBackup, backupNeedsNotice, expectedAssistantSlot } from "./alerts";
// Reviewed read-only Maran monitor, copied without changes from main c46c5f6.
// @ts-expect-error JavaScript module retains the existing monitor implementation.
import { checkRemoteCopies } from "./maran/monitor.mjs";

const emptyBackup = () => ({state:"unknown" as const,method:null,lastVerifiedAt:null});
type Observation = Omit<OperationSignal,"centralRuntimeId"|"observedAt">;

async function run(env: NodeJS.ProcessEnv) {
  // Disabled is evaluated before reading credentials, starting clients or making requests.
  if (env.XENIA_OPERATIONS_ENABLED !== "true") return {status:"operations_disabled"};
  if (process.argv[2] !== "send-once") throw Error("explicit_command_required");
  const source = operationSource.parse(env.XENIA_OPERATIONS_SOURCE);
  const expected = source === "maran" ? ["538cff63-57db-4ec8-bee2-515a86bd9431","fda7f455-8e45-40ab-94d8-8b9a8104ce43"] :
    ["04d6392e-514a-4a35-963e-1322c0671eb7","4d702160-f43b-4fb4-b47d-d5531cfae523"];
  if (env.RAILWAY_PROJECT_ID !== expected[0] || env.RAILWAY_ENVIRONMENT_ID !== expected[1]) throw Error("source_environment");
  const alerts = source === "assistant" ? noticeConfig(env) : undefined;
  let client: S3Client | undefined;
  try {
    let read: (signal: AbortSignal, now: Date) => Promise<Observation>;
    if (source === "maran") {
      const origin = new URL(env.XENIA_OPERATIONS_SOURCE_ORIGIN ?? "");
      if (!/^http:\/\/maran-pms\.railway\.internal:8080\/$/.test(origin.href)) throw Error("source_origin");
      const monitorEnv = { MARAN_BACKUP_MONITOR_ENABLED:"true", MARAN_R2_ACCESS_KEY_ID:env.MARAN_R2_ACCESS_KEY_ID,
        MARAN_R2_SECRET_ACCESS_KEY:env.MARAN_R2_SECRET_ACCESS_KEY, MARAN_BACKUP_ENCRYPTION_KEY:env.MARAN_BACKUP_ENCRYPTION_KEY };
      read = async (signal, now) => {
        const healthPromise = fetch(new URL("/api/health",origin), { signal:AbortSignal.any([signal,AbortSignal.timeout(4000)]), redirect:"error" })
          .then(boundedJson).then(raw => z.object({status:z.literal("ok"),database:z.literal("ok"),revision:z.string().regex(/^[a-f0-9]{40}$/)}).parse(raw))
          .then(raw => ({status:"ready" as const,revision:raw.revision})).catch(() => ({status:"error" as const,revision:null}));
        const copy = await checkRemoteCopies(monitorEnv,{now,fetchImpl:(url: string, init: RequestInit) => fetch(url,{...init,signal:AbortSignal.any([signal,init.signal!])})});
        return {health:await healthPromise, usage:null, backup:{state:copy.healthy ? "current" : copy.reason === "BACKUP_STALE" || copy.reason === "SCHEDULE_MISSING" ? "stale" : "failed",
          method:copy.manifestAuthenticated ? "manifest_authenticated" : null,lastVerifiedAt:copy.manifestAuthenticated ? copy.consistentAt : null}};
      };
    } else {
      const installation = env.SUPPORT_INSTALLATION_ID ?? "", revision = env.SUPPORT_APP_VERSION ?? "";
      const assistant = assistantSupervisionSource({origin:env.XENIA_OPERATIONS_SOURCE_ORIGIN ?? "",installation,revision,token:env.SUPPORT_SHARED_SECRET ?? ""});
      const endpoint = env.XENIA_ASSISTANT_BACKUP_ENDPOINT ?? "", rawKey = env.XENIA_ASSISTANT_BACKUP_ENCRYPTION_KEY ?? "";
      const key = Buffer.from(rawKey,"base64");
      if (!/^https:\/\/[a-f0-9]{32}\.r2\.cloudflarestorage\.com\/?$/.test(endpoint) || key.length !== 32 || key.toString("base64") !== rawKey ||
          env.XENIA_ASSISTANT_BACKUP_BUCKET !== "xenia-assistant-demo-backups") throw Error("evidence_configuration");
      client = new S3Client({endpoint,region:"auto",forcePathStyle:true,maxAttempts:1,
        credentials:{accessKeyId:env.XENIA_ASSISTANT_BACKUP_ACCESS_KEY_ID ?? "",secretAccessKey:env.XENIA_ASSISTANT_BACKUP_SECRET_ACCESS_KEY ?? ""}});
      const evidence = assistantBackupStorageSource({client,bucket:env.XENIA_ASSISTANT_BACKUP_BUCKET,installation,revision,mode:"live",key});
      read = async (signal,now) => {
        const [status,copy] = await Promise.all([assistant.read(signal,now), evidence.read(signal,now).catch(() => null)]);
        return {health:{status:status.assistant?.state === "ready" ? "ready" : "error",revision:status.assistant?.revision ?? null},usage:status.usage,
          backup:!copy?.backup ? emptyBackup() : {state:({verified:"current",failed:"failed",running:"running",unverified:"unknown"} as const)[copy.backup.state],
            method:copy.backup.lastVerifiedAt ? "archive_readback_verified" : null,lastVerifiedAt:copy.backup.lastVerifiedAt}};
      };
    }
    let latest: Observation | undefined;
    try {
      const report = await publishOperation({source,origin:env.XENIA_OPERATIONS_CENTRAL_ORIGIN ?? "",secret:env.XENIA_OPERATIONS_SECRET ?? "",
        read: async (signal,now) => {
          latest = await read(signal,now);
          if (source === "assistant" && latest.backup.state === "current" && backupNeedsNotice(now,expectedAssistantSlot(now),latest))
            latest.backup.state="stale";
          return latest;
        }});
      const notice = await notifyAssistantBackup({config:alerts,observation:latest,now:new Date()});
      if (notice.status === "failed") process.exitCode=1;
      return {...report,alerts:notice.status};
    } catch {
      const notice = await notifyAssistantBackup({config:alerts,now:new Date()});
      console.log(JSON.stringify({status:"operations_monitor_unavailable",source,alerts:notice.status}));
      throw Error("operations_publish_failed");
    }
  } finally { client?.destroy(); }
}
run(process.env).then(result => console.log(JSON.stringify(result))).catch(() => {
  // Never print provider replies, URLs, headers, tokens or database errors.
  console.log(JSON.stringify({status:"operations_signal_failed"})); process.exitCode=1;
});
