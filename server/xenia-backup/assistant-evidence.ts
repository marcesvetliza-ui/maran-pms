import { GetObjectCommand, ListObjectsV2Command, type S3Client, type GetObjectCommandOutput } from "@aws-sdk/client-s3";
import { assistantBackupSupervisionSource, type SignedAssistantEvidence } from "../xenia-pms/supervision-evidence";

const OWNER = "xenia-assistant-owner.v1.json", MAX_BYTES = 8192, MAX_PAGES = 10;
export class AssistantEvidenceReadError extends Error {
  constructor(readonly code: "invalid_configuration" | "unavailable" | "invalid_evidence" | "evidence_changed" | "read_limit") {
    super("No se pudo confirmar la evidencia del respaldo: " + code);
  }
}
export type AssistantBackupEvidenceOptions = {
  client: S3Client; bucket: string; installation: string; revision: string;
  mode: "live" | "fixture"; key: Buffer; now?: () => Date;
};

/** Worker-facing API: returns only the same sanitized observation as the publisher accepts. */
export function assistantBackupStorageSource(options: AssistantBackupEvidenceOptions) {
  return assistantBackupSupervisionSource({ ...options, readLatest: createAssistantBackupEvidenceReader(options) });
}

async function bytes(response: GetObjectCommandOutput, signal: AbortSignal) {
  const body = response.Body;
  if (!body || typeof (body as any)[Symbol.asyncIterator] !== "function") throw new AssistantEvidenceReadError("invalid_evidence");
  const stream = body as AsyncIterable<Uint8Array> & { destroy?: (error?: Error) => void };
  if (response.ContentLength !== undefined && (!Number.isSafeInteger(response.ContentLength) || response.ContentLength < 0 || response.ContentLength > MAX_BYTES)) {
    stream.destroy?.(); throw new AssistantEvidenceReadError("read_limit");
  }
  const abort = () => stream.destroy?.(new Error("evidence_read_cancelled"));
  signal.addEventListener("abort", abort, { once: true });
  const chunks: Buffer[] = []; let length = 0;
  try {
    signal.throwIfAborted();
    for await (const chunk of stream) {
      signal.throwIfAborted();
      const data = Buffer.from(chunk); length += data.length;
      if (length > MAX_BYTES) throw new AssistantEvidenceReadError("read_limit");
      chunks.push(data);
    }
    if (response.ContentLength !== undefined && response.ContentLength !== length) throw new AssistantEvidenceReadError("invalid_evidence");
    return Buffer.concat(chunks);
  } finally { signal.removeEventListener("abort", abort); stream.destroy?.(); }
}

/** Read-only adapter for the existing assistant backup worker's S3 client.
 * No environment reads, new credentials, archive downloads, writes or timers on import.
 * The worker retains custody of its existing key and passes only the sanitized
 * observation from assistantBackupSupervisionSource to the later transport.
 */
export function createAssistantBackupEvidenceReader(options: AssistantBackupEvidenceOptions) {
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(options.bucket)) throw new AssistantEvidenceReadError("invalid_configuration");
  // Validate identity/key configuration without executing a source or touching S3.
  try { assistantBackupSupervisionSource({ ...options, readLatest: async () => { throw Error(); } }); }
  catch { throw new AssistantEvidenceReadError("invalid_configuration"); }
  const prefix = `assistant/${options.installation}/attempts/`;
  return async function readLatest(externalSignal: AbortSignal): Promise<SignedAssistantEvidence> {
    const signal = AbortSignal.any([externalSignal, AbortSignal.timeout(8000)]);
    const now = (options.now ?? (() => new Date()))();
    const validate = async (raw: SignedAssistantEvidence) => {
      try { await assistantBackupSupervisionSource({ ...options, readLatest: async () => raw }).read(signal, now); }
      catch { throw new AssistantEvidenceReadError("invalid_evidence"); }
    };
    const get = async (key: string, receiptMayBeAbsent = false): Promise<Buffer | null> => {
      try {
        signal.throwIfAborted();
        return await bytes(await options.client.send(new GetObjectCommand({ Bucket: options.bucket, Key: key }), { abortSignal: signal }), signal);
      } catch (error: any) {
        if (receiptMayBeAbsent && error?.$metadata?.httpStatusCode === 404) return null;
        throw error;
      }
    };
    const latest = async () => {
      let token: string | undefined, selected: string | null = null;
      const tokens = new Set<string>(), keys = new Set<string>();
      for (let page = 0; page < MAX_PAGES; page++) {
        signal.throwIfAborted();
        const result = await options.client.send(new ListObjectsV2Command({
          Bucket: options.bucket, Prefix: prefix, MaxKeys: 1000, ContinuationToken: token,
        }), { abortSignal: signal });
        const contents = result.Contents ?? [];
        if (typeof result.IsTruncated !== "boolean" || contents.length > 1000 ||
            result.KeyCount !== undefined && result.KeyCount !== contents.length) throw new AssistantEvidenceReadError("invalid_evidence");
        for (const item of contents) {
          if (typeof item.Key !== "string" || !item.Key.startsWith(prefix) || keys.has(item.Key) ||
              !Number.isSafeInteger(item.Size) || item.Size! < 1 || item.Size! > MAX_BYTES) throw new AssistantEvidenceReadError("invalid_evidence");
          const suffix = item.Key.slice(prefix.length), slot = suffix.slice(0, -5);
          const date = new Date(slot + ":00:00.000Z");
          if (!/^\d{4}-\d{2}-\d{2}T(?:06|18)\.json$/.test(suffix) || !Number.isFinite(date.getTime()) ||
              date.toISOString().slice(0, 13) !== slot || date > now) throw new AssistantEvidenceReadError("invalid_evidence");
          keys.add(item.Key);
          if (selected === null || item.Key > selected) selected = item.Key;
        }
        if (!result.IsTruncated) return selected;
        const next = result.NextContinuationToken;
        if (!next || next.length > 2048 || tokens.has(next)) throw new AssistantEvidenceReadError("read_limit");
        tokens.add(next); token = next;
      }
      throw new AssistantEvidenceReadError("read_limit");
    };
    try {
      signal.throwIfAborted();
      if (!Number.isFinite(now.getTime()) || await options.client.config.maxAttempts() !== 1)
        throw new AssistantEvidenceReadError("invalid_configuration");
      const owner = (await get(OWNER))!;
      await validate({ owner, attempt: null, receipt: null });
      const selected = await latest();
      const attempt = selected ? (await get(selected))! : null;
      const raw: SignedAssistantEvidence = { owner, attempt, receipt: null };
      await validate(raw);
      if (attempt) {
        // The shared validator already authenticated these exact bytes and
        // checked the archive prefix/UUID. Never construct a GET from unsigned data.
        const claim = JSON.parse(attempt.toString()).data as { slot: string; objectKey: string };
        if (selected !== prefix + claim.slot + ".json") throw new AssistantEvidenceReadError("invalid_evidence");
        raw.receipt = await get(claim.objectKey + ".receipt.json", true);
        await validate(raw);
      }
      if (await latest() !== selected) throw new AssistantEvidenceReadError("evidence_changed");
      if (selected && !(await get(selected))!.equals(attempt!)) throw new AssistantEvidenceReadError("evidence_changed");
      if (!(await get(OWNER))!.equals(owner)) throw new AssistantEvidenceReadError("evidence_changed");
      signal.throwIfAborted();
      return raw;
    } catch (error) {
      if (error instanceof AssistantEvidenceReadError) throw error;
      throw new AssistantEvidenceReadError("unavailable");
    }
  };
}
