import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { admission, requestBody, verifyPricing, validatePreparation, context, reserveOnce,
  generateOnce, http, LIMIT_MICROS, MAX_OUTPUT, MODEL, SECRET, REPOSITORY, BRANCH,
  PERMIT_REF, RESPONSE_URL } from './xenia-first-response-lab.mjs';

const key = 'synthetic-test-credential-0123456789';
const now = Date.parse('2026-12-08T15:00:00Z');
const ctx = { runId: '123456', commit: 'a'.repeat(40) };
// The Standard/short row was read from the official page on 2026-12-08.
const html = '<p>Prices per 1M tokens.</p><h3>Standard</h3><p>Prompt caching</p>' +
  '<table><tr><th>Model</th> <th>Input</th> <th>Output</th> <th>Cached input</th> <th>30m write</th> <th>12h write</th></tr>' +
  '<tr><td>gpt-6.2-sol</td> <td>$2.00</td> <td>$10.00</td> <td>$0.10</td> <td>$2.50</td> <td>$5.00</td></tr></table>' +
  '<h3>Batch</h3><p>gpt-6.2-sol $1.00 $5.00 $0.05 $1.25 $2.50</p>';
const prepared = () => ({ ...ctx, plan: admission(), pricing: verifyPricing(html, now) });
const permit = () => ({ ...ctx, ref: PERMIT_REF, tagSha: 'b'.repeat(40),
  payloadSha256: admission().payloadSha256, reservedMicros: LIMIT_MICROS });
const completed = () => ({ status: 200, body: { id: 'resp_synthetic', object: 'response', model: MODEL,
  status: 'completed', service_tier: 'default',
  usage: { input_tokens: 400, output_tokens: 200, total_tokens: 600,
    input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 30 } },
  output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Deberías contar $61.000; la diferencia sería $0.' }] }] } });
const run = options => generateOnce({ prepared: prepared(), permit: permit(), key, now,
  claim: async () => {}, send: async () => completed(), ...options });

test('the fixed single request fits the total budget even with the highest cache-write rate', () => {
  const p = admission(), b = requestBody();
  assert.equal(p.maxRequests, 1); assert.equal(p.limitMicros, 50_000);
  assert.ok(p.calculatedMaximumMicros < p.limitMicros);
  assert.throws(() => admission(p.calculatedMaximumMicros - 1), /presupuesto/);
  assert.equal(b.max_output_tokens, MAX_OUTPUT);
  assert.deepEqual(b.tools, []); assert.equal(b.store, false);
  assert.equal(b.service_tier, 'default'); assert.equal(b.stream, false);
});

test('only the reviewed Standard short-context pricing is admitted', () => {
  assert.equal(verifyPricing(html, now).usdPerMillion.cacheWrite12h, 5);
  assert.throws(() => verifyPricing(html.replace('$10.00', '$20.00'), now), /tarifa/);
  assert.throws(() => verifyPricing(html.replace('Standard', 'Batch'), now), /tarifa/);
  assert.throws(() => verifyPricing('Access denied', now), /tarifas/);
});

test('the actual public pricing excerpt is read as Standard rather than Batch or Fast', () => {
  const actual = readFileSync(new URL('./fixtures/xenia-openai-pricing-20261208.txt', import.meta.url), 'utf8');
  assert.equal(verifyPricing(actual, now).usdPerMillion.output, 10);
  assert.throws(() => verifyPricing(actual.replace('gpt-6.2-sol $2.00 $10.00', 'gpt-6.2-sol $4.00 $20.00'), now), /tarifa/);
});

test('only an initial manual run on the owned lab branch can spend', () => {
  const env = { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: REPOSITORY, GITHUB_REF_NAME: BRANCH,
    GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_ACTOR: 'marcesvetliza-ui', GITHUB_RUN_ATTEMPT: '1',
    GITHUB_RUN_ID: ctx.runId, GITHUB_SHA: ctx.commit };
  assert.deepEqual(context(env), ctx);
  for (const change of [{ GITHUB_RUN_ATTEMPT: '2' }, { GITHUB_EVENT_NAME: 'push' },
    { GITHUB_REPOSITORY: 'fork/maran-pms' }, { GITHUB_ACTOR: 'other' }, { GITHUB_REF_NAME: 'main' }])
    assert.throws(() => context({ ...env, ...change }), /manual/);
});

test('stale pricing, another run, and changed budget cannot reuse a preparation', () => {
  validatePreparation(prepared(), ctx, now);
  assert.throws(() => validatePreparation(prepared(), ctx, now + 16 * 60_000), /venció/);
  assert.throws(() => validatePreparation(prepared(), { ...ctx, runId: 'other' }, now), /preparación/);
  const p = prepared(); p.plan.limitMicros *= 10;
  assert.throws(() => validatePreparation(p, ctx, now), /plan/);
});

test('atomic persistent reservation allows only one concurrent or later claimant', async () => {
  let exists = false;
  const calls = [];
  const send = async r => {
    calls.push(r);
    if (r.url.endsWith('/git/tags')) return { status: 201, body: { sha: 'b'.repeat(40) } };
    if (exists) return { status: 422, body: {} };
    exists = true; return { status: 201, body: { ref: PERMIT_REF, object: { sha: 'b'.repeat(40) } } };
  };
  const results = await Promise.allSettled([reserveOnce(prepared(), key, send), reserveOnce(prepared(), key, send)]);
  assert.equal(results.filter(x => x.status === 'fulfilled').length, 1);
  await assert.rejects(reserveOnce(prepared(), key, send), /reservado/);
  assert.ok(calls.every(r => r.method === 'POST' && r.url.startsWith('https://api.github.com/')));
  assert.ok(!calls.some(r => r.url === RESPONSE_URL));
});

test('an unavailable or malformed reservation never grants a permit', async () => {
  await assert.rejects(reserveOnce(prepared(), key, async () => ({ status: 500, body: { secret: key } })), /reserva/);
  await assert.rejects(reserveOnce(prepared(), key, async () => ({ status: 201, body: {} })), /reserva/);
});

test('one completed response records usage without claiming exact billing or credit coverage', async () => {
  let requests = 0;
  const r = await run({ send: async x => {
    requests++; assert.equal(x.url, RESPONSE_URL); assert.equal(x.method, 'POST');
    assert.deepEqual(x.body, requestBody()); return completed();
  } });
  assert.equal(requests, 1); assert.equal(r.status, 'completed'); assert.match(r.answer, /61.000/);
  assert.equal(r.usage.totalTokens, 600); assert.equal(r.usage.estimatedTokenCostUsd.maximum, 0.004);
  assert.equal(r.usage.supplierBilledUsdVerified, false); assert.equal(r.creditCoverageVerified, false);
  assert.equal(r.furtherRequestsBlocked, true);
});

test('a known incomplete response retains its consumption but never publishes partial text or retries', async () => {
  let requests = 0;
  const r = await run({ send: async () => { requests++; const x = completed(); x.body.status = 'incomplete'; return x; } });
  assert.equal(requests, 1); assert.equal(r.status, 'response_not_completed');
  assert.equal(r.usage.outputTokens, 200); assert.equal(r.answer, null);
});

test('connection failure retains the full reservation and never calls twice or logs the raw error', async () => {
  let requests = 0;
  const r = await run({ send: async () => { requests++; throw Error(key); } });
  assert.equal(requests, 1); assert.equal(r.status, 'usage_unknown'); assert.equal(r.usage, null);
  assert.equal(r.budgetUsd, 0.05); assert.equal(r.answer, null); assert.ok(!JSON.stringify(r).includes(key));
});

test('missing, inconsistent, or above-limit usage is not interpreted as zero cost', async () => {
  for (const change of [x => { delete x.usage; }, x => { x.usage.output_tokens = MAX_OUTPUT + 1; },
    x => { x.usage.total_tokens = 1; }, x => { x.usage.input_tokens = -1; }]) {
    const x = completed(); change(x.body);
    const r = await run({ send: async () => x });
    assert.equal(r.status, 'usage_unknown'); assert.equal(r.usage, null); assert.equal(r.answer, null);
  }
});

test('wrong model, premium processing, or tool output is not accepted as the intended answer', async () => {
  for (const change of [x => { x.model = 'gpt-6.2-astra'; }, x => { x.service_tier = 'priority'; },
    x => { x.output = [{ type: 'function_call', name: 'close_cash' }]; }]) {
    const x = completed(); change(x.body);
    const r = await run({ send: async () => x });
    assert.notEqual(r.status, 'completed'); assert.equal(r.answer, null); assert.ok(r.usage);
  }
});

test('provider error bodies and echoed secrets cannot enter the published result', async () => {
  const x = completed(); x.status = 403; x.body.error = { message: key };
  const r = await run({ send: async () => x });
  assert.ok(!JSON.stringify(r).includes(key));
  const y = completed(); y.body.output[0].content[0].text = key;
  const rr = await run({ send: async () => y });
  assert.equal(rr.status, 'answer_not_publishable'); assert.ok(!JSON.stringify(rr).includes(key));
  const z = completed(); z.body.id = 'resp_' + key;
  const rz = await run({ send: async () => z });
  assert.ok(!JSON.stringify(rz).includes(key)); assert.equal(rz.providerResponseId, null);
});

test('malformed output never turns known consumption into zero or exposes raw provider data', async () => {
  const x = completed(); x.body.output = [null];
  const r = await run({ send: async () => x });
  assert.equal(r.status, 'unexpected_output'); assert.equal(r.usage.outputTokens, 200);
  assert.equal(r.answer, null); assert.equal(r.modelRequestsAttempted, 1);
});

test('missing permit or a consumed local claim stops before sending', async () => {
  let requests = 0;
  const send = async () => { requests++; return completed(); };
  await assert.rejects(run({ permit: null, send }), /reserva/);
  await assert.rejects(run({ send, claim: async () => { throw Error('EEXIST'); } }), /EEXIST/);
  assert.equal(requests, 0);
});

test('curl keeps keys out of argv and child environment, uses fixed request, and cannot retry or redirect', () => {
  let seen;
  const r = http({ url: RESPONSE_URL, method: 'POST', key, body: requestBody() }, (cmd, args, opts) => {
    seen = { cmd, args, opts }; return { status: 0, stdout: '{"status":"incomplete"}\n200' };
  });
  assert.equal(r.status, 200); assert.equal(seen.cmd, 'curl');
  assert.equal(seen.args[0], '--disable'); assert.ok(!JSON.stringify(seen.args).includes(key));
  assert.ok(!seen.args.includes('--retry')); assert.ok(!seen.args.includes('--location'));
  assert.equal(seen.opts.env[SECRET], undefined); assert.equal(seen.opts.env.GITHUB_TOKEN, undefined);
  assert.ok(seen.opts.input.includes(key)); assert.ok(seen.opts.input.includes('data ='));
  assert.equal(seen.opts.env.HTTPS_PROXY, process.env.HTTPS_PROXY);
  assert.throws(() => http({ url: RESPONSE_URL, key: key + '\nInjected: secret' }, () => { throw Error('must not run'); }), /credencial/);
});
