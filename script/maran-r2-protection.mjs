import { createCipheriv, createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { appendFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { readTrialConfig, signedRequest, TARGET } from './maran-r2-connection.mjs';

export const PROTECTION_PREFIX = 'backups/_protection-checks/';
const LOCK_CODE = 'ObjectLockedByBucketPolicy';
const MAX_REQUESTS = 4;
const MAX_OBJECT_BYTES = 1024;
const knownCodes = new Set([LOCK_CODE, 'AccessDenied', 'SignatureDoesNotMatch', 'InvalidAccessKeyId', 'NoSuchKey', 'PreconditionFailed', 'InvalidArgument']);
const validId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

class ProtectionError extends Error {
  constructor(code, stage) { super(code); this.code = code; this.stage = stage; }
}

async function readBounded(response, limit) {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  let size = 0;
  const chunks = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new ProtectionError('RESPONSE_LIMIT_EXCEEDED', 'response');
      }
      chunks.push(Buffer.from(value));
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks, size);
}

async function observation(response) {
  const body = await readBounded(response, 4096);
  const code = /<Code>([^<]+)<\/Code>/.exec(body.toString('utf8'))?.[1];
  return { httpStatus: response.status, providerCode: knownCodes.has(code) ? code : null };
}

export async function runProtectionTrial(env, { fetchImpl = fetch, now = () => new Date(), newId = randomUUID } = {}) {
  const report = {
    kind: 'maran-r2-synthetic-protection-trial',
    startedAt: now().toISOString(),
    bucket: TARGET.bucket,
    expectedProtectedPrefix: 'backups/',
    configuredRetentionDaysExpected: 14,
    configuredDurationIndependentlyRead: false,
    operationalDataUsed: false,
    databaseAccessed: false,
    requestLimit: MAX_REQUESTS,
    requests: 0,
    uploaded: false,
    overwriteBlockedByBucketPolicy: false,
    deleteBlockedByBucketPolicy: false,
    originalContentPreserved: false,
    markerState: 'not-created',
    observations: {},
    success: false,
  };
  let credentials, objectKey, envelope;
  const request = async (method, stage, body = null, extraHeaders = {}) => {
    if (!objectKey?.startsWith(PROTECTION_PREFIX) || !objectKey.endsWith('.bin') ||
        !validId.test(objectKey.slice(PROTECTION_PREFIX.length, -4))) {
      throw new ProtectionError('OBJECT_GUARD_REJECTED', stage);
    }
    if (report.requests >= MAX_REQUESTS) throw new ProtectionError('REQUEST_LIMIT_EXCEEDED', stage);
    report.requests++;
    const { url, headers } = signedRequest(credentials, method, objectKey, body, now(), extraHeaders);
    try {
      return await fetchImpl(url, { method, headers, body: body ?? undefined,
        redirect: 'error', signal: AbortSignal.timeout(15000) });
    } catch { throw new ProtectionError('NETWORK_OR_TIMEOUT', stage); }
  };
  try {
    if (env.MARAN_R2_PROTECTION_TEST !== 'synthetic-lock-check') {
      throw new ProtectionError('EXPLICIT_LOCK_TEST_MODE_REQUIRED', 'configuration');
    }
    try { credentials = readTrialConfig(env); }
    catch { throw new ProtectionError('DEDICATED_CONFIGURATION_INVALID', 'configuration'); }
    const id = newId();
    if (!validId.test(id)) throw new ProtectionError('INVALID_TRIAL_ID', 'configuration');
    objectKey = `${PROTECTION_PREFIX}${id}.bin`;
    report.objectKey = objectKey;
    // Only invented bytes. This ephemeral key is never reused for an operational backup.
    const ephemeralKey = randomBytes(32), iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', ephemeralKey, iv);
    cipher.setAAD(Buffer.from('maran-r2-lock-check:v1'));
    const ciphertext = Buffer.concat([cipher.update(Buffer.from(`Synthetic Maran R2 protection check ${id}`)), cipher.final()]);
    envelope = Buffer.concat([Buffer.from('MR2LOCK1'), iv, cipher.getAuthTag(), ciphertext]);
    ephemeralKey.fill(0);
    if (envelope.length > MAX_OBJECT_BYTES) throw new ProtectionError('OBJECT_LIMIT_EXCEEDED', 'configuration');
    report.objectBytes = envelope.length;
    report.objectSha256 = hash(envelope);
    report.cipher = 'AES-256-GCM; ephemeral synthetic-test key';

    const upload = await request('PUT', 'upload', envelope, { 'content-type': 'application/octet-stream', 'if-none-match': '*' });
    report.observations.upload = await observation(upload);
    if (upload.status !== 200) throw new ProtectionError('UPLOAD_NOT_CONFIRMED', 'upload');
    report.uploaded = true;
    report.markerState = 'upload-confirmed';

    // A different body and no If-None-Match ensure that 409 really comes from the
    // bucket lock, rather than a conditional-write 412. This key is ours only.
    const replacement = Buffer.from(envelope);
    replacement[replacement.length - 1] ^= 1;
    const overwrite = await request('PUT', 'overwrite', replacement, { 'content-type': 'application/octet-stream' });
    report.observations.overwrite = await observation(overwrite);
    report.overwriteBlockedByBucketPolicy = overwrite.status === 409 && report.observations.overwrite.providerCode === LOCK_CODE;

    const deletion = await request('DELETE', 'delete');
    report.observations.delete = await observation(deletion);
    report.deleteBlockedByBucketPolicy = deletion.status === 409 && report.observations.delete.providerCode === LOCK_CODE;

    const download = await request('GET', 'verify-original');
    report.observations.verifyOriginal = { httpStatus: download.status, providerCode: null };
    if (download.status === 200) {
      const bytes = await readBounded(download, MAX_OBJECT_BYTES);
      report.originalContentPreserved = bytes.length === envelope.length && timingSafeEqual(bytes, envelope) && hash(bytes) === report.objectSha256;
      report.markerState = report.originalContentPreserved ? 'present-original' : 'present-changed';
    } else {
      report.observations.verifyOriginal = await observation(download);
      report.markerState = download.status === 404 ? 'absent' : 'unverified';
    }
    report.success = report.uploaded && report.overwriteBlockedByBucketPolicy && report.deleteBlockedByBucketPolicy && report.originalContentPreserved;
    if (!report.success) report.error = { code: 'PROTECTION_NOT_PROVEN', stage: 'verification' };
  } catch (error) {
    report.error = error instanceof ProtectionError
      ? { code: error.code, stage: error.stage }
      : { code: 'UNEXPECTED_FAILURE', stage: 'internal' };
  }
  // No retry, bulk cleanup, rule edit, retention bypass or deletion of other keys.
  report.finishedAt = now().toISOString();
  report.markerCleanup = 'No bypass attempted. A protected marker remains until reviewed after retention; no operational data.';
  return report;
}

async function main() {
  const report = await runProtectionTrial(process.env);
  await writeFile('maran-r2-protection-result.json', JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  console.log(JSON.stringify(report, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY,
      `### Maran — protección de un objeto ficticio\n\nResultado: **${report.success ? 'APROBADA' : 'NO ACREDITADA'}**.\n\n` +
      `Tamaño: ${report.objectBytes ?? 0} bytes. Solicitudes: ${report.requests}/${MAX_REQUESTS}.\n\n` +
      `Sobrescritura bloqueada por política: ${report.overwriteBlockedByBucketPolicy}. Borrado bloqueado por política: ${report.deleteBlockedByBucketPolicy}. Contenido original preservado: ${report.originalContentPreserved}.\n\n` +
      `Marcador: \`${report.objectKey ?? 'no creado'}\`; estado: ${report.markerState}.\n\n` +
      'La duración de 14 días debe contrastarse con la regla configurada. No se respaldó ni restauró Maran.\n');
  }
  if (!report.success) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => { console.error('Protection trial could not write its sanitized report.'); process.exitCode = 1; });
}
