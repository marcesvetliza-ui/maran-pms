import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyReadback } from './maran-copy-readback-20261210.mjs';
import { TARGET } from '../server/maran-offsite/policy.mjs';

const env = { MARAN_COPY_READBACK_MODE: 'read-only', MARAN_R2_ACCESS_KEY_ID: 'a'.repeat(32), MARAN_R2_SECRET_ACCESS_KEY: 'b'.repeat(64) };
const run = '05b557d2-ec40-4c8a-a689-2ab656cec8c3', prefix = 'backups/2026-12-10/' + run + '/';
function fixture({ wrongRevision = false, wrongSize = false, unavailable = false } = {}) {
  const calls = [];
  const payload = { system: 'maran', project: TARGET.project, environment: TARGET.environment, service: TARGET.service,
    bucket: TARGET.bucket, run, revision: wrongRevision ? 'untrusted-private-detail' : 'a9a3c16a7147a5b99fd59da2d6d6dc396f39d38e',
    integrityVerified: true, automatic: false, restorationVerified: false, atomicDatabaseAndFiles: false,
    encryptedBytes: 14721036, consistentAt: '2026-12-10T12:05:23.845Z', databaseConsistentAt: '2026-12-10T12:05:23.846Z',
    filesStartedAt: '2026-12-10T12:05:23.845Z', filesFinishedAt: '2026-12-10T12:05:23.900Z', fileCount: 50, tableCount: 2,
    private: env.MARAN_R2_SECRET_ACCESS_KEY,
    components: [
      { component: 'database', objectKey: prefix + 'database.dump.enc', bytes: 14719036, sha256: 'f'.repeat(64) },
      { component: 'files', objectKey: prefix + 'files.tar.gz.enc', bytes: 1000, sha256: 'f'.repeat(64) },
      { component: 'recovery', objectKey: prefix + 'recovery.json.enc', bytes: 1000, sha256: 'f'.repeat(64) },
    ] };
  const body = Buffer.from(JSON.stringify({ version: 1, payload: Buffer.from(JSON.stringify(payload)).toString('base64'), hmac: 'e'.repeat(64) }));
  const fetchImpl = async (url, options) => {
    calls.push({ method: options.method, path: url.pathname });
    assert.equal(options.method, 'GET'); assert.equal(url.origin, TARGET.endpoint); assert.equal(options.redirect, 'error');
    if (unavailable) return new Response('untrusted-private-detail', { status: 500 });
    if (url.pathname.endsWith('/manifest.json')) {
      assert.equal(url.pathname, '/' + TARGET.bucket + '/' + prefix + 'manifest.json');
      return new Response(body);
    }
    assert.equal(url.pathname, '/' + TARGET.bucket); assert.equal(url.searchParams.get('list-type'), '2');
    return new Response(`<ListBucketResult><IsTruncated>false</IsTruncated>${[108,14719036,1000,1000,body.length+(wrongSize?1:0)].map(n=>`<Contents><Size>${n}</Size></Contents>`).join('')}</ListBucketResult>`);
  };
  return { fetchImpl, calls };
}
test('read-only list and exact manifest reconcile without receiving or echoing a master key', async () => {
  const f = fixture(), report = await verifyReadback(env, f.fetchImpl);
  assert.equal(report.success, true); assert.equal(report.requests, 2); assert.equal(report.writes, 0);
  assert.equal(report.bucketObjects, 5); assert.equal(report.manifestHmacVerifiedExternally, false);
  assert.equal(report.restorationVerified, false);
  for (const secret of [env.MARAN_R2_ACCESS_KEY_ID,env.MARAN_R2_SECRET_ACCESS_KEY,'untrusted-private-detail']) assert.equal(JSON.stringify(report).includes(secret), false);
});
test('mismatched revision or bucket sizes reject metadata without printing provider content', async () => {
  for (const options of [{ wrongRevision: true }, { wrongSize: true }]) {
    const f = fixture(options), report = await verifyReadback(env, f.fetchImpl);
    assert.equal(report.success, false); assert.equal(report.error, 'READBACK_NOT_CONFIRMED');
    assert.equal(JSON.stringify(report).includes('untrusted-private-detail'), false);
  }
});
test('mode and provider failures never create objects or trigger retries', async () => {
  const f = fixture(); assert.equal((await verifyReadback({}, f.fetchImpl)).error, 'READ_ONLY_MODE_REQUIRED'); assert.equal(f.calls.length, 0);
  const broken = fixture({ unavailable: true }), report = await verifyReadback(env, broken.fetchImpl);
  assert.equal(report.success, false); assert.equal(broken.calls.length, 1); assert.equal(report.writes, 0);
});
