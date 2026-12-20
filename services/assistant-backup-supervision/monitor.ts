import { createHash } from "node:crypto";
import { GetObjectCommand, S3Client, type GetObjectCommandOutput } from "@aws-sdk/client-s3";
import { assistantBackupSupervisionSource, assistantReleaseBackupEvidence, type SignedAssistantEvidence } from "../../server/xenia-pms/supervision-evidence";
import { expectedAssistantSlot, noticeConfig, type NoticeConfig } from "../../server/xenia-operations/alerts";

export const SCOPE = Object.freeze({
  project: "04d6392e-514a-4a35-963e-1322c0671eb7",
  environment: "4d702160-f43b-4fb4-b47d-d5531cfae523",
  service: "xenia-ensayo-assistant-supervision",
  installation: "ensayo_d779ecbfb47045e3999f102b1e3d7c98",
  health: "http://xenia-ensayo-assistant.railway.internal:3000/health",
  endpoint: "https://t3.storageapi.dev",
  bucket: "xenia-ensayo-assistant-backups-apu4yj",
});
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const slotPattern = /^\d{4}-\d{2}-\d{2}T(?:06|18)$/;
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const graceMs = 30 * 60_000;
export type Config = {
  installation: string; revision: string; health: string; start: string; key: Buffer;
  storage: { endpoint: string; bucket: string; region: string; accessKeyId: string; secretAccessKey: string };
  notice?: NoticeConfig;
  release?: { previousRevision: string; slot: string; manualSlot: string; publishedAt: string };
};
export class ConfigurationError extends Error {
  constructor(readonly check: string) { super("ensayo_assistant_monitor_configuration"); }
}
export function readConfig(env: NodeJS.ProcessEnv): Config | undefined {
  if (env.XENIA_ENSAYO_MONITOR_ENABLED === undefined || env.XENIA_ENSAYO_MONITOR_ENABLED === "false") return;
  let check = "scope";
  try {
    if (env.XENIA_ENSAYO_MONITOR_ENABLED !== "true" || env.RAILWAY_PROJECT_ID !== SCOPE.project ||
        env.RAILWAY_ENVIRONMENT_ID !== SCOPE.environment || env.RAILWAY_SERVICE_NAME !== SCOPE.service ||
        !uuid.test(env.XENIA_ENSAYO_MONITOR_SERVICE_ID ?? "") || env.RAILWAY_SERVICE_ID !== env.XENIA_ENSAYO_MONITOR_SERVICE_ID) throw Error();
    // This service never needs a database, model key, customer password or platform credentials.
    if (Object.entries(env).some(([name, value]) => value &&
      (/^(OWNER_|XENIA_INITIAL_ADMIN_|OPENAI_|RESEND_API_KEY$|SUPPORT_SHARED_SECRET$|RAILWAY_TOKEN$|PGPASSWORD$|POSTGRES_PASSWORD$)/.test(name) || /(^|_)DATABASE_URL$/.test(name)))) throw Error();
    check = "identity";
    const installation = env.SUPPORT_INSTALLATION_ID ?? "", revision = env.SUPPORT_APP_VERSION ?? "";
    if (installation !== SCOPE.installation || !/^[a-f0-9]{40}$/.test(revision) ||
        env.XENIA_ASSISTANT_BACKUP_HEALTH_URL !== SCOPE.health) throw Error();
    check = "schedule";
    const start = env.XENIA_ENSAYO_MONITOR_START ?? "";
    if (!slotPattern.test(start) || new Date(start + ":00:00Z").toISOString().slice(0, 13) !== start) throw Error();
    check = "storage";
    const endpoint = env.XENIA_ASSISTANT_BACKUP_ENDPOINT ?? "", bucket = env.XENIA_ASSISTANT_BACKUP_BUCKET ?? "";
    const region = env.XENIA_ASSISTANT_BACKUP_REGION ?? "", accessKeyId = env.XENIA_ASSISTANT_BACKUP_ACCESS_KEY_ID ?? "";
    const secretAccessKey = env.XENIA_ASSISTANT_BACKUP_SECRET_ACCESS_KEY ?? "";
    if (endpoint.replace(/\/$/, "") !== SCOPE.endpoint || bucket !== SCOPE.bucket ||
        !/^[a-z0-9-]{1,40}$/.test(region) || !accessKeyId || !secretAccessKey || /[\r\n]/.test(accessKeyId + secretAccessKey)) throw Error();
    check = "key";
    const raw = env.XENIA_ASSISTANT_BACKUP_ENCRYPTION_KEY ?? "", key = Buffer.from(raw, "base64");
    if (key.length !== 32 || key.toString("base64") !== raw) throw Error();
    check = "notification";
    const notice = noticeConfig({ ...env, XENIA_OPERATIONS_ALERTS_START: start });
    if (notice) {
      check = "recipient";
      const hashes = (env.XENIA_ENSAYO_MONITOR_RECIPIENT_HASHES ?? "").split(",");
      if (hashes.some(h => !/^[a-f0-9]{64}$/.test(h)) || !hashes.includes(sha(notice.to.toLowerCase()))) throw Error();
    }
    check = "release_window";
    const previousRevision = env.XENIA_ENSAYO_RELEASE_PREVIOUS_REVISION ?? '', slot = env.XENIA_ENSAYO_RELEASE_SLOT ?? '',
      manualSlot = env.XENIA_ENSAYO_RELEASE_MANUAL_SLOT ?? '', publishedAt = env.XENIA_ENSAYO_RELEASE_PUBLISHED_AT ?? '';
    const hasRelease = [previousRevision, slot, manualSlot, publishedAt].some(Boolean);
    if (hasRelease && (!/^[a-f0-9]{40}$/.test(previousRevision) || previousRevision === revision ||
        !slotPattern.test(slot) || !/^\d{4}-\d{2}-\d{2}Tmanual-[a-f0-9-]{36}$/.test(manualSlot) ||
        !uuid.test(manualSlot.slice(18)) || !Number.isFinite(Date.parse(publishedAt)) ||
        !Number.isFinite(Date.parse(slot + ':00:00Z')) || new Date(slot + ':00:00Z').toISOString().slice(0,13) !== slot ||
        Date.parse(publishedAt) < Date.parse(slot + ':00:00Z') || Date.parse(publishedAt) >= Date.parse(slot + ':00:00Z') + 12 * 3600_000)) throw Error();
    return { installation, revision, health: SCOPE.health, start, key,
      storage: { endpoint: SCOPE.endpoint, bucket, region, accessKeyId, secretAccessKey }, notice,
      ...(hasRelease ? { release: { previousRevision, slot, manualSlot, publishedAt } } : {}) };
  } catch { throw new ConfigurationError(check); }
}
export type Evidence = Awaited<ReturnType<ReturnType<typeof assistantBackupSupervisionSource>["read"]>>;
type StorageRead = { send(command: GetObjectCommand, options: { abortSignal: AbortSignal }): Promise<GetObjectCommandOutput> };
async function body(response: GetObjectCommandOutput, signal: AbortSignal) {
  const stream = response.Body as (AsyncIterable<Uint8Array> & { destroy?: () => void }) | undefined;
  if (!stream || !(Symbol.asyncIterator in stream)) throw Error("invalid_evidence");
  try {
    if (response.ContentLength !== undefined && (!Number.isSafeInteger(response.ContentLength) || response.ContentLength < 0 || response.ContentLength > 8192)) throw Error();
    const chunks: Buffer[] = []; let length = 0;
    const abort = () => stream.destroy?.();
    signal.addEventListener("abort", abort, { once: true });
    try {
      for await (const chunk of stream) {
        signal.throwIfAborted(); const bytes = Buffer.from(chunk); length += bytes.length;
        if (length > 8192) throw Error(); chunks.push(bytes);
      }
      signal.throwIfAborted();
      if (response.ContentLength !== undefined && response.ContentLength !== length) throw Error();
      return Buffer.concat(chunks);
    } finally { signal.removeEventListener("abort", abort); }
  } finally { stream.destroy?.(); }
}
/** Exact scheduled claim only. Manual copies cannot replace a missing scheduled copy.
 * Three authenticated metadata objects; no archive, list, PUT, DELETE or source database.
 */
export async function readScheduledEvidence(config: Config, slot: string, now: Date, signal: AbortSignal, client: StorageRead): Promise<Evidence> {
  if (!slotPattern.test(slot) || slot !== expectedAssistantSlot(now)) throw Error("invalid_slot");
  const get = async (key: string, absent = false) => {
    try { return await body(await client.send(new GetObjectCommand({ Bucket: config.storage.bucket, Key: key }), { abortSignal: signal }), signal); }
    catch (error: any) { if (absent && error?.$metadata?.httpStatusCode === 404) return null; throw error; }
  };
  const ownerKey = "xenia-assistant-owner.v1.json", claimKey = `assistant/${config.installation}/attempts/${slot}.json`;
  const owner = (await get(ownerKey))!;
  const validate = (raw: SignedAssistantEvidence) => assistantBackupSupervisionSource({
    installation: config.installation, revision: config.revision, mode: "live", key: config.key,
    readLatest: async () => raw,
  }).read(signal, now);
  await validate({ owner, attempt: null, receipt: null });
  const attempt = await get(claimKey, true);
  const raw: SignedAssistantEvidence = { owner, attempt, receipt: null };
  await validate(raw);
  if (attempt) {
    // Authentication and the exact installation/archive prefix were checked before this parse/GET.
    const claim = JSON.parse(attempt.toString()).data as { slot: string; objectKey: string };
    if (claim.slot !== slot) throw Error("invalid_evidence");
    raw.receipt = await get(claim.objectKey + ".receipt.json", true);
  }
  const result = await validate(raw);
  if (!(await get(ownerKey))!.equals(owner)) throw Error("evidence_changed");
  const repeated = await get(claimKey, true);
  if (attempt === null ? repeated !== null : repeated === null || !repeated.equals(attempt)) throw Error("evidence_changed");
  return result;
}
async function healthMatches(config: Config, signal: AbortSignal, fetchImpl: typeof fetch) {
  const response = await fetchImpl(config.health, { redirect: "error", cache: "no-store", signal });
  try {
    if (!response.ok || !response.body) return false;
    const declared = response.headers.get("content-length");
    if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > 8192)) return false;
    const chunks: Uint8Array[] = []; let size = 0;
    for await (const chunk of response.body as any as AsyncIterable<Uint8Array>) {
      signal.throwIfAborted(); size += chunk.length; if (size > 8192) return false; chunks.push(chunk);
    }
    const value = JSON.parse(Buffer.concat(chunks).toString());
    return value.status === "ok" && value.mode === "pilot" && value.version === config.revision && value.configured === true &&
      value.conversational === true && value.workflowSimulation === false && value.engine === "codex" &&
      typeof value.chatRuntime?.id === "string" && value.chatRuntime.id.length > 0;
  } finally { await response.body?.cancel().catch(() => {}); }
}
async function readReleasePoint(config: Config, now: Date, signal: AbortSignal, client: StorageRead) {
  const release = config.release!;
  const get = async (key: string) => body(await client.send(new GetObjectCommand({ Bucket: config.storage.bucket, Key: key }), { abortSignal: signal }), signal);
  const ownerKey = 'xenia-assistant-owner.v1.json', claimKey = `assistant/${config.installation}/attempts/${release.manualSlot}.json`;
  const owner = await get(ownerKey), attempt = await get(claimKey);
  const options = { installation: config.installation, revision: config.revision, key: config.key,
    manualSlot: release.manualSlot, notBefore: release.publishedAt,
    windowEnd: new Date(Date.parse(release.slot + ':00:00Z') + 12 * 3600_000).toISOString() };
  // Authenticate the claim and exact archive prefix before following its key.
  await assistantReleaseBackupEvidence(options, { owner, attempt, receipt: null }, signal, now);
  const objectKey = JSON.parse(attempt.toString()).data.objectKey as string;
  const receipt = await get(objectKey + '.receipt.json');
  const result = await assistantReleaseBackupEvidence(options, { owner, attempt, receipt }, signal, now);
  if (!(await get(ownerKey)).equals(owner) || !(await get(claimKey)).equals(attempt)) throw Error('evidence_changed');
  return result;
}
export function assess(config: Config, evidence: Evidence | undefined, sourceMatches: boolean, now: Date) {
  if (!Number.isFinite(now.getTime())) throw Error("invalid_clock");
  const slot = expectedAssistantSlot(now), at = Date.parse(slot + ":00:00Z");
  const backup = evidence?.backup;
  const lastVerifiedAt = backup?.lastVerifiedAt ?? null;
  const common = { slot, lastVerifiedAt, sourceMatches };
  if (slot < config.start) return { ...common, state: "awaiting_first_window" as const, needsNotice: false };
  if (now.getTime() - at < graceMs) return { ...common, state: "completion_grace" as const, needsNotice: false };
  if (!sourceMatches) return { ...common, state: "source_unavailable" as const, needsNotice: true };
  if (!evidence || !backup) return { ...common, state: "evidence_unavailable" as const, needsNotice: true };
  if (evidence.installation !== config.installation || evidence.revision !== config.revision ||
      evidence.observedAt !== now.toISOString() || lastVerifiedAt &&
      (!Number.isFinite(Date.parse(lastVerifiedAt)) || Date.parse(lastVerifiedAt) > now.getTime()))
    return { ...common, state: "invalid_evidence" as const, needsNotice: true };
  if (backup.state === "failed") return { ...common, state: "failed" as const, needsNotice: true };
  if (backup.state !== "verified" || !lastVerifiedAt || Date.parse(lastVerifiedAt) < at)
    return { ...common, state: "missing" as const, needsNotice: true };
  return { ...common, state: "current" as const, needsNotice: false };
}
export function noticeMessage(config: Config, slot: string, testId?: string) {
  if (!config.notice || !slotPattern.test(slot) || testId !== undefined && !uuid.test(testId)) throw Error("notice_configuration");
  const label = slot.slice(0, 10) + " " + (slot.endsWith("06") ? "03:00" : "15:00") + " (Argentina)";
  return {
    key: "xenia-ensayo-assistant-backup-" + (testId ? "test-" : "monitor-") + sha(config.installation + ":" + (testId ?? slot)),
    body: { from: config.notice.from, to: [config.notice.to],
      subject: testId ? "[Xenia ensayo] PRUEBA de aviso de respaldos — " + testId : "[Xenia ensayo] Revisar respaldo del asistente — " + label,
      text: testId ? "Este es un aviso de PRUEBA del monitor propio del asistente del ensayo. Simula la detección de una copia faltante para comprobar el canal. No informa una falla real, no modifica respaldos y no ejecuta una recuperación.\n\nReferencia: " + testId + ".\nLas copias se programan a las 03:00 y 15:00 de Argentina; el monitor revisa cada diez minutos, con treinta minutos de margen. No contiene conversaciones, datos de huéspedes ni claves."
        : "El monitor del asistente del ensayo no pudo confirmar una copia programada válida para la ventana " + label + ". Revisá xenia-ensayo-assistant-backup-job y xenia-ensayo-assistant-supervision en Railway antes de ejecutar otra copia.\n\nEste aviso comprueba metadatos autenticados; no es una nueva descarga ni acredita recuperación. Las copias existentes se conservan. No contiene conversaciones, datos de huéspedes ni claves." },
  };
}
export async function sendNotice(config: Config, slot: string, fetchImpl: typeof fetch, testId?: string) {
  if (!config.notice) return "disabled" as const;
  const message = noticeMessage(config, slot, testId);
  try {
    const response = await fetchImpl("https://api.resend.com/emails", { method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
      headers: { Authorization: "Bearer " + config.notice.key, "Content-Type": "application/json", "Idempotency-Key": message.key },
      body: JSON.stringify(message.body) });
    await response.body?.cancel();
    return response.ok ? "accepted" as const : "failed" as const;
  } catch { return "failed" as const; }
}
export async function check(config: Config, options: { now?: Date; fetchImpl?: typeof fetch; client?: StorageRead; notify?: boolean } = {}) {
  const now = options.now ?? new Date(), fetchImpl = options.fetchImpl ?? fetch, signal = AbortSignal.timeout(15_000);
  const owned = options.client ? undefined : new S3Client({ ...config.storage, region: config.storage.region, forcePathStyle: true, maxAttempts: 1,
    credentials: { accessKeyId: config.storage.accessKeyId, secretAccessKey: config.storage.secretAccessKey } });
  let evidence: Evidence | undefined, sourceMatches = false;
  const release = config.release?.slot === expectedAssistantSlot(now) ? config.release : undefined;
  const scheduledConfig = release ? { ...config, revision: release.previousRevision } : config;
  try {
    const results = await Promise.allSettled([
      readScheduledEvidence(scheduledConfig, expectedAssistantSlot(now), now, signal, options.client ?? owned!),
      healthMatches(config, signal, fetchImpl),
      ...(release ? [readReleasePoint(config, now, signal, options.client ?? owned!)] : []),
    ]);
    if (results[0].status === "fulfilled") evidence = results[0].value;
    if (results[1].status === "fulfilled") sourceMatches = results[1].value;
    let assessment: ReturnType<typeof assess> | { slot: string; lastVerifiedAt: string | null; sourceMatches: boolean; state: 'release_copy_unverified'; needsNotice: true } = assess(scheduledConfig, evidence, sourceMatches, now);
    const manual = results[2]?.status === 'fulfilled' ? results[2].value as Evidence : undefined;
    const releasePointVerified = !!release && manual?.backup?.state === 'verified' &&
      manual.installation === config.installation && manual.revision === config.revision && manual.observedAt === now.toISOString() &&
      manual.backup.verificationId !== evidence?.backup?.verificationId &&
      !!evidence?.backup?.lastVerifiedAt && Date.parse(evidence.backup.lastVerifiedAt) <= Date.parse(release.publishedAt);
    if (release && !releasePointVerified && assessment.state === 'current') assessment = { ...assessment, state: 'release_copy_unverified', needsNotice: true };
    const notice = assessment.needsNotice && options.notify !== false ? await sendNotice(config, assessment.slot, fetchImpl)
      : config.notice ? "not_needed" as const : "disabled" as const;
    return { status: "ensayo_assistant_backup_monitor_checked", ...assessment, notice,
      ...(release ? { releaseTransition: true, sourceRevision: config.revision, scheduledRevision: release.previousRevision,
        releasePointVerified, releasePointAt: manual?.backup?.lastVerifiedAt ?? null,
        releaseWindowEnds: new Date(Date.parse(release.slot + ':00:00Z') + 12 * 3600_000).toISOString() } : {}),
      readOnly: true, metadataOnly: true, storageWrites: 0, sourceDatabaseConnected: false, modelCalls: 0 };
  } finally { owned?.destroy(); }
}
export function completionExitCode(result: { needsNotice: boolean; notice: string }): 0 | 1 {
  return result.needsNotice && result.notice !== "accepted" ? 1 : 0;
}
export function testId(env: NodeJS.ProcessEnv, now = new Date()) {
  const id = env.XENIA_ENSAYO_MONITOR_TEST_ID ?? "", expiry = Date.parse(env.XENIA_ENSAYO_MONITOR_TEST_UNTIL ?? "");
  if (env.XENIA_ENSAYO_MONITOR_TEST_AUTHORIZATION !== "TEST_OWNED_ALERT_ROUTE_20261220" || !uuid.test(id) ||
      !Number.isFinite(expiry) || expiry <= now.getTime() || expiry - now.getTime() > 4 * 3600_000) throw Error("test_not_authorized");
  return id;
}
