/** One synthetic Responses request. No PMS access; no automatic retry. */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const REPOSITORY = 'marcesvetliza-ui/maran-pms';
export const BRANCH = 'lab/xenia-openai-first-response-20261208';
export const MODEL = 'gpt-6.2-sol';
export const SECRET = 'XENIA_LAB_OPENAI_API_KEY';
export const PERMIT_REF = 'refs/tags/xenia-lab-first-response-20261208-once';
export const PRICING_URL = 'https://developers.openai.com/api/docs/pricing';
export const RESPONSE_URL = 'https://api.openai.com/v1/responses';
export const LIMIT_MICROS = 50_000; // US$0.05 total for this single-use experiment.
export const MAX_OUTPUT = 1200; // Includes reasoning tokens.
const DIRECTORY = '.xenia-first-response';
const githubBase = `https://api.github.com/repos/${REPOSITORY}`;
const hash = value => createHash('sha256').update(value).digest('hex');
const usd = micros => Number((micros / 1e6).toFixed(8));
const credential = key => typeof key === 'string' && key.length >= 16 && key.length <= 8192 && /^[!-~]+$/.test(key);
const safeError = message => Object.assign(Error(message), { safeMessage: message });

export function requestBody() {
  return {
    model: MODEL, service_tier: 'default', store: false, stream: false,
    reasoning: { effort: 'low' }, text: { verbosity: 'low' },
    max_output_tokens: MAX_OUTPUT, tools: [],
    instructions: 'Sos un asistente de soporte de Xenia. Respondé en español de Argentina, breve y claro. Este caso es ficticio. Sólo explicás: no tenés acceso al PMS ni podés ejecutar operaciones. No inventes botones ni rutas de pantalla. No afirmes haber cerrado Caja o cobrado.',
    input: 'Prueba ficticia: abrí Caja con $10.000. Registré un cobro de alojamiento de $50.000 y un consumo de $1.000, ambos en efectivo. No hubo egresos ni otros movimientos. ¿Cuánto efectivo debería contar al cierre, cómo calculo la diferencia si cuento ese importe y qué debo revisar antes de cerrar? No realices ninguna operación.',
  };
}

export function admission(limitMicros = LIMIT_MICROS) {
  const body = requestBody(), serialized = JSON.stringify(body);
  // Fixed text only. UTF-8 bytes plus 2048 framing tokens is a conservative
  // admission bound, not a claim to know the provider's tokenizer count.
  const inputBound = Buffer.byteLength(serialized, 'utf8') + 2048;
  const worstMicros = inputBound * 5 + MAX_OUTPUT * 10;
  if (Buffer.byteLength(serialized) > 2048 || inputBound >= 272_000 || worstMicros > limitMicros)
    throw safeError('El presupuesto no permite la llamada.');
  return { experiment: 'xenia-first-response-20261208', model: MODEL,
    limitMicros, maxRequests: 1, maxOutputTokens: MAX_OUTPUT, inputBound,
    calculatedMaximumMicros: worstMicros, payloadSha256: hash(serialized) };
}

export function verifyPricing(html, now = Date.now()) {
  const plain = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/\s+/g, ' ');
  const row = /gpt-6\.2-sol\s+\$([\d.]+)\s+\$([\d.]+)\s+\$([\d.]+)\s+\$([\d.]+)\s+\$([\d.]+)/.exec(plain);
  if (!row) throw safeError('No se pudo comprobar la tabla de tarifas; no se llama al modelo.');
  const before = plain.slice(0, row.index);
  const values = row.slice(1).map(Number);
  if (before.lastIndexOf('Standard') <= before.lastIndexOf('Batch') ||
      !before.slice(-500).includes('Model Input Output Cached input 30m write 12h write') ||
      JSON.stringify(values) !== JSON.stringify([2, 10, 0.1, 2.5, 5]))
    throw safeError('Cambió la tarifa o su formato; se requiere revisión antes de gastar.');
  return { source: PRICING_URL, checkedAt: new Date(now).toISOString(), sha256: hash(html),
    usdPerMillion: { input: 2, output: 10, cacheRead: 0.1, cacheWrite30m: 2.5, cacheWrite12h: 5 } };
}

/** Curl receives credentials and JSON only through stdin, never argv/files/logs. */
export function http({ url, method = 'GET', key, body }, spawn = spawnSync) {
  const env = { ...process.env };
  delete env[SECRET]; delete env.GITHUB_TOKEN; delete env.GH_TOKEN;
  let config = 'header = "Accept: application/json"\n';
  if (key) {
    if (!credential(key)) throw safeError('Formato de credencial inválido.');
    config += `header = ${JSON.stringify('Authorization: Bearer ' + key)}\n`;
  }
  if (body !== undefined) config += `header = "Content-Type: application/json"\ndata = ${JSON.stringify(JSON.stringify(body))}\n`;
  const r = spawn('curl', ['--disable', '--silent', '--show-error', '--proto', '=https',
    '--max-time', '65', '--request', method, '--url', url, '--config', '-', '--write-out', '\n%{http_code}'],
  { input: config, env, encoding: 'utf8', timeout: 70_000, maxBuffer: 2_000_000, stdio: ['pipe', 'pipe', 'pipe'] });
  if (r.error || r.status !== 0) throw safeError('La conexión no terminó de forma verificable.');
  const raw = r.stdout || '', at = raw.lastIndexOf('\n'), status = Number(raw.slice(at + 1));
  if (at < 0 || !Number.isInteger(status) || status < 100 || status > 599)
    throw safeError('Respuesta de transporte inválida.');
  const text = raw.slice(0, at);
  let parsed; try { parsed = JSON.parse(text); } catch {}
  return { status, body: parsed, text };
}

export function context(env) {
  if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_REPOSITORY !== REPOSITORY ||
      env.GITHUB_REF_NAME !== BRANCH || env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
      env.GITHUB_ACTOR !== 'marcesvetliza-ui' || env.GITHUB_RUN_ATTEMPT !== '1' ||
      !/^\d+$/.test(env.GITHUB_RUN_ID || '') || !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA || ''))
    throw safeError('Sólo se admite la primera ejecución manual del laboratorio por su titular.');
  return { runId: env.GITHUB_RUN_ID, commit: env.GITHUB_SHA };
}

export function validatePreparation(prepared, ctx, now = Date.now()) {
  const current = admission();
  for (const field of Object.keys(current)) if (current[field] !== prepared?.plan?.[field])
    throw safeError('El plan de la llamada cambió.');
  if (prepared?.runId !== ctx.runId || prepared?.commit !== ctx.commit ||
      prepared?.pricing?.source !== PRICING_URL || !/^[a-f0-9]{64}$/.test(prepared?.pricing?.sha256 || '') ||
      JSON.stringify(prepared?.pricing?.usdPerMillion) !== JSON.stringify({ input: 2, output: 10, cacheRead: 0.1, cacheWrite30m: 2.5, cacheWrite12h: 5 }))
    throw safeError('No coincide la preparación de esta ejecución.');
  const age = now - Date.parse(prepared.pricing.checkedAt);
  if (!Number.isFinite(age) || age < -30_000 || age > 15 * 60_000)
    throw safeError('La comprobación de tarifa venció.');
}

export async function reserveOnce(prepared, key, send = http) {
  if (!credential(key)) throw safeError('Falta el token de GitHub para registrar la reserva.');
  const tag = await send({ url: `${githubBase}/git/tags`, method: 'POST', key,
    body: { tag: PERMIT_REF.slice('refs/tags/'.length), object: prepared.commit, type: 'commit',
      message: JSON.stringify({ ...prepared, status: 'reserved_once', reservedMicros: LIMIT_MICROS,
        note: 'No borrar ni reutilizar: incluso un error deja este ensayo bloqueado.' }) } });
  if (tag.status !== 201 || !/^[a-f0-9]{40}$/.test(tag.body?.sha || ''))
    throw safeError('No se pudo crear el registro de reserva. No se inicia inferencia.');
  // Atomic create, never PATCH/delete/force. Concurrent and later attempts fail.
  const ref = await send({ url: `${githubBase}/git/refs`, method: 'POST', key,
    body: { ref: PERMIT_REF, sha: tag.body.sha } });
  if (ref.status !== 201 || ref.body?.ref !== PERMIT_REF || ref.body?.object?.sha !== tag.body.sha)
    throw safeError('El ensayo ya fue reservado o no se pudo confirmar la reserva. No se repite.');
  return { runId: prepared.runId, commit: prepared.commit, ref: PERMIT_REF,
    tagSha: tag.body.sha, payloadSha256: prepared.plan.payloadSha256, reservedMicros: LIMIT_MICROS };
}

export function measuredUsage(body, plan) {
  const u = body?.usage, input = u?.input_tokens, output = u?.output_tokens;
  const valid = n => Number.isSafeInteger(n) && n >= 0;
  if (!valid(input) || !valid(output) || input > plan.inputBound || output > MAX_OUTPUT ||
      !valid(u?.total_tokens) || u.total_tokens !== input + output)
    return null;
  const cached = u.input_tokens_details?.cached_tokens, reasoning = u.output_tokens_details?.reasoning_tokens;
  if ((cached !== undefined && (!valid(cached) || cached > input)) ||
      (reasoning !== undefined && (!valid(reasoning) || reasoning > output))) return null;
  // We do not infer cache-write splits or supplier charges from absent counters.
  return { inputTokens: input, outputTokens: output, totalTokens: input + output,
    cachedInputTokens: cached ?? null, reasoningTokens: reasoning ?? null,
    estimatedTokenCostUsd: { minimum: usd(Math.floor(input * 0.1 + output * 10)),
      maximum: usd(input * 5 + output * 10) },
    supplierBilledUsdVerified: false };
}

export async function generateOnce({ prepared, permit, key, claim, send = http, now = Date.now() }) {
  const plan = admission();
  validatePreparation(prepared, { runId: prepared.runId, commit: prepared.commit }, now);
  if (!credential(key)) throw safeError('Falta la clave privada de OpenAI.');
  if (permit?.runId !== prepared.runId || permit?.commit !== prepared.commit ||
      permit?.ref !== PERMIT_REF || permit?.payloadSha256 !== plan.payloadSha256 ||
      permit?.reservedMicros !== LIMIT_MICROS || !/^[a-f0-9]{40}$/.test(permit?.tagSha || ''))
    throw safeError('Falta la reserva persistente de esta ejecución.');
  await claim(); // Exclusive local file too: never send twice in one runner.
  const result = { experiment: plan.experiment, modelRequested: MODEL, runId: prepared.runId,
    commit: prepared.commit, question: requestBody().input, budgetUsd: usd(LIMIT_MICROS),
    calculatedMaximumUsd: usd(plan.calculatedMaximumMicros), permitRef: PERMIT_REF,
    modelRequestsAttempted: 1, automaticRetries: 0, furtherRequestsBlocked: true,
    creditCoverageVerified: false, pricing: prepared.pricing, usage: null, answer: null };
  let r;
  try { r = await send({ url: RESPONSE_URL, method: 'POST', key, body: requestBody() }); }
  catch { return { ...result, status: 'usage_unknown', message: 'La llamada pudo haberse cobrado. Se conserva la reserva completa y no se reintenta.' }; }
  const usage = measuredUsage(r.body, plan);
  const reported = { ...result, httpStatus: r.status, usage,
    modelReported: typeof r.body?.model === 'string' && /^gpt-[a-z0-9._-]{1,90}$/.test(r.body.model) && !r.body.model.includes(key) ? r.body.model : null,
    providerResponseId: typeof r.body?.id === 'string' && /^resp_[a-zA-Z0-9_-]{1,180}$/.test(r.body.id) && !r.body.id.includes(key) ? r.body.id : null };
  if (!usage) return { ...reported, status: 'usage_unknown', message: 'No hay consumo completo verificable; no se supone costo cero ni se vuelve a llamar.' };
  if (r.body?.model !== MODEL || !['default', 'standard'].includes(r.body?.service_tier))
    return { ...reported, usage: { ...usage, estimatedTokenCostUsd: null }, status: 'usage_unknown',
      message: 'El modelo o la tarifa informados no coinciden con lo solicitado. Se retienen los tokens y la reserva, sin estimar un cargo confirmado.' };
  if (r.status !== 200 || r.body?.status !== 'completed' || r.body?.object !== 'response' ||
      r.body?.model !== MODEL || !['default', 'standard'].includes(r.body?.service_tier))
    return { ...reported, status: 'response_not_completed', message: 'Se guardó el consumo conocido sin publicar una respuesta parcial. No se reintenta.' };
  if (!Array.isArray(r.body.output) || r.body.output.some(x => !x || !['message', 'reasoning'].includes(x.type)))
    return { ...reported, status: 'unexpected_output', message: 'Se recibió una salida no prevista. No se ejecuta ni se repite.' };
  const answer = r.body.output.filter(x => x.type === 'message' && x.role === 'assistant')
    .flatMap(x => Array.isArray(x.content) ? x.content : [])
    .filter(x => x?.type === 'output_text' && typeof x.text === 'string').map(x => x.text).join('\n').trim();
  if (!answer || answer.length > 16_000 || answer.includes(key) || /\b(?:sk-|gh[psu]_)[a-zA-Z0-9_-]{12,}/.test(answer))
    return { ...reported, status: 'answer_not_publishable', message: 'Se guardó el consumo; la respuesta no se publica ni se reintenta.' };
  return { ...reported, status: 'completed', answer,
    message: 'Respuesta de prueba generada; falta contrastar el cargo y el beneficio en OpenAI.' };
}

export async function cli(args = process.argv.slice(2), env = process.env) {
  const write = (name, value) => writeFileSync(`${DIRECTORY}/${name}.json`, JSON.stringify(value, null, 2), { mode: 0o600 });
  const read = name => JSON.parse(readFileSync(`${DIRECTORY}/${name}.json`, 'utf8'));
  const output = r => {
    write('result', r);
    console.log(JSON.stringify(r, null, 2));
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY,
      `## Primera respuesta de prueba de Xenia\n\nDatos ficticios. Reserva total: US$0,05. Máximo una llamada.\n\n` +
      `~~~json\n${JSON.stringify(r, null, 2)}\n~~~\n\nEl costo informado es una estimación por tokens. La factura y la aplicación del beneficio se comprueban en OpenAI.\n`);
  };
  mkdirSync(DIRECTORY, { recursive: true, mode: 0o700 });
  try {
    if (args.length !== 1) throw safeError('Elegir una etapa válida del laboratorio.');
    if (args[0] === '--plan') { console.log(JSON.stringify({ ...admission(), question: requestBody().input }, null, 2)); return 0; }
    if (args[0] === '--pricing') {
      const doc = await http({ url: PRICING_URL });
      if (doc.status !== 200) throw safeError('No se pudo leer la tarifa oficial.');
      console.log(JSON.stringify({ status: 'pricing_verified_no_inference', plan: admission(), pricing: verifyPricing(doc.text) }, null, 2));
      return 0;
    }
    const ctx = context(env);
    if (args[0] === '--prepare') {
      if (!credential(env[SECRET])) throw safeError('Falta la clave privada de OpenAI en xenia-asistente-lab.');
      const doc = await http({ url: PRICING_URL });
      if (doc.status !== 200) throw safeError('No se pudo leer la tarifa oficial. No se inicia inferencia.');
      const prepared = { ...ctx, plan: admission(), pricing: verifyPricing(doc.text) };
      write('prepared', prepared);
      console.log(JSON.stringify({ status: 'prepared_no_inference', ...prepared }, null, 2));
      return 0;
    }
    const prepared = read('prepared');
    validatePreparation(prepared, ctx);
    if (args[0] === '--reserve') {
      const permit = await reserveOnce(prepared, env.GITHUB_TOKEN);
      write('permit', permit);
      console.log(JSON.stringify({ status: 'reserved_once', ...permit }, null, 2));
      return 0;
    }
    if (args[0] === '--generate') {
      const r = await generateOnce({ prepared, permit: read('permit'), key: env[SECRET],
        claim: () => writeFileSync(`${DIRECTORY}/sent.once`, ctx.runId, { flag: 'wx', mode: 0o600 }) });
      output(r);
      return r.status === 'completed' ? 0 : 1;
    }
    throw safeError('Etapa desconocida.');
  } catch (e) {
    const r = { status: 'blocked', modelRequestsAttemptedByThisStage: args[0] === '--generate' ? null : 0,
      furtherRequestsBlocked: true, reservedBudgetMustNotBeReleased: true,
      message: e.safeMessage || 'La etapa no pudo completarse. Revisar el registro; no repetir automáticamente.' };
    output(r); return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = await cli();
