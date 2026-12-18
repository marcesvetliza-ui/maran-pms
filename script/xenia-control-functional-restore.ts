import { fork, execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chmod } from "node:fs/promises";
import pg from "pg";
import { activateCentralRecovery, readCentralArchive } from "../server/xenia-control/recovery";
import { configuredRecoveryKey } from "../server/xenia-backup/io";
import { readOffsiteConfig } from "../server/xenia-backup/offsite";
import { runRestoreDrill, DrillError, type ApplicationReviewContext } from "./xenia-control-r2-restore-drill";
import type { WorkerInput } from "./xenia-control-functional-worker";
const revision = "04c58427d484a8d48de59148f49c1fe9e57dd6e1";
const execute = promisify(execFile);
function check(value: unknown, code: string): asserts value { if (!value) throw Error(code); }

/** A local fixture represents the retiring authority. It is not the live source
 * and provides no evidence of a production handoff or lost-source DR fence.
 */
export async function functionalReview(context: ApplicationReviewContext, worker: string) {
  const { bundle, archiveDigest } = await readCentralArchive(context.options);
  const source = new pg.Client({ connectionString: context.rawUrl }); source.on("error", () => {});
  const local = new URL(context.rawUrl); local.pathname = "/functional_property";
  const propertyKey = "recovery_" + randomBytes(8).toString("hex");
  try {
    await source.connect();
    await source.query("INSERT INTO xenia_control.recovery_state(singleton,control_id,runtime_id,state,point_id,archive_digest) VALUES(true,$1,$2,'frozen',$3,$4)", [bundle.centralId, bundle.sourceRuntimeId, bundle.backupId, archiveDigest]);
    await source.query("CREATE DATABASE functional_property");
    const activated = await activateCentralRecovery(context.options, context.rawUrl);
    check(activated.state === "ready" && activated.reviewRequired, "local_authority_activation_failed");
    const retired = (await source.query("SELECT state,retired_to FROM xenia_control.recovery_state WHERE singleton")).rows[0];
    check(retired.state === "retired" && retired.retired_to === context.runtimeId, "local_authority_not_retired");
  } finally { await source.end().catch(() => {}); }
  const childEnv: NodeJS.ProcessEnv = { PATH: process.env.PATH, LANG: "C.UTF-8", LC_ALL: "C.UTF-8", TZ: "UTC", ...(process.env.LD_LIBRARY_PATH ? { LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH } : {}), ...(process.env.XENIA_BROWSER_PATH ? { XENIA_BROWSER_PATH: process.env.XENIA_BROWSER_PATH } : {}), ...(process.env.PLAYWRIGHT_BROWSERS_PATH ? { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH } : {}) };
  await execute("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(context.root, "review.key"), "-out", join(context.root, "review.crt"), "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1", "-days", "1"], { env: childEnv, timeout: 15000, maxBuffer: 32768 });
  await chmod(join(context.root, "review.key"), 0o600);
  const input: WorkerInput = { config: context.options.config, root: context.root, socket: context.socket, runtimeId: context.runtimeId, owner: context.owner, propertyUrl: local.toString(), propertyKey };
  const proof = await new Promise<Record<string, unknown>>((resolve, reject) => {
    const child = fork(worker, ["--isolated-functional-worker"], { env: childEnv, execArgv: [], stdio: ["ignore", "pipe", "pipe", "ipc"] });
    let result: Record<string, unknown> | undefined, bytes = 0, failure = "isolated_worker_checks_failed";
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(Error("isolated_worker_timeout")); }, 180000);
    for (const output of [child.stdout, child.stderr]) output?.on("data", value => { bytes += value.length; if (bytes > 32768) child.kill("SIGKILL"); });
    child.on("message", (message: any) => { if (message?.ok === true && message?.proof?.applicationVerified === true) result = message.proof;
      else if (typeof message?.code === "string" && /^worker_[a-z_]{1,100}$/.test(message.code)) failure = message.code; });
    child.once("error", () => { clearTimeout(timer); reject(Error("isolated_worker_start_failed")); });
    child.once("exit", code => { clearTimeout(timer); if (code === 0 && result) resolve(result); else reject(new DrillError(failure)); });
    child.send(input);
  });
  return { ...proof, recoveryState: "ready", reviewRequired: false,
    activationAuthority: "simulated_local_archive_authority", productionHandoffVerified: false,
    realSourceFrozen: false, applicationWorkerReceivedStorageCredentials: false };
}

async function main() {
  process.umask(0o077);
  check(process.env.NODE_ENV === "production" && process.env.XENIA_R2_DRILL_CONFIRM === "ISOLATED_FUNCTIONAL_R2_REVIEW_ONLY", "functional_confirmation_required");
  check(process.env.RAILWAY_SERVICE_ID === process.env.XENIA_R2_DRILL_SERVICE_ID && process.env.RAILWAY_PROJECT_ID === "04d6392e-514a-4a35-963e-1322c0671eb7" && process.env.RAILWAY_ENVIRONMENT_ID === "4d702160-f43b-4fb4-b47d-d5531cfae523" && /^xenia-control-functional-recovery-\d{8}$/.test(process.env.RAILWAY_SERVICE_NAME || ""), "wrong_functional_service");
  for (const key of Object.keys(process.env)) check(!/^(?:DATABASE_URL$|XENIA_CONTROL_(?:DATABASE_URL|SESSION_SECRET)$|XENIA_PROPERTY_DATABASES$|XENIA_INITIAL_|RAILWAY_(?:API_)?TOKEN$|XENIA_OPERATIONS_ALERT_|SUPPORT_SHARED_SECRET$)/.test(key), "source_or_provider_credentials_supplied");
  const storage = readOffsiteConfig();
  check(storage && process.env.XENIA_BACKUP_PROFILE === "control" && storage.bucket === "xenia-control-backups" && /^[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/.test(new URL(storage.endpoint).hostname), "wrong_functional_storage");
  const key = await configuredRecoveryKey();
  for (const field of ["XENIA_BACKUP_ACCESS_KEY_ID", "XENIA_BACKUP_SECRET_ACCESS_KEY", "XENIA_BACKUP_ENCRYPTION_KEY"]) delete process.env[field];
  try {
    return await runRestoreDrill({ storage, key, pgBin: "/usr/lib/postgresql/18/bin", reference: { installationId: process.env.XENIA_R2_DRILL_CONTROL_ID || "", runtimeId: process.env.XENIA_R2_DRILL_SOURCE_RUNTIME || "", objectKey: process.env.XENIA_R2_DRILL_OBJECT_KEY || "", digest: process.env.XENIA_R2_DRILL_SHA256 || "", bytes: Number(process.env.XENIA_R2_DRILL_BYTES), revision, origin: "https://app.xeniapms.com" },
      progress: stage => console.log(JSON.stringify({ status: "central_functional_restore_progress", stage })),
      applicationReview: context => functionalReview(context, join(dirname(fileURLToPath(import.meta.url)), "xenia-functional-worker.mjs")) });
  } finally { key.fill(0); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(result => console.log(JSON.stringify(result))).catch(error => { console.error(JSON.stringify({ status: "central_functional_restore_failed", code: error instanceof DrillError ? error.code : "isolated_check_or_cleanup_failed", ...(error?.stage && /^[a-z_]{1,80}$/.test(error.stage) ? { stage: error.stage } : {}) })); process.exitCode = 1; });
}
