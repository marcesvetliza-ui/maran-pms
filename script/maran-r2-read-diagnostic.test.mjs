import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diagnose } from './maran-r2-read-diagnostic.mjs';
const env = { MARAN_R2_DIAG_MODE: 'read-only', MARAN_R2_ACCESS_KEY_ID: 'a'.repeat(32), MARAN_R2_SECRET_ACCESS_KEY: 'b'.repeat(64) };
test('only authenticated bucket metadata is requested and no credential is exported', async () => {
  let calls = 0;
  const report = await diagnose(env, async (url, options) => {
    calls++; assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'error');
    return new Response('<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Size>108</Size></Contents></ListBucketResult>');
  });
  assert.equal(report.success, true); assert.equal(report.bucketBytes, 108); assert.equal(calls, 1); assert.equal(report.writes, 0);
  for (const value of [env.MARAN_R2_ACCESS_KEY_ID, env.MARAN_R2_SECRET_ACCESS_KEY]) assert.equal(JSON.stringify(report).includes(value), false);
});
test('provider diagnostic preserves only known codes, never its raw message or access key', async () => {
  const report = await diagnose(env, async () => new Response('<Error><Code>InvalidAccessKeyId</Code><Message>private-provider-message</Message><AWSAccessKeyId>'+env.MARAN_R2_ACCESS_KEY_ID+'</AWSAccessKeyId></Error>', { status: 403 }));
  assert.equal(report.success, false); assert.equal(report.httpStatus, 403); assert.equal(report.providerCode, 'InvalidAccessKeyId');
  assert.equal(JSON.stringify(report).includes('private-provider-message'), false);
  assert.equal(JSON.stringify(report).includes(env.MARAN_R2_ACCESS_KEY_ID), false);
});
test('unknown provider text and network errors cannot escape the report', async () => {
  const report = await diagnose(env, async () => new Response('<Error><Code>privatecredentialtext</Code></Error>', { status: 403 }));
  assert.equal(report.providerCode, 'OTHER_R2_ERROR'); assert.equal(JSON.stringify(report).includes('privatecredentialtext'), false);
  const failed = await diagnose(env, async () => { throw Error(env.MARAN_R2_SECRET_ACCESS_KEY); });
  assert.equal(failed.error, 'R2_READ_NOT_CONFIRMED'); assert.equal(JSON.stringify(failed).includes(env.MARAN_R2_SECRET_ACCESS_KEY), false);
});
test('mode and credential guards stop before any network request', async () => {
  let calls = 0; const fetchImpl = async () => { calls++; throw Error('unexpected'); };
  await diagnose({}, fetchImpl); await diagnose({ MARAN_R2_DIAG_MODE: 'read-only' }, fetchImpl);
  assert.equal(calls, 0);
});
