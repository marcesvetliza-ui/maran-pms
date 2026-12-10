import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { BASE } from './maran-offsite-live-check.mjs';
export const EXPECTED = 'a9a3c16a7147a5b99fd59da2d6d6dc396f39d38e';
export const PREVIOUS_ID = 'a797f654-3ee3-49c0-9380-3bc2ff1e4b6f';

const ALLOWED = new Set(['GET /api/health', 'POST /api/auth/login', 'POST /api/auth/logout',
  'GET /api/admin/backup/offsite', 'POST /api/admin/backup/offsite/check', 'POST /api/admin/backup/offsite/capture']);
const ERRORS = new Set(['BACKUP_FAILED','BACKUP_ALREADY_RUNNING','PG_CLIENT_INVALID','PG_SERVER_VERSION_REJECTED',
  'DATABASE_LIMIT_EXCEEDED','FILES_CHANGED','FILE_TYPE_REJECTED','FILE_COUNT_LIMIT','FILE_DEPTH_LIMIT',
  'FILES_LIMIT_EXCEEDED','TEMPORARY_DISK_INSUFFICIENT','R2_REQUEST_FAILED','R2_NETWORK_FAILED',
  'BUCKET_CAPACITY_INSUFFICIENT','BUCKET_LIMIT_EXCEEDED','DAILY_ATTEMPT_LIMIT','STATE_UPDATE_FAILED',
  'MANIFEST_READBACK_FAILED','COMMAND_FAILED','COMMAND_TIMEOUT','ABORTED']);
const STATES = new Set(['started','failed','stored_verified','stored_state_unconfirmed']);
const numeric = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
class Failure extends Error { constructor(code) { super(code); this.code = code; } }
const stop = code => { throw new Failure(code); };
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value) ? value : null;
const iso = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) ? value : null;
async function json(response) {
  let size = 0; const parts = [];
  if (!response.body) stop('EMPTY_RESPONSE');
  for await (const part of response.body) {
    size += part.length; if (size > 32768) stop('RESPONSE_LIMIT'); parts.push(Buffer.from(part));
  }
  try { return JSON.parse(Buffer.concat(parts, size)); } catch { stop('INVALID_RESPONSE'); }
}

// One owner-authorized attempt. The runner uses the existing login only;
// production retains database, R2 and encryption credentials throughout.
export async function singleRetry(env, { fetchImpl = fetch, delay = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  const report = { kind: 'maran-authorized-single-retry-20261210', expectedRevision: EXPECTED,
    automatic: false, restorationVerified: false, previousCaptureId: PREVIOUS_ID, captureRequests: 0, requests: 0,
    startAcknowledged: false, storedVerified: false, logoutVerified: false, success: false };
  let cookie = '', boundId = null;
  const request = async (method, route, body) => {
    if (!ALLOWED.has(`${method} ${route}`) || ++report.requests > 145) stop('REQUEST_LIMIT');
    if (route.endsWith('/capture') && ++report.captureRequests > 1) stop('SECOND_CAPTURE_REJECTED');
    const headers = { accept: 'application/json', 'cache-control': 'no-cache', origin: BASE,
      'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
    if (cookie) headers.cookie = cookie;
    const response = await fetchImpl(BASE + route, { method, headers, redirect: 'error',
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(route.endsWith('/check') ? 120000 : 20000) });
    return { response, data: await json(response) };
  };
  const health = async () => {
    const { response, data } = await request('GET', '/api/health');
    if (response.status !== 200 || data.status !== 'ok' || data.database !== 'ok' || data.revision !== EXPECTED) stop('EXPECTED_REVISION_NOT_HEALTHY');
  };
  try {
    if (env.MARAN_CAPTURE_AUTHORIZATION !== 'maran-single-retry-20261210' || env.GITHUB_RUN_ATTEMPT !== '1') stop('ONE_TIME_AUTHORIZATION_REQUIRED');
    if (!env.SMOKE_TEST_PASSWORD || typeof env.SMOKE_TEST_PASSWORD !== 'string' || env.SMOKE_TEST_PASSWORD.length > 4096) stop('EXISTING_LOGIN_UNAVAILABLE');
    await health();
    const auth = await request('POST', '/api/auth/login', { username: 'admin', password: env.SMOKE_TEST_PASSWORD });
    cookie = auth.response.headers.get('set-cookie')?.split(';')[0] || '';
    if (!/^[A-Za-z0-9_.-]{1,64}=[^;\r\n]+$/.test(cookie)) cookie = '';
    if (auth.response.status !== 200 || !auth.data.id || auth.data.role !== 'admin' || auth.data.pending2FA || !cookie) stop('AUTHENTICATION_NOT_CONFIRMED');
    const before = await request('GET', '/api/admin/backup/offsite');
    if (before.response.status !== 200 || !before.data.available || !before.data.configured || before.data.automatic !== false) stop('CONFIGURATION_NOT_CONFIRMED');
    if (before.data.active || before.data.last?.id !== PREVIOUS_ID || before.data.last?.state !== 'failed' || before.data.attemptsToday !== 1) stop('PRIOR_OR_ACTIVE_ATTEMPT_REQUIRES_REVIEW');
    if (before.data.limits?.total !== 4 * 1024 ** 3 || before.data.limits?.bucket !== 5 * 1024 ** 3 || before.data.limits?.durationMs !== 600000) stop('LIMITS_NOT_CONFIRMED');
    const ready = await request('POST', '/api/admin/backup/offsite/check', {});
    if (ready.response.status !== 200 || ready.data.ok !== true || ready.data.automatic !== false || ready.data.restorationVerified !== false ||
        ready.data.serverVersion < 180000 || ready.data.serverVersion >= 190000 ||
        !Number.isSafeInteger(ready.data.estimatedBytes) || ready.data.estimatedBytes <= 0 || ready.data.estimatedBytes > 4 * 1024 ** 3 ||
        ready.data.bucketBytes !== 108) stop('READINESS_NOT_CONFIRMED');
    report.preflight = Object.fromEntries(['databaseBytes','bucketBytes','estimatedBytes'].map(k => [k, numeric(ready.data[k])]));
    await health();
    // A lost response cannot justify another POST. Poll the same journal.
    try {
      const start = await request('POST', '/api/admin/backup/offsite/capture', { confirmation: 'create-maran-copy' });
      report.startAcknowledged = start.response.status === 202 && start.data.accepted === true && start.data.automatic === false;
    } catch { report.startResponseUncertain = true; }
    for (let n = 0; n < 133; n++) {
      const current = await request('GET', '/api/admin/backup/offsite');
      if (current.response.status !== 200 || current.data.automatic !== false || !current.data.configured) stop('MONITOR_NOT_CONFIRMED');
      const last = current.data.last;
      if (last?.id === PREVIOUS_ID) {
        if (last.state !== 'failed' || current.data.attemptsToday !== 1 || boundId) stop('JOURNAL_CHANGED_REQUIRES_REVIEW');
      } else if (last) {
        const id = uuid(last.id);
        if (!id || !STATES.has(last.state) || current.data.attemptsToday !== 2 || (boundId && boundId !== id)) stop('JOURNAL_CHANGED_REQUIRES_REVIEW');
        boundId = id;
        report.capture = { id, state: last.state, startedAt: iso(last.startedAt), finishedAt: iso(last.finishedAt),
          consistentAt: iso(last.consistentAt), encryptedBytes: numeric(last.encryptedBytes), componentsVerified: numeric(last.componentsVerified),
          phase: ['prepare','database_dump','database_catalog','files_archive','recovery_capsule','upload_components','publish_manifest','complete'].includes(last.phase) ? last.phase : null };
        if (last.error) report.capture.error = ERRORS.has(last.error) ? last.error : 'UNRECOGNIZED_BACKUP_ERROR';
        if (last.state === 'failed') stop('CAPTURE_FAILED_NO_RETRY');
        if (last.state === 'stored_state_unconfirmed') stop('CAPTURE_STATE_REQUIRES_REVIEW');
        if (last.state === 'stored_verified' && !current.data.active) {
          if (last.componentsVerified !== 3 || last.phase !== 'complete' || !report.capture.consistentAt || !report.capture.finishedAt ||
              !Number.isSafeInteger(last.encryptedBytes) || last.encryptedBytes <= 0 || last.encryptedBytes > 4 * 1024 ** 3) stop('CAPTURE_PROOF_INCOMPLETE');
          report.storedVerified = true;
          break;
        }
      } else stop('JOURNAL_MISSING_NO_RETRY');
      if (n === 132) stop('MONITOR_EXPIRED_NO_RETRY');
      await delay(5000);
    }
  } catch (error) { report.error = error instanceof Failure ? error.code : 'NETWORK_OR_PROTOCOL_FAILURE_NO_RETRY'; }
  finally {
    if (cookie) {
      try { const end = await request('POST', '/api/auth/logout', {}); report.logoutVerified = end.response.status === 200; }
      catch { report.cleanupError = 'LOGOUT_NOT_CONFIRMED'; }
    }
    cookie = '';
  }
  report.success = report.storedVerified && report.logoutVerified && !report.error && !report.cleanupError;
  return report;
}

async function main() {
  const report = await singleRetry(process.env);
  await writeFile('maran-single-retry-20261210-result.json', JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  console.log(JSON.stringify(report, null, 2));
  if (!report.success) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => { console.error('SAFE_REPORT_WRITE_FAILED'); process.exitCode = 1; });
}
