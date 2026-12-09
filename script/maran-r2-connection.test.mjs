import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readTrialConfig, runTrial, TARGET } from './maran-r2-connection.mjs';

const env = {
  MARAN_R2_CONNECTION_TEST: 'synthetic-only',
  MARAN_R2_ACCESS_KEY_ID: 'f'.repeat(32),
  MARAN_R2_SECRET_ACCESS_KEY: 'e'.repeat(64),
};
const id = 'e64174eb-48ce-46c4-82a8-1ea1a34c0746';
const now = () => new Date('2026-12-09T18:00:00.000Z');
const options = (fetchImpl) => ({ fetchImpl, now, newId: () => id });

function remote({ uploadStatus = 200, getStatus = 200, deleteStatus = 204, alter, deleteVisible = false } = {}) {
  let stored, key;
  const calls = [];
  const fetchImpl = async (url, request) => {
    calls.push({ url: String(url), method: request.method, headers: request.headers, redirect: request.redirect });
    assert.equal(url.origin, TARGET.endpoint);
    assert.equal(url.pathname, `/${TARGET.bucket}/${TARGET.prefix}${id}.bin`);
    assert.equal(request.redirect, 'error');
    assert.match(request.headers.authorization, /^AWS4-HMAC-SHA256 Credential=f{32}\/20261209\/auto\/s3\/aws4_request, SignedHeaders=/);
    if (request.method === 'PUT') {
      key = String(url);
      stored = Buffer.from(request.body);
      assert.equal(request.headers['if-none-match'], '*');
      assert.equal(request.headers['x-amz-content-sha256'], createHash('sha256').update(stored).digest('hex'));
      assert.ok(stored.length < 1024);
      assert.ok(!stored.includes(Buffer.from('connectivity only')));
      return new Response(null, { status: uploadStatus });
    }
    if (request.method === 'DELETE') {
      assert.equal(String(url), key);
      if (deleteStatus === 204 && !deleteVisible) stored = undefined;
      return new Response(null, { status: deleteStatus });
    }
    if (!stored) return new Response('not found', { status: 404 });
    return new Response(alter ? alter(Buffer.from(stored)) : stored, { status: getStatus });
  };
  return { calls, fetchImpl };
}

test('performs bounded encrypted PUT/GET and deletes only its verified trial object', async () => {
  const r = remote();
  const result = await runTrial(env, options(r.fetchImpl));
  assert.equal(result.success, true);
  assert.equal(result.requests, 4);
  assert.equal(result.cleanupVerified, true);
  assert.deepEqual(r.calls.map((c) => c.method), ['PUT', 'GET', 'DELETE', 'GET']);
  assert.equal(result.operationalDataUsed, false);
  assert.equal(result.databaseAccessed, false);
  assert.ok(!JSON.stringify(result).includes(env.MARAN_R2_ACCESS_KEY_ID));
  assert.ok(!JSON.stringify(result).includes(env.MARAN_R2_SECRET_ACCESS_KEY));
});

test('requires explicit synthetic mode and valid dedicated secrets before networking', async () => {
  for (const invalid of [{}, { ...env, MARAN_R2_CONNECTION_TEST: 'true' },
    { ...env, MARAN_R2_ACCESS_KEY_ID: '' }, { ...env, MARAN_R2_SECRET_ACCESS_KEY: 'x\nsecret' }]) {
    let calls = 0;
    const result = await runTrial(invalid, options(async () => { calls++; throw Error('must not connect'); }));
    assert.equal(result.success, false);
    assert.equal(result.requests, 0);
    assert.equal(calls, 0);
  }
});

test('rejects endpoint and bucket redirection before exposing any credential', () => {
  for (const name of ['MARAN_R2_ENDPOINT', 'AWS_ENDPOINT_URL', 'AWS_ENDPOINT_URL_S3']) {
    assert.throws(() => readTrialConfig({ ...env, [name]: 'https://untrusted.invalid' }));
  }
  assert.throws(() => readTrialConfig({ ...env, MARAN_R2_BUCKET: 'other-hotel' }));
});

test('invalid object IDs cannot turn cleanup into a different key or prefix', async () => {
  for (const newId of [() => '../../backup', () => id + '/another.bin', () => 'not-a-uuid']) {
    const r = remote();
    const result = await runTrial(env, { ...options(r.fetchImpl), newId });
    assert.equal(result.success, false);
    assert.equal(result.requests, 0);
    assert.equal(r.calls.length, 0);
  }
});

test('a rejected or preexisting object is never downloaded or deleted', async () => {
  for (const uploadStatus of [403, 412, 429, 500]) {
    const r = remote({ uploadStatus });
    const result = await runTrial(env, options(r.fetchImpl));
    assert.equal(result.success, false);
    assert.equal(result.error.httpStatus, uploadStatus);
    assert.deepEqual(r.calls.map((c) => c.method), ['PUT']);
  }
});

test('download corruption fails validation and cleans only the newly created synthetic object', async () => {
  const r = remote({ alter: (body) => { body[40] ^= 1; return body; } });
  const result = await runTrial(env, options(r.fetchImpl));
  assert.equal(result.success, false);
  assert.equal(result.error.code, 'CONTENT_MISMATCH');
  assert.equal(result.checksumVerified, false);
  assert.equal(result.cleanupVerified, true);
  assert.equal(r.calls.length, 4);
});

test('oversized downloads are stopped within the explicit memory bound', async () => {
  const r = remote({ alter: () => Buffer.alloc(1025) });
  const result = await runTrial(env, options(r.fetchImpl));
  assert.equal(result.success, false);
  assert.equal(result.error.code, 'DOWNLOAD_LIMIT_EXCEEDED');
  assert.equal(result.cleanupVerified, true);
});

test('GET denial cannot be mistaken for an integrity check', async () => {
  const r = remote({ getStatus: 403 });
  const result = await runTrial(env, options(r.fetchImpl));
  assert.equal(result.success, false);
  assert.equal(result.downloaded, false);
  assert.equal(result.error.httpStatus, 403);
  assert.equal(result.cleanupVerified, true);
});

test('locked cleanup is reported and never retried or broadened', async () => {
  const r = remote({ deleteStatus: 409 });
  const result = await runTrial(env, options(r.fetchImpl));
  assert.equal(result.success, false);
  assert.equal(result.checksumVerified, true);
  assert.equal(result.cleanupVerified, false);
  assert.equal(result.cleanupError.httpStatus, 409);
  assert.equal(r.calls.length, 3);
});

test('DELETE success alone does not prove the object is gone', async () => {
  const r = remote({ deleteVisible: true });
  const result = await runTrial(env, options(r.fetchImpl));
  assert.equal(result.success, false);
  assert.equal(result.cleanupVerified, false);
  assert.equal(result.cleanupError.stage, 'cleanup-verification');
  assert.equal(r.calls.length, 4);
});

test('network failures are sanitized, have no retry and never delete an uncertain upload', async () => {
  let calls = 0;
  const result = await runTrial(env, options(async () => {
    calls++;
    throw new Error(`secret ${env.MARAN_R2_SECRET_ACCESS_KEY} request authorization leaked`);
  }));
  assert.equal(calls, 1);
  assert.equal(result.error.code, 'NETWORK_OR_TIMEOUT');
  assert.ok(!JSON.stringify(result).includes(env.MARAN_R2_SECRET_ACCESS_KEY));
  assert.ok(!JSON.stringify(result).includes('authorization leaked'));
});
