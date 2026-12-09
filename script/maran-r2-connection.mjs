import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { appendFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

// This trial has one fixed destination. It never reads a database, application
// configuration, filesystem backup, arbitrary endpoint, or operational encryption key.
export const TARGET = Object.freeze({
  bucket: 'mp-prod-538cff63-backups',
  endpoint: 'https://3e8afe18d9774c41831d774f6a4b0e84.r2.cloudflarestorage.com',
  prefix: 'connection-checks/',
});
const MAX_BODY_BYTES = 1024;
const MAX_REQUESTS = 4;
const MAGIC = Buffer.from('MR2TEST1');
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const hmac = (key, value) => createHmac('sha256', key).update(value).digest();

class TrialError extends Error {
  constructor(code, stage, httpStatus = null) {
    super(code);
    this.code = code;
    this.stage = stage;
    this.httpStatus = httpStatus;
  }
}

// Deliberately excludes raw exceptions, request headers, provider response bodies,
// environment values, signatures, and credentials from both logs and the report.
function publicError(error, stage = 'internal') {
  return error instanceof TrialError
    ? { code: error.code, stage: error.stage, httpStatus: error.httpStatus }
    : { code: 'UNEXPECTED_FAILURE', stage, httpStatus: null };
}

export function readTrialConfig(env) {
  if (env.MARAN_R2_CONNECTION_TEST !== 'synthetic-only') {
    throw new TrialError('EXPLICIT_SYNTHETIC_MODE_REQUIRED', 'configuration');
  }
  const accessKeyId = env.MARAN_R2_ACCESS_KEY_ID;
  const secretAccessKey = env.MARAN_R2_SECRET_ACCESS_KEY;
  if (typeof accessKeyId !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(accessKeyId)) {
    throw new TrialError('ACCESS_KEY_ID_MISSING_OR_INVALID', 'configuration');
  }
  if (typeof secretAccessKey !== 'string' || !/^[A-Za-z0-9+/=_-]{32,128}$/.test(secretAccessKey)) {
    throw new TrialError('SECRET_ACCESS_KEY_MISSING_OR_INVALID', 'configuration');
  }
  // Reject attempts to redirect a credential through ambient configuration.
  for (const name of ['MARAN_R2_ENDPOINT', 'AWS_ENDPOINT_URL', 'AWS_ENDPOINT_URL_S3']) {
    if (env[name] && env[name] !== TARGET.endpoint) {
      throw new TrialError('ENDPOINT_OVERRIDE_REJECTED', 'configuration');
    }
  }
  if (env.MARAN_R2_BUCKET && env.MARAN_R2_BUCKET !== TARGET.bucket) {
    throw new TrialError('BUCKET_OVERRIDE_REJECTED', 'configuration');
  }
  return Object.freeze({ accessKeyId, secretAccessKey });
}

export function signedRequest(credentials, method, key, body, date, extraHeaders = {}) {
  const url = new URL(`${TARGET.endpoint}/${TARGET.bucket}/${key}`);
  const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256(body ?? Buffer.alloc(0));
  const headers = {
    host: url.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    ...extraHeaders,
  };
  const names = Object.keys(headers).sort();
  const canonicalHeaders = names.map((name) => `${name}:${headers[name].trim()}\n`).join('');
  const signedHeaders = names.join(';');
  const canonicalRequest = [method, url.pathname, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const scope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonicalRequest)].join('\n');
  const dateKey = hmac(`AWS4${credentials.secretAccessKey}`, dateStamp);
  const signingKey = hmac(hmac(hmac(dateKey, 'auto'), 's3'), 'aws4_request');
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return { url, headers };
}

async function boundedBody(response) {
  const reader = response.body?.getReader();
  if (!reader) throw new TrialError('EMPTY_DOWNLOAD', 'download');
  const parts = [];
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new TrialError('DOWNLOAD_LIMIT_EXCEEDED', 'download');
      }
      parts.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(parts, length);
}

export async function runTrial(env, { fetchImpl = fetch, now = () => new Date(), newId = randomUUID } = {}) {
  const report = {
    kind: 'maran-r2-synthetic-connection-trial',
    startedAt: now().toISOString(),
    bucket: TARGET.bucket,
    operationalDataUsed: false,
    databaseAccessed: false,
    requestLimit: MAX_REQUESTS,
    requests: 0,
    uploaded: false,
    downloaded: false,
    checksumVerified: false,
    encryptionVerified: false,
    cleanupVerified: false,
    success: false,
  };
  let credentials, key, envelope, plaintext, encryptionKey, putSucceeded = false;
  const request = async (method, stage, body = null, extraHeaders = {}) => {
    if (!key?.startsWith(TARGET.prefix) || !uuidPattern.test(key.slice(TARGET.prefix.length, -4)) || !key.endsWith('.bin')) {
      throw new TrialError('TEST_OBJECT_GUARD_REJECTED', stage);
    }
    if (++report.requests > MAX_REQUESTS) throw new TrialError('REQUEST_LIMIT_EXCEEDED', stage);
    const { url, headers } = signedRequest(credentials, method, key, body, now(), extraHeaders);
    try {
      // No redirects, automatic retries, shared SDK credentials, or external packages.
      return await fetchImpl(url, {
        method, headers, body: body ?? undefined,
        redirect: 'error', signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw new TrialError('NETWORK_OR_TIMEOUT', stage);
    }
  };
  const discard = async (response) => { try { await response.body?.cancel(); } catch {} };
  const requireStatus = async (response, expected, stage) => {
    if (response.status !== expected) {
      await discard(response);
      throw new TrialError('UNEXPECTED_HTTP_STATUS', stage, response.status);
    }
  };
  try {
    credentials = readTrialConfig(env);
    const id = newId();
    if (!uuidPattern.test(id)) throw new TrialError('INVALID_TRIAL_ID', 'configuration');
    key = `${TARGET.prefix}${id}.bin`;
    report.objectKey = key;
    // A fresh ephemeral key is enough for invented data. It is never persisted.
    plaintext = Buffer.from(JSON.stringify({ synthetic: true, system: 'Maran', trialId: id, purpose: 'R2 connectivity only' }));
    encryptionKey = randomBytes(32);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', encryptionKey, iv);
    cipher.setAAD(MAGIC);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    envelope = Buffer.concat([MAGIC, iv, cipher.getAuthTag(), ciphertext]);
    if (envelope.length > MAX_BODY_BYTES) throw new TrialError('UPLOAD_LIMIT_EXCEEDED', 'upload');
    report.objectBytes = envelope.length;
    report.objectSha256 = sha256(envelope);
    report.cipher = 'AES-256-GCM; ephemeral synthetic-test key';

    const upload = await request('PUT', 'upload', envelope, {
      'content-type': 'application/octet-stream', 'if-none-match': '*',
    });
    await requireStatus(upload, 200, 'upload');
    putSucceeded = true;
    report.uploaded = true;
    await discard(upload);

    const response = await request('GET', 'download');
    await requireStatus(response, 200, 'download');
    const downloaded = await boundedBody(response);
    report.downloaded = true;
    if (downloaded.length !== envelope.length || !timingSafeEqual(downloaded, envelope)) {
      throw new TrialError('CONTENT_MISMATCH', 'integrity');
    }
    report.checksumVerified = sha256(downloaded) === report.objectSha256;
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey, downloaded.subarray(8, 20));
    decipher.setAAD(MAGIC);
    decipher.setAuthTag(downloaded.subarray(20, 36));
    const recovered = Buffer.concat([decipher.update(downloaded.subarray(36)), decipher.final()]);
    if (recovered.length !== plaintext.length || !timingSafeEqual(recovered, plaintext)) {
      throw new TrialError('DECRYPTION_MISMATCH', 'integrity');
    }
    report.encryptionVerified = true;
  } catch (error) {
    report.error = publicError(error);
  } finally {
    // Delete only this run's exact UUID object after a confirmed successful PUT.
    // Never list/delete other objects, operate on prefixes, or perform bulk cleanup.
    if (putSucceeded) {
      try {
        const removed = await request('DELETE', 'cleanup');
        await requireStatus(removed, 204, 'cleanup');
        await discard(removed);
        const missing = await request('GET', 'cleanup-verification');
        await requireStatus(missing, 404, 'cleanup-verification');
        await discard(missing);
        report.cleanupVerified = true;
      } catch (error) {
        report.cleanupError = publicError(error, 'cleanup');
      }
    }
    encryptionKey?.fill(0);
    plaintext?.fill(0);
  }
  report.finishedAt = now().toISOString();
  report.success = report.uploaded && report.downloaded && report.checksumVerified && report.encryptionVerified && report.cleanupVerified && !report.error && !report.cleanupError;
  return report;
}

async function main() {
  const report = await runTrial(process.env);
  await writeFile('maran-r2-connection-result.json', JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  console.log(JSON.stringify(report, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY,
      `### Maran — prueba ficticia R2\n\nResultado: **${report.success ? 'APROBADA' : 'FALLIDA'}**.\n\n` +
      `Objeto: ${report.objectBytes ?? 0} bytes; solicitudes: ${report.requests}/${MAX_REQUESTS}.\n\n` +
      `Subida: ${report.uploaded}; descarga: ${report.downloaded}; integridad: ${report.checksumVerified}; cifrado: ${report.encryptionVerified}; limpieza verificada: ${report.cleanupVerified}.\n\n` +
      'Esta prueba no respalda ni restaura la base o los archivos operativos de Maran.\n');
  }
  if (!report.success) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => { console.error('R2 trial could not write its sanitized report.'); process.exitCode = 1; });
}
