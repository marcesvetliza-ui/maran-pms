import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PROTECTION_PREFIX, runProtectionTrial } from './maran-r2-protection.mjs';
import { TARGET } from './maran-r2-connection.mjs';

const env = { MARAN_R2_CONNECTION_TEST: 'synthetic-only', MARAN_R2_PROTECTION_TEST: 'synthetic-lock-check',
  MARAN_R2_ACCESS_KEY_ID: 'f'.repeat(32), MARAN_R2_SECRET_ACCESS_KEY: 'e'.repeat(64) };
const id = 'f608769d-a9f7-4f75-a8cf-b594a0887d83';
const options = (fetchImpl) => ({ fetchImpl, now: () => new Date('2026-12-09T20:00:00.000Z'), newId: () => id });
const xml = (code) => `<Error><Code>${code}</Code></Error>`;

function remote({ locked = true, uploadStatus = 200, deniedInstead = false, fakeCode, corrupt = false, oversized = false } = {}) {
  let stored;
  const calls = [];
  const fetchImpl = async (url, request) => {
    assert.equal(url.origin, TARGET.endpoint);
    assert.equal(url.pathname, `/${TARGET.bucket}/${PROTECTION_PREFIX}${id}.bin`);
    assert.equal(request.redirect, 'error');
    calls.push({ method: request.method, headers: request.headers });
    if (request.method === 'PUT' && !stored) {
      assert.equal(request.headers['if-none-match'], '*');
      assert.ok(request.body.length < 1024);
      if (uploadStatus === 200) stored = Buffer.from(request.body);
      return new Response(null, { status: uploadStatus });
    }
    if (request.method === 'PUT' || request.method === 'DELETE') {
      assert.equal(request.headers['if-none-match'], undefined);
      if (deniedInstead) return new Response(xml('AccessDenied'), { status: 403 });
      if (locked) return new Response(xml(fakeCode ?? 'ObjectLockedByBucketPolicy'), { status: 409 });
      if (request.method === 'PUT') { stored = Buffer.from(request.body); return new Response(null, { status: 200 }); }
      stored = undefined; return new Response(null, { status: 204 });
    }
    if (!stored) return new Response(xml('NoSuchKey'), { status: 404 });
    const body = Buffer.from(stored);
    if (corrupt) body[40] ^= 1;
    return new Response(oversized ? Buffer.alloc(1025) : body, { status: 200 });
  };
  return { calls, fetchImpl };
}

test('requires exact policy errors for both mutations and preserved original content', async () => {
  const r = remote();
  const report = await runProtectionTrial(env, options(r.fetchImpl));
  assert.equal(report.success, true);
  assert.equal(report.markerState, 'present-original');
  assert.equal(report.requests, 4);
  assert.deepEqual(r.calls.map((x) => x.method), ['PUT', 'PUT', 'DELETE', 'GET']);
  assert.equal(report.configuredDurationIndependentlyRead, false);
  assert.equal(report.operationalDataUsed, false);
  assert.ok(!JSON.stringify(report).includes(env.MARAN_R2_SECRET_ACCESS_KEY));
});

test('a missing rule fails and only the invented object is changed or removed', async () => {
  const r = remote({ locked: false });
  const report = await runProtectionTrial(env, options(r.fetchImpl));
  assert.equal(report.success, false);
  assert.equal(report.overwriteBlockedByBucketPolicy, false);
  assert.equal(report.deleteBlockedByBucketPolicy, false);
  assert.equal(report.markerState, 'absent');
  assert.equal(r.calls.length, 4);
});

test('credential denial is not accepted as evidence of retention', async () => {
  const r = remote({ deniedInstead: true });
  const report = await runProtectionTrial(env, options(r.fetchImpl));
  assert.equal(report.success, false);
  assert.equal(report.originalContentPreserved, true);
  assert.equal(report.overwriteBlockedByBucketPolicy, false);
  assert.equal(report.observations.delete.httpStatus, 403);
});

test('generic 409 or a conditional-write error cannot pass the protection check', async () => {
  for (const fakeCode of ['PreconditionFailed', 'OtherConflict']) {
    const report = await runProtectionTrial(env, options(remote({ fakeCode }).fetchImpl));
    assert.equal(report.success, false);
    assert.equal(report.deleteBlockedByBucketPolicy, false);
  }
});

test('rejected initial uploads never trigger overwrite or deletion', async () => {
  for (const uploadStatus of [403, 409, 412, 429, 500]) {
    const r = remote({ uploadStatus });
    const report = await runProtectionTrial(env, options(r.fetchImpl));
    assert.equal(report.success, false);
    assert.equal(report.requests, 1);
    assert.equal(r.calls.length, 1);
    assert.equal(report.markerState, 'not-created');
  }
});

test('unsafe mode, credentials, endpoint, bucket or key are rejected before networking', async () => {
  const invalid = [{ ...env, MARAN_R2_PROTECTION_TEST: '' }, { ...env, MARAN_R2_SECRET_ACCESS_KEY: '' },
    { ...env, MARAN_R2_ENDPOINT: 'https://untrusted.invalid' }, { ...env, MARAN_R2_BUCKET: 'other-hotel' }];
  for (const config of invalid) {
    const r = remote();
    const report = await runProtectionTrial(config, options(r.fetchImpl));
    assert.equal(report.success, false);
    assert.equal(r.calls.length, 0);
  }
  const r = remote();
  const report = await runProtectionTrial(env, { ...options(r.fetchImpl), newId: () => '../../operational-backup' });
  assert.equal(report.success, false);
  assert.equal(r.calls.length, 0);
});

test('matching status codes do not mask corruption or excessive downloads', async () => {
  for (const failure of [{ corrupt: true }, { oversized: true }]) {
    const r = remote(failure);
    const report = await runProtectionTrial(env, options(r.fetchImpl));
    assert.equal(report.success, false);
    assert.equal(report.originalContentPreserved, false);
    assert.equal(report.requests, 4);
  }
});

test('provider errors cannot inject credential values into the report', async () => {
  const r = remote({ fakeCode: env.MARAN_R2_SECRET_ACCESS_KEY });
  const report = await runProtectionTrial(env, options(r.fetchImpl));
  assert.equal(report.success, false);
  assert.ok(!JSON.stringify(report).includes(env.MARAN_R2_SECRET_ACCESS_KEY));
});

test('network errors are sanitized and do not lead to retries or broader mutations', async () => {
  let calls = 0;
  const report = await runProtectionTrial(env, options(async () => { calls++; throw Error(env.MARAN_R2_SECRET_ACCESS_KEY); }));
  assert.equal(calls, 1);
  assert.equal(report.error.code, 'NETWORK_OR_TIMEOUT');
  assert.ok(!JSON.stringify(report).includes(env.MARAN_R2_SECRET_ACCESS_KEY));
});
