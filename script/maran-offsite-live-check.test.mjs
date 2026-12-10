import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runCheck, BASE, EXPECTED } from './maran-offsite-live-check.mjs';

const password = 'invented-password-only', cookie = 'connect.sid=invented-session-only';
const env = { MARAN_LIVE_CHECK_MODE: 'read-only', SMOKE_TEST_PASSWORD: password };
function mock({ revision = EXPECTED, pending2FA = false, configured = true, checkError, networkError = false, last = null, attemptsToday = 0 } = {}) {
  const calls = [];
  const fetchImpl = async (url, request) => {
    const route = new URL(url).pathname; calls.push(request.method + ' ' + route);
    assert.equal(new URL(url).origin, BASE); assert.equal(request.redirect, 'error');
    assert.equal(route.includes('capture'), false);
    if (networkError) throw Error('untrusted provider detail: ' + password);
    if (route === '/api/health') return Response.json({ status: 'ok', database: 'ok', revision });
    if (route === '/api/auth/login') {
      assert.equal(JSON.parse(request.body).password === password, true);
      return Response.json({ id: 'invented-id', role: 'admin', pending2FA, email: 'private@example.invalid', password: 'private-hash' }, { headers: { 'set-cookie': cookie + '; HttpOnly; Secure' } });
    }
    assert.equal(request.headers.cookie === cookie, true);
    if (route === '/api/admin/backup/offsite') return Response.json({ available: true, configured, automatic: false, active: false, last, attemptsToday, error: configured ? null : 'MASTER_KEY_INVALID' });
    if (route === '/api/admin/backup/offsite/check') {
      if (checkError) return Response.json({ ok: false, error: checkError, private: password }, { status: 409 });
      return Response.json({ ok: true, automatic: false, restorationVerified: false,
        serverVersion: 180007, databaseBytes: 1000, bucketBytes: 108, estimatedBytes: 3000,
        temporaryRequired: 1000000000, requests: 1, files: { bytes: 1000, count: 2 }, private: password });
    }
    if (route === '/api/auth/logout') return Response.json({ message: 'closed' });
    assert.fail('Unexpected operation');
  };
  return { calls, fetchImpl };
}
test('authenticated check returns only safe metrics and logs out; no capture or operations', async () => {
  const client = mock(), report = await runCheck(env, client.fetchImpl);
  assert.equal(report.success, true); assert.equal(report.requests, 5); assert.equal(report.metrics.fileCount, 2);
  assert.equal(report.thisCheckStartedBackup, false); assert.equal(report.automatic, false);
  assert.equal(report.priorCaptureRecorded, false); assert.equal(report.attemptsToday, 0); assert.equal(report.lastCaptureState, null);
  const encoded = JSON.stringify(report);
  for (const secret of [password, cookie, 'private@example.invalid', 'private-hash']) assert.equal(encoded.includes(secret), false);
  assert.deepEqual(client.calls, ['GET /api/health','POST /api/auth/login','GET /api/admin/backup/offsite','POST /api/admin/backup/offsite/check','POST /api/auth/logout']);
});
test('existing capture status is limited to fixed state and count, without copying journal content', async () => {
  const client = mock({ attemptsToday: 1, last: { state: 'stored_verified', private: password } });
  const report = await runCheck(env, client.fetchImpl);
  assert.equal(report.priorCaptureRecorded, true); assert.equal(report.lastCaptureState, 'stored_verified');
  assert.equal(report.attemptsToday, 1); assert.equal(JSON.stringify(report).includes(password), false);
});
test('wrong deployment stops before credentials are sent', async () => {
  const client = mock({ revision: 'wrong' }), report = await runCheck(env, client.fetchImpl);
  assert.equal(report.error, 'EXPECTED_REVISION_NOT_LIVE'); assert.deepEqual(client.calls, ['GET /api/health']);
});
test('pending 2FA is respected and only this session is closed', async () => {
  const client = mock({ pending2FA: true }), report = await runCheck(env, client.fetchImpl);
  assert.equal(report.error, 'AUTHENTICATION_NOT_CONFIRMED'); assert.equal(report.logoutVerified, true);
  assert.equal(client.calls.includes('POST /api/admin/backup/offsite/check'), false);
});
test('invalid server configuration stops before readiness and reports a fixed code', async () => {
  const client = mock({ configured: false }), report = await runCheck(env, client.fetchImpl);
  assert.equal(report.backendError, 'MASTER_KEY_INVALID'); assert.equal(report.logoutVerified, true);
  assert.equal(client.calls.includes('POST /api/admin/backup/offsite/check'), false);
});
test('readiness rejection preserves known safe code without exposing response or retrying', async () => {
  const client = mock({ checkError: 'TEMPORARY_DISK_INSUFFICIENT' }), report = await runCheck(env, client.fetchImpl);
  assert.equal(report.error, 'READINESS_REJECTED'); assert.equal(report.backendError, 'TEMPORARY_DISK_INSUFFICIENT');
  assert.equal(report.requests, 5); assert.equal(JSON.stringify(report).includes(password), false);
});
test('mode, target and credential guards reject before network; errors never echo secrets', async () => {
  for (const changes of [{ MARAN_LIVE_CHECK_MODE: '' }, { MARAN_LIVE_CHECK_TARGET: 'https://unreviewed.invalid' }, { SMOKE_TEST_PASSWORD: '' }]) {
    const client = mock(); const report = await runCheck({ ...env, ...changes }, client.fetchImpl);
    assert.equal(report.success, false); assert.equal(client.calls.length, 0);
  }
  const client = mock({ networkError: true }), report = await runCheck(env, client.fetchImpl);
  assert.equal(report.error, 'NETWORK_OR_PROTOCOL_FAILURE'); assert.equal(JSON.stringify(report).includes(password), false);
});
