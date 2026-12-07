import test from 'node:test';
import assert from 'node:assert/strict';
import { checkConnection, curlRequest, ENDPOINT, MODEL, SECRET_NAME } from './check-xenia-openai-connection.mjs';

const key = 'synthetic-test-credential-not-a-real-key';

test('missing credential never calls the provider or uses another variable', async () => {
  let calls = 0;
  const result = await checkConnection({ request() { calls++; } });
  assert.equal(result.status, 'not_configured');
  assert.equal(calls, 0);
  assert.equal(result.modelGenerations, 0);
});

test('metadata access does not claim inference or credit coverage', async () => {
  let calls = 0;
  const result = await checkConnection({ key, request(received) {
    calls++; assert.equal(received, key);
    return { status: 200, body: { object: 'model', id: MODEL } };
  } });
  assert.equal(result.status, 'authenticated_model_metadata_visible');
  assert.equal(result.inferenceVerified, false);
  assert.equal(result.subscriptionCreditCoverageVerified, false);
  assert.equal(result.modelGenerations, 0);
  assert.equal(calls, 1);
});

test('wrong model metadata is rejected', async () => {
  const result = await checkConnection({ key, request: () => ({ status: 200, body: { object: 'model', id: 'another-model' } }) });
  assert.equal(result.status, 'not_verified');
});

test('provider error bodies are not exposed and no retry occurs', async () => {
  for (const status of [301, 401, 403, 404, 429, 500]) {
    let calls = 0;
    const result = await checkConnection({ key, request: () => {
      calls++; return { status, body: { error: `Bearer ${key}` } };
    } });
    assert.equal(result.status, 'not_verified');
    assert.equal(result.httpStatus, status);
    assert.equal(calls, 1);
    assert.ok(!JSON.stringify(result).includes(key));
  }
});

test('transport exceptions cannot print credentials', async () => {
  const result = await checkConnection({ key, request() { throw Error(`Credential ${key}`); } });
  assert.equal(result.status, 'connection_failed');
  assert.ok(!JSON.stringify(result).includes(key));
});

test('invalid header characters are rejected before any request', async () => {
  for (const invalid of [key + '\nurl = "https://example.invalid"', ' ' + key, key + '\t']) {
    let calls = 0;
    const result = await checkConnection({ key: invalid, request() { calls++; } });
    assert.equal(result.status, 'invalid_credential_format');
    assert.equal(calls, 0);
  }
});

test('curl uses fixed HTTPS GET, stdin credential and no redirect or retry flags', () => {
  let calls = 0;
  const result = curlRequest(key, (command, args, options) => {
    calls++; assert.equal(command, 'curl');
    assert.equal(args[0], '--disable');
    assert.equal(args[args.indexOf('--url') + 1], ENDPOINT);
    assert.equal(args[args.indexOf('--request') + 1], 'GET');
    assert.equal(args[args.indexOf('--proto') + 1], '=https');
    assert.equal(args[args.indexOf('--config') + 1], '-');
    assert.ok(args.every(arg => !arg.includes(key)));
    assert.ok(!args.some(arg => ['-L', '--location', '--retry', '--data'].includes(arg)));
    assert.equal(options.input, `header = ${JSON.stringify('Authorization: Bearer ' + key)}\n`);
    assert.equal(options.env[SECRET_NAME], undefined);
    assert.equal(options.env.HTTPS_PROXY, process.env.HTTPS_PROXY);
    return { status: 0, stdout: JSON.stringify({ object: 'model', id: MODEL }) + '\n200' };
  });
  assert.equal(result.status, 200); assert.equal(calls, 1);
});

test('curl connection failures are not treated as metadata success', () => {
  assert.throws(() => curlRequest(key, () => ({ status: 28, stderr: key, stdout: '' })), /^Error: connection_failed$/);
  assert.throws(() => curlRequest(key, () => ({ status: 0, stdout: 'unframed response' })), /^Error: protocol$/);
});
