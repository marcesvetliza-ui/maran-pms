import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { AssistantBackupObservation } from "./supervision";

const instant = z.string().datetime();
const slot = z.string().regex(/^\d{4}-\d{2}-\d{2}T(?:06|18)$/);
const receiptSchema = z.object({
  format: z.literal(1), profile: z.literal("xenia-assistant"), installation: z.string(),
  revision: z.string().regex(/^[a-f0-9]{40}$/), pointId: z.string().uuid(), slot,
  objectKey: z.string().max(256), digest: z.string().regex(/^[a-f0-9]{64}$/),
  bytes: z.number().int().positive().max(16 * 1024 * 1024 + 64 * 1024 + 128), createdAt: instant,
}).strict();
const attemptSchema = z.object({ format: z.literal(1), slot, objectKey: z.string().max(256), startedAt: instant }).strict();
const ownerSchema = z.object({
  format: z.literal(1), profile: z.literal("xenia-assistant"), installation: z.string(),
  mode: z.enum(["live", "fixture"]), keyId: z.string().regex(/^[a-f0-9]{64}$/), files: z.literal("database-only-v1"),
}).strict();
export type SignedAssistantEvidence = { owner: Buffer; attempt: Buffer | null; receipt: Buffer | null };

function authenticate(raw: Buffer, key: Buffer): unknown {
  if (!Buffer.isBuffer(raw) || raw.length > 8192) throw Error();
  const envelope = z.object({ data: z.unknown(), signature: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(JSON.parse(raw.toString()));
  const expected = createHmac("sha256", createHmac("sha256", key).update("xenia-assistant-receipt-v1").digest())
    .update(JSON.stringify(envelope.data)).digest();
  if (!timingSafeEqual(Buffer.from(envelope.signature, "hex"), expected)) throw Error();
  return envelope.data;
}

/** Adapter for the backup worker's existing signed owner, latest claim and matching receipt.
 * Its caller supplies the latest evidence and keeps custody of the existing key.
 * No R2 keys, encryption keys or object names are passed to the publisher or Control.
 */
export function assistantBackupSupervisionSource(options: {
  installation: string; revision: string; mode: "live" | "fixture"; key: Buffer;
  readLatest: (signal: AbortSignal) => Promise<SignedAssistantEvidence>;
}) {
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(options.installation) || !/^[a-f0-9]{40}$/.test(options.revision) ||
      !["live", "fixture"].includes(options.mode) || options.key.length !== 32)
    throw Error("Configuración de evidencia del asistente inválida.");
  return {
    installation: options.installation, revision: options.revision,
    async read(signal: AbortSignal, now: Date): Promise<AssistantBackupObservation> {
      const raw = await options.readLatest(signal);
      const owner = ownerSchema.parse(authenticate(raw.owner, options.key));
      if (owner.installation !== options.installation || owner.mode !== options.mode ||
          owner.keyId !== createHash("sha256").update(options.key).digest("hex")) throw Error("Evidencia no autorizada.");
      const empty = { lastVerifiedAt: null, verificationId: null, archiveDigest: null, archiveBytes: null };
      const base = { installation: options.installation, revision: options.revision, observedAt: now.toISOString() };
      if (!raw.attempt) {
        if (raw.receipt) throw Error("Falta la referencia del intento.");
        return { ...base, backup: { state: "unverified", lastAttemptAt: null, ...empty } };
      }
      const attempt = attemptSchema.parse(authenticate(raw.attempt, options.key));
      const started = Date.parse(attempt.startedAt);
      const prefix = `assistant/${options.installation}/archives/${attempt.slot}-`;
      if (!attempt.objectKey.startsWith(prefix) || !attempt.objectKey.endsWith(".xab") ||
          !z.string().uuid().safeParse(attempt.objectKey.slice(prefix.length, -4)).success || !Number.isFinite(started) ||
          new Date(started).toISOString().slice(0, 13) !== attempt.slot || started > now.getTime()) throw Error("Intento inválido.");
      if (!raw.receipt) return { ...base, backup: { state: now.getTime() - started >= 30 * 60_000 ? "failed" : "running", lastAttemptAt: attempt.startedAt, ...empty } };
      const receipt = receiptSchema.parse(authenticate(raw.receipt, options.key));
      if (receipt.installation !== options.installation || receipt.revision !== options.revision ||
          receipt.objectKey !== attempt.objectKey || receipt.slot !== attempt.slot || receipt.createdAt !== attempt.startedAt)
        throw Error("El recibo no corresponde al intento.");
      return { ...base, backup: { state: "verified", lastAttemptAt: attempt.startedAt,
        // createdAt is conservative: the worker writes the receipt after the full readback.
        lastVerifiedAt: receipt.createdAt, verificationId: receipt.pointId, archiveDigest: receipt.digest, archiveBytes: receipt.bytes } };
    },
  };
}

/** Additional release point, never a substitute for the scheduled point. Uses
 * the worker's unchanged authentication and schemas, with one exact manual slot. */
export async function assistantReleaseBackupEvidence(options: {
  installation: string; revision: string; key: Buffer; manualSlot: string;
  notBefore: string; windowEnd: string;
}, raw: SignedAssistantEvidence, signal: AbortSignal, now: Date): Promise<AssistantBackupObservation> {
  const before = Date.parse(options.notBefore), end = Date.parse(options.windowEnd);
  if (!/^\d{4}-\d{2}-\d{2}Tmanual-[a-f0-9-]{36}$/.test(options.manualSlot) ||
      !z.string().uuid().safeParse(options.manualSlot.slice(18)).success ||
      !Number.isFinite(before) || !Number.isFinite(end) || before >= end || end - before > 12 * 3600_000)
    throw Error('Invalid release point configuration.');
  await assistantBackupSupervisionSource({ ...options, mode: 'live',
    readLatest: async () => ({ owner: raw.owner, attempt: null, receipt: null }),
  }).read(signal, now);
  if (!raw.attempt) throw Error('Missing release attempt.');
  const attempt = attemptSchema.extend({ slot: z.literal(options.manualSlot) }).parse(authenticate(raw.attempt, options.key));
  const started = Date.parse(attempt.startedAt), prefix = `assistant/${options.installation}/archives/${options.manualSlot}-`;
  if (!attempt.objectKey.startsWith(prefix) || !attempt.objectKey.endsWith('.xab') ||
      !z.string().uuid().safeParse(attempt.objectKey.slice(prefix.length, -4)).success ||
      !Number.isFinite(started) || started < before || started >= end || started > now.getTime() ||
      new Date(started).toISOString().slice(0, 10) !== options.manualSlot.slice(0, 10)) throw Error('Invalid release attempt.');
  const base = { installation: options.installation, revision: options.revision, observedAt: now.toISOString() };
  if (!raw.receipt) return { ...base, backup: { state: 'unverified', lastAttemptAt: attempt.startedAt,
    lastVerifiedAt: null, verificationId: null, archiveDigest: null, archiveBytes: null } };
  const receipt = receiptSchema.extend({ slot: z.literal(options.manualSlot) }).parse(authenticate(raw.receipt, options.key));
  if (receipt.installation !== options.installation || receipt.revision !== options.revision ||
      receipt.objectKey !== attempt.objectKey || receipt.createdAt !== attempt.startedAt) throw Error('Invalid release receipt.');
  return { ...base, backup: { state: 'verified', lastAttemptAt: attempt.startedAt,
    lastVerifiedAt: receipt.createdAt, verificationId: receipt.pointId, archiveDigest: receipt.digest, archiveBytes: receipt.bytes } };
}
