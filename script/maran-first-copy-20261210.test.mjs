import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstCopy } from './maran-first-copy-20261210.mjs';
import { BASE, EXPECTED } from './maran-offsite-live-check.mjs';

const password = 'invented-test-password', session = 'connect.sid=invented-test-session';
const env = { MARAN_CAPTURE_AUTHORIZATION: 'maran-single-copy-20261210', GITHUB_RUN_ATTEMPT: '1', SMOKE_TEST_PASSWORD: password };
const completed = { id: '11111111-1111-4111-8111-111111111111', state: 'stored_verified', componentsVerified: 3,
  startedAt: '2026-12-10T11:00:00.000Z', finishedAt: '2026-12-10T11:01:00.000Z', consistentAt: '2026-12-10T11:00:01.000Z', encryptedBytes: 1000 };
function mock({ revision = EXPECTED, prior = false, pending2FA = false, failReady = false, lostStart = false, failCapture = false,
  pollFailure = false, wrongLimit = false, remainPending = false } = {}) {
  let started = false; const calls = [];
  const fetchImpl = async (url, options) => {
    assert.equal(new URL(url).origin, BASE); assert.equal(options.redirect, 'error');
    const route = new URL(url).pathname; calls.push(options.method + ' ' + route);
    if (route === '/api/health') return Response.json({ status: 'ok', database: 'ok', revision });
    if (route === '/api/auth/login') {
      assert.equal(JSON.parse(options.body).password, password);
      return Response.json({ id: 'test-admin', role: 'admin', pending2FA, private: password }, { headers: { 'set-cookie': session + '; HttpOnly; Secure' } });
    }
    assert.equal(options.headers.cookie, session);
    if (route === '/api/auth/logout') return Response.json({ message: 'closed' });
    if (route === '/api/admin/backup/offsite') {
      if (started && pollFailure) throw Error(password);
      return Response.json({ available: true, configured: true, automatic: false, active: started && remainPending,
        last: started ? { ...completed, state: failCapture ? 'failed' : remainPending ? 'started' : 'stored_verified', error: failCapture ? password : undefined, private: password } : prior ? completed : null,
        attemptsToday: started || prior ? 1 : 0, limits: { total: wrongLimit ? 42 : 4 * 1024 ** 3, bucket: 5 * 1024 ** 3, durationMs: 600000 } });
    }
    if (route === '/api/admin/backup/offsite/check') return Response.json({ ok: !failReady, automatic: false, restorationVerified: false,
      serverVersion: 180006, estimatedBytes: 270000000, databaseBytes: 119000000, bucketBytes: 108, private: password });
    if (route === '/api/admin/backup/offsite/capture') {
      assert.deepEqual(JSON.parse(options.body), { confirmation: 'create-maran-copy' }); started = true;
      if (lostStart) throw Error(password);
      return Response.json({ accepted: true, automatic: false }, { status: 202 });
    }
    assert.fail('Unexpected route');
  };
  return { calls, fetchImpl, delay: async () => {} };
}
test('one authorized capture is observed and session closed; report contains metadata only', async () => {
  const transport = mock(), report = await firstCopy(env, transport);
  assert.equal(report.success, true); assert.equal(report.captureRequests, 1); assert.equal(report.automatic, false);
  assert.equal(report.restorationVerified, false); assert.equal(report.capture.componentsVerified, 3);
  assert.equal(transport.calls.filter(c => c === 'POST /api/admin/backup/offsite/capture').length, 1);
  for (const value of [password, session, 'private']) assert.equal(JSON.stringify(report).includes(value), false);
});
test('missing authorization or job rerun stops before network', async () => {
  for (const changes of [{ MARAN_CAPTURE_AUTHORIZATION: '' }, { GITHUB_RUN_ATTEMPT: '2' }]) {
    const transport = mock(), report = await firstCopy({ ...env, ...changes }, transport);
    assert.equal(report.captureRequests, 0); assert.equal(transport.calls.length, 0);
  }
});
test('wrong production revision stops before sending credentials', async () => {
  const transport = mock({ revision: 'wrong' }), report = await firstCopy(env, transport);
  assert.equal(report.captureRequests, 0); assert.deepEqual(transport.calls, ['GET /api/health']);
});
test('pending 2FA is respected; only the new session is closed', async () => {
  const report = await firstCopy(env, mock({ pending2FA: true }));
  assert.equal(report.error, 'AUTHENTICATION_NOT_CONFIRMED'); assert.equal(report.captureRequests, 0); assert.equal(report.logoutVerified, true);
});
test('prior attempt, failed readiness or changed limits prevents capture', async () => {
  for (const options of [{ prior: true }, { failReady: true }, { wrongLimit: true }]) {
    const transport = mock(options), report = await firstCopy(env, transport);
    assert.equal(report.captureRequests, 0); assert.equal(report.success, false); assert.equal(report.logoutVerified, true);
  }
});
test('a lost start response is resolved by journal reads without a second capture', async () => {
  const report = await firstCopy(env, mock({ lostStart: true }));
  assert.equal(report.startResponseUncertain, true); assert.equal(report.success, true); assert.equal(report.captureRequests, 1);
});
test('failed capture reports a fixed error; no replay or leaking server content', async () => {
  const report = await firstCopy(env, mock({ failCapture: true }));
  assert.equal(report.error, 'CAPTURE_FAILED_NO_RETRY'); assert.equal(report.capture.error, 'UNRECOGNIZED_BACKUP_ERROR');
  assert.equal(report.captureRequests, 1); assert.equal(JSON.stringify(report).includes(password), false);
});
test('lost monitoring stops with one capture and still logs out', async () => {
  const report = await firstCopy(env, mock({ pollFailure: true }));
  assert.equal(report.error, 'NETWORK_OR_PROTOCOL_FAILURE_NO_RETRY'); assert.equal(report.captureRequests, 1); assert.equal(report.logoutVerified, true);
});
test('bounded pending monitoring expires without another capture', async () => {
  const report = await firstCopy(env, mock({ remainPending: true }));
  assert.equal(report.error, 'MONITOR_EXPIRED_NO_RETRY'); assert.equal(report.captureRequests, 1); assert.ok(report.requests < 145);
});
