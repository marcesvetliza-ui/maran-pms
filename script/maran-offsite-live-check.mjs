import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const BASE = 'https://maranpms.com.ar';
export const EXPECTED = '30558780e10c447445a28089a689e3eb7784a12a';
const ALLOWED = new Set(['GET /api/health', 'POST /api/auth/login', 'GET /api/admin/backup/offsite',
  'POST /api/admin/backup/offsite/check', 'POST /api/auth/logout']);
const BACKEND_ERRORS = new Set(['BACKUP_ALREADY_RUNNING','MASTER_KEY_INVALID','SOURCE_INSTALLATION_REJECTED',
  'SOURCE_VOLUME_REJECTED','R2_CREDENTIALS_INVALID','SOURCE_REVISION_MISSING','SOURCE_DATABASE_INVALID',
  'RECOVERY_KEYS_MISSING','KEY_VERSION_INVALID','DAILY_ATTEMPT_LIMIT','PG_SERVER_VERSION_REJECTED',
  'PG_CLIENT_INVALID','DATABASE_LIMIT_EXCEEDED','FILES_ROOT_INVALID','FILES_LIMIT_EXCEEDED','FILE_TYPE_REJECTED',
  'FILE_COUNT_LIMIT','FILE_DEPTH_LIMIT','FILE_NAME_INVALID','FILES_CHANGED','BUCKET_CAPACITY_INSUFFICIENT',
  'BUCKET_LIMIT_EXCEEDED','TEMPORARY_DISK_INSUFFICIENT','R2_REQUEST_FAILED','R2_NETWORK_FAILED',
  'R2_LIST_INVALID','R2_LIST_PAGE_LIMIT','DATABASE_CONNECTION_OPTION_REJECTED','MANUAL_BACKUP_DISABLED','BACKUP_FAILED']);
class CheckError extends Error { constructor(code) { super(code); this.code = code; } }
const fail = code => { throw new CheckError(code); };
const number = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
async function bodyJson(response) {
  const chunks = []; let length = 0;
  if (!response.body) fail('EMPTY_RESPONSE');
  for await (const part of response.body) {
    length += part.length;
    if (length > 32768) fail('RESPONSE_LIMIT');
    chunks.push(Buffer.from(part));
  }
  try { return JSON.parse(Buffer.concat(chunks, length)); } catch { fail('INVALID_RESPONSE'); }
}
export async function runCheck(env, fetchImpl = fetch) {
  const report = { kind: 'maran-live-readiness-check', expectedRevision: EXPECTED,
    healthVerified: false, administratorVerified: false, configurationVerified: false,
    readinessVerified: false, logoutVerified: false, requests: 0,
    automatic: false, thisCheckStartedBackup: false, restorationVerified: false, success: false };
  let cookie = '';
  const request = async (method, route, body) => {
    if (!ALLOWED.has(`${method} ${route}`) || ++report.requests > 5) fail('OPERATION_REJECTED');
    const headers = { accept: 'application/json', 'cache-control': 'no-cache',
      origin: BASE, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
    if (cookie) headers.cookie = cookie;
    const response = await fetchImpl(BASE + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'error', signal: AbortSignal.timeout(route.endsWith('/check') ? 120000 : 20000) });
    return { response, data: await bodyJson(response) };
  };
  try {
    if (env.MARAN_LIVE_CHECK_MODE !== 'read-only') fail('READ_ONLY_MODE_REQUIRED');
    if (env.MARAN_LIVE_CHECK_TARGET && env.MARAN_LIVE_CHECK_TARGET !== BASE) fail('TARGET_OVERRIDE_REJECTED');
    if (typeof env.SMOKE_TEST_PASSWORD !== 'string' || !env.SMOKE_TEST_PASSWORD || env.SMOKE_TEST_PASSWORD.length > 4096) fail('EXISTING_LOGIN_SECRET_UNAVAILABLE');
    const health = await request('GET', '/api/health');
    if (health.response.status !== 200 || health.data.status !== 'ok' || health.data.database !== 'ok') fail('HEALTH_NOT_READY');
    if (health.data.revision !== EXPECTED) fail('EXPECTED_REVISION_NOT_LIVE');
    report.healthVerified = true;
    const auth = await request('POST', '/api/auth/login', { username: 'admin', password: env.SMOKE_TEST_PASSWORD });
    cookie = auth.response.headers.get('set-cookie')?.split(';')[0] || '';
    if (!/^[A-Za-z0-9_.-]{1,64}=[^;\r\n]+$/.test(cookie)) cookie = '';
    if (auth.response.status !== 200 || !auth.data.id || auth.data.role !== 'admin' || auth.data.pending2FA || !cookie) fail('AUTHENTICATION_NOT_CONFIRMED');
    report.administratorVerified = true;
    const status = await request('GET', '/api/admin/backup/offsite');
    if (status.response.status !== 200 || status.data.available !== true) fail('BACKUP_INSTALLATION_NOT_CONFIRMED');
    if (status.data.automatic !== false) fail('AUTOMATIC_STATE_UNEXPECTED');
    if (!status.data.configured) {
      report.backendError = BACKEND_ERRORS.has(status.data.error) ? status.data.error : 'CONFIGURATION_NOT_CONFIRMED';
      fail('BACKUP_CONFIGURATION_INCOMPLETE');
    }
    if (status.data.active) fail('BACKUP_ALREADY_RUNNING');
    report.priorCaptureRecorded = status.data.last === null ? false : status.data.last ? true : null;
    report.attemptsToday = number(status.data.attemptsToday);
    report.lastCaptureState = ['started','failed','stored_verified','stored_state_unconfirmed'].includes(status.data.last?.state)
      ? status.data.last.state : null;
    report.configurationVerified = true;
    const check = await request('POST', '/api/admin/backup/offsite/check', {});
    if (check.response.status !== 200 || check.data.ok !== true) {
      report.backendError = BACKEND_ERRORS.has(check.data.error) ? check.data.error : 'READINESS_NOT_CONFIRMED';
      fail('READINESS_REJECTED');
    }
    if (check.data.automatic !== false || check.data.restorationVerified !== false) fail('READINESS_PROTOCOL_UNEXPECTED');
    report.readinessVerified = true;
    report.metrics = Object.fromEntries(['serverVersion','databaseBytes','bucketBytes','estimatedBytes','temporaryRequired','requests'].map(k => [k, number(check.data[k])]));
    report.metrics.fileBytes = number(check.data.files?.bytes);
    report.metrics.fileCount = number(check.data.files?.count);
  } catch (error) { report.error = error instanceof CheckError ? error.code : 'NETWORK_OR_PROTOCOL_FAILURE'; }
  finally {
    if (cookie) {
      try { const end = await request('POST', '/api/auth/logout', {}); report.logoutVerified = end.response.status === 200; }
      catch { report.cleanupError = 'LOGOUT_NOT_CONFIRMED'; }
    }
    cookie = '';
  }
  report.success = report.readinessVerified && report.logoutVerified && !report.error && !report.cleanupError;
  return report;
}
async function main() {
  const report = await runCheck(process.env);
  await writeFile('maran-live-readiness-result.json', JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  console.log(JSON.stringify(report, null, 2));
  if (!report.success) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => { console.error('SAFE_REPORT_WRITE_FAILED'); process.exitCode = 1; });
}
