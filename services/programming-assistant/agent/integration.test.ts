import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import { createService } from '../service';
import { ChatStore } from '../chat-store';
import { officialRuntime } from './runtime';
import { PersistentAgentBudget } from './budget';
import { agentConfiguration,agentFactory } from './bootstrap';
import { receptionGuidanceIssues } from './reception-guidance';
import { fixtureProvider } from '../../../experiments/xenia-agent-sdk/src/fixture-provider';

const source = process.env.XENIA_AGENT_SOURCE_ROOT;
const database = process.env.XENIA_AGENT_TEST_DATABASE_URL;
if (!source || !database) throw Error('Usar exclusivamente el ejecutor de PostgreSQL sintético propio.');
const version = '6563a3d93dede3594a4cc9c68d9a32eb6c90213f', secret = 'synthetic-demo-shared-secret-'.repeat(3);
let admin: pg.Pool;
before(() => { admin = new pg.Pool({ connectionString: database }); });
after(async () => { await admin.end(); });
const prices = { model: 'gpt-6.2-sol', input: 5, cachedInput: 5, output: 10, conservative: true };

async function setup(transform?: (answer: any, request: any) => any, options: {sourceRoot?:string;dailyCapMicros?:number} = {}) {
  const schema = 'demo_sdk_' + randomUUID().replaceAll('-', '');
  await admin.query(`CREATE SCHEMA ${schema}`);
  const url = new URL(database!); url.searchParams.set('options', `-c search_path=${schema}`);
  const pool = new pg.Pool({ connectionString: url.toString() });
  const provider = fixtureProvider(); let clarificationInjected = false;
  const wire: typeof fetch = async (input, init) => {
    const body = JSON.parse(String(init?.body));
    const response = await provider.fetch(input, init);
    const data = await response.json();
    if (!String(input).endsWith('/responses')) return Response.json(data);
    data.model = 'gpt-6.2-sol';
    if(JSON.stringify(body.input).includes('GUIA_USO'))for(const item of data.output||[])if(item.type==='function_call'&&item.name==='read_code')
      item.arguments=JSON.stringify({path:'client/src/pages/reservations.tsx',start:1,end:5});
    for (const item of data.output || []) for (const content of item.content || []) {
      if (content.type !== 'output_text') continue;
      let answer = JSON.parse(content.text);
      if (body.text?.format?.schema?.properties?.procedureOnly) {
        const last=body.input.filter((x:any)=>x.role==='user').at(-1);
        const payload=JSON.parse(typeof last.content==='string'?last.content:last.content.map((x:any)=>x.text||'').join(''));
        const quote=payload.evidence[0].content.split('\n').find((line:string)=>line.includes('Nueva reserva'));
        answer={approved:true,procedureOnly:true,diagnosesIncident:false,claimsExecution:false,unsafeRetry:false,
          checks:Array.from({length:payload.stepCount},(_,stepIndex)=>({stepIndex,evidenceIndex:0,codeQuote:quote,supported:true}))};
      } else if (body.text?.format?.schema?.properties?.reasonCode) {
        answer = { approved: false, reasonCode: 'already_provided', explanation: 'El usuario ya indicó que hay lugares vacíos.' };
      } else if (body.text?.format?.schema?.properties?.checks) {
        const last = body.input.filter((x: any) => x.role === 'user').at(-1);
        const value = typeof last.content === 'string' ? last.content : last.content.map((x: any) => x.text || '').join('');
        const review = JSON.parse(value);
        const quote = review.evidence[0].content.split('\n')[0].slice(0, 200);
        answer.checks = ['cause','repair','tests'].map((topic, i) => ({ topic, field: i === 0 ? 'cause' : 'proposal', supported: true,
          reason: 'Contrato sintético: se conserva el alcance de la lectura.', counterexample: 'La lectura no demuestra ejecución ni estado de un incidente real.', evidenceIndex: 0, codeQuote: quote }));
      } else if (answer.kind) {
        answer.recommendedAction = answer.kind === 'diagnosis' && JSON.stringify(body.input).includes('PROPUESTA') ? 'code_change' : answer.kind === 'diagnosis' ? 'verification' : null;
        answer.technicalFollowUp = answer.recommendedAction === 'code_change' ? answer.nextStep : null;
        answer.proposedTests = answer.recommendedAction === 'code_change' ? ['Comprobar el comportamiento del contrato con un caso sintético.'] : [];
        if (answer.kind === 'diagnosis' && !clarificationInjected && JSON.stringify(body.input).includes('PREGUNTA_REPETIDA')) {
          clarificationInjected = true;
          answer = { ...answer, kind: 'clarification', text: '¿Hay lugares libres en el plano?', certainty: null, cause: null, nextStep: null, evidence: [], recommendedAction: null };
        }
      }
      if (transform) answer = transform(answer, body);
      content.text = JSON.stringify(answer); data.output_text = content.text;
    }
    return Response.json(data);
  };
  const makeRuntime = async () => {
    const budget = new PersistentAgentBudget(pool, 'xenia-demo', 'fixture'); await budget.initialize();
    return officialRuntime({ installationId: 'xenia-demo', propertyName: 'Hotel ficticio', budget,
      fetch: wire, apiKey: 'synthetic-only-key', mode: 'fixture', maxOutput: 2500,
      dailyCapMicros:options.dailyCapMicros??1000000,caseLimitMicros:Math.min(500000,options.dailyCapMicros??1000000) });
  };
  const config = { databaseUrl: url.toString(), secret, version, sourceRoot: options.sourceRoot||source!, apiKey: 'synthetic-only-key',
    model: 'gpt-6.2-sol', engine: 'codex' as const, codexTransport: 'responses' as const,
    codexPaidEnabled: true, conversational: true, dailyLimit: 10, proposalReview: true };
  let service = await createService({ ...config, chatRuntime: await makeRuntime() });
  let server = service.app.listen(0, '127.0.0.1');
  await new Promise<void>(r => server.once('listening', r));
  const request = async (path: string, body?: unknown, owner = 'alice', installation = 'xenia-demo') => {
    const response = await fetch(`http://127.0.0.1:${(server.address() as any).port}${path}`, {
      method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + secret,
        'Content-Type': 'application/json', 'X-Support-User': owner, 'X-Support-Installation': installation,
        'X-Support-Mode': 'codex', 'X-Support-Version': version, 'X-Support-Reviewer': 'true', 'X-Support-View-All': owner === 'alice' ? 'true' : 'false' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, data: await response.json().catch(() => null) };
  };
  const closeServer = async () => { await new Promise<void>(r => server.close(() => r())); await service.stop(); };
  return { pool, provider, request, get service() { return service; },
    async restart() { await closeServer(); service = await createService({ ...config, chatRuntime: await makeRuntime() }); server = service.app.listen(0, '127.0.0.1'); await new Promise<void>(r => server.once('listening', r)); },
    async close() { await closeServer(); await pool.end(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); } };
}

test('activation requires an explicit pilot configuration and a server installation identity', () => {
  const env = { APP_ENV: 'pilot', SUPPORT_AGENT_ENABLED: 'true', SUPPORT_CONVERSATIONAL_ENABLED: 'true', SUPPORT_INVESTIGATOR: 'codex', SUPPORT_CODEX_TRANSPORT: 'responses', SUPPORT_INSTALLATION_ID: 'xenia-demo' };
  assert.equal(agentConfiguration({}), null);
  assert.equal(agentConfiguration(env)?.model, 'gpt-6.2-sol');
  assert.throws(() => agentConfiguration({ ...env, APP_ENV: 'production' }));
  assert.throws(() => agentConfiguration({ ...env, SUPPORT_INSTALLATION_ID: '' }));
});

test('the real SDK uses the existing chat API and preserves history and billing after restart', async () => {
  const f = await setup(); try {
    const body = { requestId: randomUUID(), text: 'ACLARACION: necesito ayuda', images: [] };
    const created = await f.request('/chat', body); assert.equal(created.status, 201);
    await f.service.tick();
    let saved = (await f.request('/cases')).data[0]; assert.equal(saved.messages.at(-1).kind, 'clarification');
    const spent = (await f.request('/usage')).data;
    assert.equal(spent.dailyUsd, 1); assert.equal(spent.investigationsLimit, 2); assert.equal(spent.responsesLimit, 20);
    assert.equal(spent.consumptionIsEstimate, true); assert.ok(spent.spentUsd > 0);
    await f.restart(); assert.equal((await f.request('/usage')).data.spentUsd, spent.spentUsd);
    await f.request('/chat', body); await f.service.tick(); assert.equal(f.provider.generations.length, 1);
    await f.request(`/cases/${saved.id}/chat`, { requestId: randomUUID(), text: 'El mensaje era mesa no disponible', images: [] });
    await f.service.tick(); saved = (await f.request('/cases')).data[0];
    assert.equal(saved.messages.length, 4); assert.match(saved.messages.at(-1).text, /Conservé/);
    assert.match(JSON.stringify(f.provider.generations[1].input), /ACLARACION/);
    assert.equal(saved.chatRuntime.requestedModel, 'gpt-6.2-sol');
    assert.equal((await f.request('/usage', undefined, 'alice', 'other-hotel')).status, 403);
    assert.equal((await f.request(`/cases/${saved.id}`, undefined, 'bob')).status, 404);
    assert.deepEqual((await f.request('/cases', undefined, 'bob')).data, []);
  } finally { await f.close(); }
});

test('a reviewer cannot raise the configured one-dollar deployment cap', async () => {
  const f = await setup(); try {
    assert.equal((await f.request('/budget', { requestId: randomUUID(), dailyUsd: 2, reason: 'Intento fuera del límite' })).status, 400);
    await f.pool.query('UPDATE support_chat_settings SET daily_micros=10000000');
    assert.equal((await f.request('/usage')).data.dailyUsd, 1);
    assert.equal((await f.request('/budget', { requestId: randomUUID(), dailyUsd: 0.5, reason: 'Reducir el presupuesto del piloto' })).status, 200);
    await f.restart(); assert.equal((await f.request('/usage')).data.dailyUsd, 0.5);
  } finally { await f.close(); }
});

test('an existing conversation keeps previous assistant messages when first entering the new runtime', async () => {
  const f = await setup(); try {
    const created = await f.request('/chat', { requestId: randomUUID(), text: 'Tenemos tres huéspedes en el caso ficticio.', images: [] });
    const ticket = created.data;
    ticket.status = 'needs_info'; delete ticket.queuedTask;
    ticket.messages.push({ id: randomUUID(), author: 'assistant', kind: 'reply', text: 'Antecedente ficticio: elegimos la habitación 201.', createdAt: new Date().toISOString() });
    await f.pool.query('UPDATE support_cases SET data=$2 WHERE id=$1', [ticket.id, ticket]);
    const follow = await f.request(`/cases/${ticket.id}/chat`, { requestId: randomUUID(), text: 'Sigamos con esa habitación.', images: [] });
    assert.equal(follow.status, 200, JSON.stringify(follow)); await f.service.tick();
    assert.ok(f.provider.generations.length > 0, JSON.stringify((await f.request('/cases')).data));
    assert.match(JSON.stringify(f.provider.generations[0].input), /elegimos la habitación 201/);
    assert.match(JSON.stringify(f.provider.generations[0].input), /no un hecho comprobado/);
    assert.equal((await f.request('/cases')).data[0].messages.length, 4);
  } finally { await f.close(); }
});

test('concurrent daily reservations cannot exceed the cap and unknown usage survives restart', async () => {
  const f = await setup(); try {
    const store = new ChatStore(f.pool, 2, 20, prices, 1000000); await store.initialize();
    const created = await f.request('/chat', { requestId: randomUUID(), text: 'Consulta ficticia', images: [] });
    const calls = await Promise.allSettled(Array.from({length:20}, () => store.reserve(created.data.id, 'alice', 10000, 4200)));
    const good = calls.filter(x => x.status === 'fulfilled') as PromiseFulfilledResult<string>[];
    assert.equal(good.length, 9); assert.ok((await store.usage('alice')).reservedUsd <= 1);
    await store.uncertain(good[0].value); await f.restart();
    const usage = (await f.request('/usage')).data; assert.equal(usage.reason, 'unreconciled'); assert.ok(usage.reservedUsd > 0);
    const before = f.provider.generations.length;
    await f.request('/chat', { requestId: randomUUID(), text: 'Otra consulta guardada', images: [] }); await f.service.tick();
    assert.equal(f.provider.generations.length, before);
  } finally { await f.close(); }
});

test('per-attempt reservation is persistent, atomic, and bound to one installation', async () => {
  const f = await setup(); try {
    const b = new PersistentAgentBudget(f.pool, 'xenia-demo', 'fixture'); await b.initialize();
    const cid = randomUUID(), attempt = randomUUID();
    const results = await Promise.allSettled([b.reserve('xenia-demo','B',cid,attempt,50000,2000,1000), b.reserve('xenia-demo','B',cid,attempt,50000,2000,1000)]);
    assert.equal(results.filter(x => x.status === 'fulfilled').length, 1);
    const restarted = new PersistentAgentBudget(f.pool, 'xenia-demo', 'fixture'); await restarted.initialize();
    await assert.rejects(restarted.reserve('xenia-demo','B',cid,attempt,50000,2000,1000));
    await assert.rejects(new PersistentAgentBudget(f.pool, 'other-hotel', 'fixture').initialize());
    await assert.rejects(new PersistentAgentBudget(f.pool, 'xenia-demo', 'live').initialize());
  } finally { await f.close(); }
});

test('response and research quotas are enforced by the API independently of the browser', async () => {
  const f = await setup(); try {
    const ids = Array.from({length:20}, () => randomUUID());
    await f.pool.query("INSERT INTO support_runs(id,owner,request_id,kind) SELECT x,'bob',x,'chat' FROM unnest($1::uuid[]) x", [ids]);
    await f.request('/chat', { requestId: randomUUID(), text: 'Consulta que queda guardada por cupo', images: [] }, 'bob');
    await f.service.tick(); assert.equal(f.provider.generations.length, 0);
    assert.equal((await f.request('/usage', undefined, 'bob')).data.reason, 'responses');
    for (let i=0;i<3;i++) {
      await f.request('/chat', { requestId: randomUUID(), text: `LEER_CODIGO: comprobación ${i}`, images: [] }); await f.service.tick();
    }
    assert.equal((await f.request('/usage')).data.investigationsUsed, 2);
    const cases = (await f.request('/cases')).data.filter((x: any) => x.createdBy === 'alice');
    assert.equal(cases.filter((x: any) => x.report?.validationStatus === 'complete').length, 2);
    assert.equal(cases.filter((x: any) => x.status === 'failed').length, 1);
  } finally { await f.close(); }
});

test('reconciliation recovery does not take over another request that is still settling', async () => {
  const f = await setup(); try {
    const b = new PersistentAgentBudget(f.pool, 'xenia-demo', 'fixture'); await b.initialize();
    const store = new ChatStore(f.pool, 2, 20, prices, 1000000); await store.initialize();
    const created = await f.request('/chat', { requestId: randomUUID(), text: 'Caso sintético de concurrencia', images: [] });
    const id = await b.reserve('xenia-demo','B',created.data.id,randomUUID(),500000,2000,1000);
    await store.reserve(created.data.id, 'alice', 2000, 1000, id);
    await store.settle(id, 2000, 500, 0, 'synthetic-provider-response');
    const another = await b.reserve('xenia-demo','B',created.data.id,randomUUID(),500000,2000,1000);
    assert.equal((await f.pool.query('SELECT status FROM support_sdk_calls WHERE id=$1', [id])).rows[0].status, 'reserved');
    await b.settle(id, { input: 2000, output: 500, cached: 0 }, 'synthetic-provider-response');
    await b.cancel(another);
    assert.equal((await f.pool.query('SELECT status FROM support_sdk_calls WHERE id=$1', [id])).rows[0].status, 'settled');
  } finally { await f.close(); }
});

test('native source reading consumes one research slot and requires independent review', async () => {
  const f = await setup(); try {
    await f.request('/chat', { requestId: randomUUID(), text: 'LEER_CODIGO: revisá el contrato', images: [] }); await f.service.tick();
    const saved = (await f.request('/cases')).data[0];
    assert.equal(saved.messages.at(-1).kind, 'diagnosis'); assert.equal(saved.report.validationStatus, 'complete');
    assert.equal(saved.chatRuntime.reviews, 1); assert.equal(saved.chatRuntime.tools, 1);
    assert.equal((await f.request('/usage')).data.investigationsUsed, 1);
    assert.equal(saved.report.recommendedAction, 'verification'); assert.equal(saved.changeCandidate, undefined);
  } finally { await f.close(); }
});

test('a post-reading question about an already supplied fact is reviewed and rejected', async () => {
  const f = await setup(); try {
    await f.request('/chat', { requestId: randomUUID(), text: 'LEER_CODIGO PREGUNTA_REPETIDA: en el plano hay lugares vacíos', images: [] }); await f.service.tick();
    const saved = (await f.request('/cases')).data[0];
    assert.equal(saved.messages.at(-1).kind, 'diagnosis'); assert.doesNotMatch(saved.messages.at(-1).text, /¿Hay lugares libres/);
    assert.equal(saved.chatRuntime.reviews, 2);
  } finally { await f.close(); }
});

test('a reviewed code recommendation preserves the existing approval and invalidation workflow', async () => {
  const f = await setup(); try {
    await f.request('/chat', { requestId: randomUUID(), text: 'LEER_CODIGO PROPUESTA: preparar una recomendación ficticia', images: [] }); await f.service.tick();
    let saved = (await f.request('/cases')).data[0];
    assert.equal(saved.changeCandidate.status, 'awaiting_review');
    assert.equal(saved.humanReviewReason, 'code_change');
    const alerts = (await f.request('/alerts')).data;
    assert.equal(alerts.length, 1); assert.equal(alerts[0].kind, 'owner_review');
    assert.match(alerts[0].text, /Pruebas propuestas \(sin ejecutar\)/);
    const c = saved.changeCandidate;
    const approved = await f.request(`/cases/${saved.id}/decision`, { requestId: randomUUID(), candidateId: c.id, reportId: saved.reportId, digest: c.digest, decision: 'approve', comment: 'Preparar para revisar; caso sintético.' });
    assert.equal(approved.status, 200); assert.equal(approved.data.changeCandidate.status, 'approved_for_preparation');
    await f.request(`/cases/${saved.id}/chat`, { requestId: randomUUID(), text: 'Nueva observación para revisar el alcance', images: [] });
    saved = (await f.request('/cases')).data[0]; assert.equal(saved.changeCandidate.status, 'invalidated');
  } finally { await f.close(); }
});

test('known incomplete usage is charged to the ledgers without retry or publishing partial output', async () => {
  const f = await setup(); try {
    await f.request('/chat', { requestId: randomUUID(), text: 'LIMITE_SALIDA', images: [] }); await f.service.tick();
    const saved = (await f.request('/cases')).data[0];
    assert.equal(saved.status, 'failed'); assert.equal(f.provider.generations.length, 1);
    assert.ok((await f.request('/usage')).data.spentUsd > 0);
    assert.equal((await f.pool.query("SELECT count(*)::int AS n FROM support_provider_calls WHERE status='settled'")).rows[0].n, 1);
  } finally { await f.close(); }
});

test('unknown provider usage retains reservations and pauses even after restart', async () => {
  const f = await setup(); try {
    await f.request('/chat', { requestId: randomUUID(), text: 'USO_INCIERTO', images: [] }); await f.service.tick();
    await f.restart(); const usage = (await f.request('/usage')).data;
    assert.equal(usage.reason, 'unreconciled'); assert.ok(usage.reservedUsd > 0);
    assert.equal(f.provider.generations.length, 1);
  } finally { await f.close(); }
});

test('an audited reconciliation resumes both daily and attempt budgets after restart', async () => {
  const f = await setup(); try {
    await f.request('/chat', { requestId: randomUUID(), text: 'USO_INCIERTO', images: [] }); await f.service.tick();
    await f.restart();
    const pending = (await f.request('/usage/pending')).data;
    assert.equal(pending.length, 1);
    const sdkCall = (await f.pool.query("SELECT id,status FROM support_sdk_calls WHERE status='unknown'")).rows[0];
    assert.equal(sdkCall.id, pending[0].id, 'Both ledgers must identify the same provider request.');
    const reconciliation = { requestId: randomUUID(), callId: pending[0].id, actualUsd: 0.01, evidence: 'Consumo verificado en el proveedor simulado para esta prueba.' };
    assert.equal((await f.request('/usage/reconcile', reconciliation, 'bob')).status, 403);
    assert.equal((await f.request('/usage/reconcile', reconciliation)).status, 200);
    assert.equal((await f.request('/usage/reconcile', reconciliation)).status, 200);
    await f.restart();
    assert.equal((await f.request('/usage')).data.spentUsd, 0.01);
    await f.request('/chat', { requestId: randomUUID(), text: 'ACLARACION: consulta después de verificar consumo', images: [] }); await f.service.tick();
    assert.equal(f.provider.generations.length, 2, JSON.stringify((await f.request('/cases')).data));
    assert.equal((await f.pool.query("SELECT status,actual_micros::int AS actual FROM support_sdk_calls WHERE id=$1", [pending[0].id])).rows[0].status, 'settled');
    assert.equal((await f.pool.query("SELECT actual_micros::int AS actual FROM support_sdk_calls WHERE id=$1", [pending[0].id])).rows[0].actual, 10000);
    assert.equal((await f.pool.query('SELECT count(*)::int AS n FROM support_usage_reconciliations')).rows[0].n, 1);
    assert.equal((await f.pool.query("SELECT count(*)::int AS n FROM support_sdk_calls WHERE status='unknown'")).rows[0].n, 0);
  } finally { await f.close(); }
});

const screenGuidance = '1. En Restaurant, revisá el nombre del sector que estás viendo.\n2. Quitá los filtros activos y buscá la mesa BIS.\n3. Si sigue sin aparecer, adjuntá una captura de esa pantalla en esta consulta.';

test('operator guidance rejects internal collection while allowing ordinary visible hotel data', () => {
  for (const text of ['Compará las coordenadas de BIS.', 'Copiá position_y del registro.', 'Mandá el area_id de la mesa.',
    'Usá la consola del navegador.', 'Pegá el JSON de la respuesta.', 'Buscá /api/restaurant/tables.',
    'Copiá la respuesta del servidor.', 'Revisá los logs del backend.']) {
    assert.ok(receptionGuidanceIssues({ text }).length > 0, text);
    assert.ok(receptionGuidanceIssues({ text: 'La causa queda pendiente.', nextStep: text }).length > 0, text);
  }
  for (const text of [screenGuidance, 'Buscá la reserva 4321 y la habitación 201.',
    'Revisá el número de comprobante y el CUIT en Facturación.', 'Adjuntá una captura del mensaje de error.',
    'En Consumo Interno, revisá el nombre de la receta.'])
    assert.deepEqual(receptionGuidanceIssues({ text }), [], text);
});

test('a reply asking reception for internal IDs is rewritten within the same paid attempt', async () => {
  let drafts = 0;
  const f = await setup(answer => !answer.kind ? answer : { ...answer,
    text: drafts++ === 0 ? 'Copiá el areaId de BIS y el UUID de la respuesta.' : screenGuidance });
  try {
    await f.request('/chat', { requestId: randomUUID(), text: 'Necesito una guía para encontrar BIS en pantalla.', images: [] }); await f.service.tick();
    const saved = (await f.request('/cases')).data[0];
    assert.equal(saved.messages.at(-1).text, screenGuidance);
    assert.equal(f.provider.generations.length, 2);
    const usage = (await f.request('/usage')).data;
    assert.equal(usage.responsesUsed, 1); assert.equal(usage.investigationsUsed, 0); assert.ok(usage.spentUsd > 0);
    assert.equal((await f.pool.query("SELECT count(*)::int AS n FROM support_provider_calls WHERE status='settled'")).rows[0].n, 2);
  } finally { await f.close(); }
});

test('a repeated technical clarification is stopped without publishing it or retrying indefinitely', async () => {
  const f = await setup(answer => !answer.kind ? answer : { ...answer, kind: 'clarification',
    text: '¿Podés abrir DevTools y copiar el JSON de la respuesta del servidor?' });
  try {
    await f.request('/chat', { requestId: randomUUID(), text: 'ACLARACION: necesito ayuda con la pantalla.', images: [] }); await f.service.tick();
    const saved = (await f.request('/cases')).data[0];
    assert.equal(saved.status, 'failed'); assert.equal(saved.chatRuntime.errorCode, 'operator_guidance');
    assert.equal(saved.messages.filter((m: any) => m.author === 'assistant').length, 0);
    assert.equal(f.provider.generations.length, 2);
    assert.equal((await f.request('/usage')).data.responsesUsed, 1);
    assert.equal((await f.request('/usage')).data.investigationsUsed, 0);
  } finally { await f.close(); }
});

test('a technical diagnosis step is rewritten before independent review and uses one research slot', async () => {
  let drafts = 0;
  const f = await setup(answer => answer.kind !== 'diagnosis' ? answer : { ...answer,
    nextStep: drafts++ === 0 ? 'Compará areaId, positionX y positionY con las coordenadas del registro actual.' : screenGuidance });
  try {
    await f.request('/chat', { requestId: randomUUID(), text: 'LEER_CODIGO: investigá BIS y guiame desde la pantalla.', images: [] }); await f.service.tick();
    const saved = (await f.request('/cases')).data[0];
    assert.equal(saved.report.validationStatus, 'complete'); assert.equal(saved.report.proposal, screenGuidance);
    assert.doesNotMatch(saved.messages.at(-1).text, /areaId|positionX|positionY|coordenadas/);
    assert.equal(saved.chatRuntime.reviews, 1); assert.equal(saved.chatRuntime.tools, 1);
    assert.equal(f.provider.generations.length, 4);
    const usage = (await f.request('/usage')).data;
    assert.equal(usage.responsesUsed, 1); assert.equal(usage.investigationsUsed, 1);
  } finally { await f.close(); }
});

test('technical notes remain in the diagnosis detail while the operator gets screen steps', async () => {
  const technical = 'Nota para Soporte: areaId, positionX y positionY pendientes de verificación.';
  const f = await setup(answer => answer.kind !== 'diagnosis' ? answer : { ...answer,
    certainty: 'hypothesis', cause: technical, text: 'La causa sigue sin confirmarse.', nextStep: screenGuidance });
  try {
    await f.request('/chat', { requestId: randomUUID(), text: 'LEER_CODIGO: revisá un caso ficticio y separá el detalle técnico.', images: [] }); await f.service.tick();
    const saved = (await f.request('/cases')).data[0];
    assert.equal(saved.report.validationStatus, 'complete'); assert.equal(saved.report.certainty, 'hipotesis');
    assert.equal(saved.report.cause, technical); assert.equal(saved.report.proposal, screenGuidance);
    assert.doesNotMatch(saved.messages.at(-1).text, /areaId|positionX|positionY/);
    assert.equal(f.provider.generations.length, 3); assert.equal(saved.chatRuntime.reviews, 1);
  } finally { await f.close(); }
});

test('a technical code-change proposal stays available for approval without becoming reception instructions', async () => {
  const technical = 'Propuesta para Soporte: revisar areaId y positionX en el contrato leído antes de preparar el cambio ficticio.';
  const f = await setup(answer => answer.kind !== 'diagnosis' ? answer : { ...answer,
    text: 'La recomendación queda pendiente de revisión.', nextStep: screenGuidance, technicalFollowUp: technical });
  try {
    await f.request('/chat', { requestId: randomUUID(), text: 'LEER_CODIGO PROPUESTA: conservar una recomendación técnica ficticia para revisión.', images: [] }); await f.service.tick();
    const saved = (await f.request('/cases')).data[0];
    assert.equal(saved.report.validationStatus, 'complete'); assert.equal(saved.report.proposal, technical);
    assert.equal(saved.changeCandidate.status, 'awaiting_review');
    assert.ok(saved.report.proposedTests.length > 0);
    assert.match(saved.messages.at(-1).text, /1\. En Restaurant/);
    assert.doesNotMatch(saved.messages.at(-1).text, /areaId|positionX/);
    assert.equal(f.provider.generations.length, 3); assert.equal(saved.chatRuntime.reviews, 1);
    const approved = await f.request(`/cases/${saved.id}/decision`, {requestId: randomUUID(), candidateId: saved.changeCandidate.id,
      digest: saved.changeCandidate.digest, reportId: saved.reportId, decision: 'approve', comment: 'Revisar y preparar por una persona.'});
    assert.equal(approved.status, 200); assert.equal(approved.data.changeCandidate.status, 'approved_for_preparation');
    await f.service.tick(); assert.equal(f.provider.generations.length, 3);
    assert.equal(approved.data.messages.length, saved.messages.length);
  } finally { await f.close(); }
});

test('operator steps alone cannot replace the technical proposal required for code-change approval', async () => {
  const f = await setup(answer => answer.kind !== 'diagnosis' ? answer : { ...answer,
    text: 'La recomendación queda pendiente de revisión.', nextStep: screenGuidance, technicalFollowUp: null });
  try {
    await f.request('/chat', { requestId: randomUUID(), text: 'LEER_CODIGO PROPUESTA: caso ficticio sin detalle técnico del cambio.', images: [] }); await f.service.tick();
    const saved = (await f.request('/cases')).data[0];
    assert.equal(saved.status, 'failed'); assert.equal(saved.chatRuntime.errorCode, 'evidence');
    assert.equal(saved.changeCandidate, undefined);
    assert.equal(saved.messages.filter((m: any) => m.author === 'assistant').length, 0);
    assert.equal((await f.request('/usage')).data.investigationsUsed, 1);
  } finally { await f.close(); }
});

test('the independent reviewer receives and can reject vague operator steps separately from technical detail', async () => {
  const technical = 'Para Soporte: comprobar el alcance de la lectura antes de preparar un cambio.';
  const vague = 'Revisá lo que corresponda.';
  let drafts = 0, audits = 0;
  const f = await setup((answer, request) => {
    if (answer.kind === 'diagnosis') return { ...answer, technicalFollowUp: technical, nextStep: ++drafts === 1 ? vague : screenGuidance };
    if (request.text?.format?.schema?.properties?.checks && ++audits === 1)
      return { ...answer, approved: false, issues: ['La guía no indica qué revisar en la pantalla ni qué resultado observar.'] };
    return answer;
  });
  try {
    await f.request('/chat', { requestId: randomUUID(), text: 'LEER_CODIGO: necesito pasos claros en pantalla.', images: [] }); await f.service.tick();
    const saved = (await f.request('/cases')).data[0];
    assert.equal(saved.report.validationStatus, 'complete'); assert.equal(saved.report.proposal, technical);
    assert.match(saved.messages.at(-1).text, /1\. En Restaurant/); assert.doesNotMatch(saved.messages.at(-1).text, /Revisá lo que corresponda/);
    assert.equal(saved.chatRuntime.reviews, 2); assert.equal(f.provider.generations.length, 5);
    assert.equal(saved.humanReviewReason, 'technical_follow_up');
    assert.equal((await f.request('/alerts')).data[0].kind, 'owner_review');
    const reviews = f.provider.generations.filter((r: any) => r.text?.format?.schema?.properties?.checks);
    const first = reviews[0].input.filter((x: any) => x.role === 'user').at(-1);
    const payload = JSON.parse(typeof first.content === 'string' ? first.content : first.content.map((x: any) => x.text || '').join(''));
    assert.equal(payload.operatorGuidance.nextStep, vague); assert.equal(payload.report.proposal, technical);
    assert.equal((await f.request('/usage')).data.responsesUsed, 1);
    assert.equal((await f.request('/usage')).data.investigationsUsed, 1);
  } finally { await f.close(); }
});

test('ordinary reservation and room numbers are allowed without another model call', async () => {
  const visible = '1. En Reservas, buscá la reserva 4321.\n2. Revisá la habitación 201 y el nombre del huésped que aparecen en pantalla.';
  const f = await setup(answer => !answer.kind ? answer : { ...answer, text: visible });
  try {
    await f.request('/chat', { requestId: randomUUID(), text: '¿Cómo reviso la reserva 4321 y la habitación 201?', images: [] }); await f.service.tick();
    const saved = (await f.request('/cases')).data[0];
    assert.equal(saved.messages.at(-1).text, visible); assert.equal(f.provider.generations.length, 1);
    assert.equal((await f.request('/usage')).data.investigationsUsed, 0);
  } finally { await f.close(); }
});

test('screenshots stay in the case and source tools reject unauthorized paths', async () => {
  const f = await setup(); try {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8m0AAAAASUVORK5CYII=';
    await f.request('/chat', { requestId: randomUUID(), text: '¿Qué indica esta captura ficticia?', images: [{ name: 'prueba.png', dataUrl: png }] }); await f.service.tick();
    assert.match(JSON.stringify(f.provider.generations[0].input), /input_image/);
    await f.request('/chat', { requestId: randomUUID(), text: 'ARCHIVO_NO_AUTORIZADO', images: [] }); await f.service.tick();
    const saved = (await f.request('/cases')).data.find((x: any) => x.actual?.includes('ARCHIVO_NO_AUTORIZADO') || x.title?.includes('ARCHIVO_NO_AUTORIZADO'));
    assert.equal(saved.status, 'failed');
  } finally { await f.close(); }
});

test('the actual service factory applies a reduced daily cap to both health and the persistent ledger without inference',async()=>{
 const schema='reduced_cap_'+randomUUID().replaceAll('-','');await admin.query(`CREATE SCHEMA ${schema}`);
 const url=new URL(database!);url.searchParams.set('options',`-c search_path=${schema}`);
 const settings=agentConfiguration({APP_ENV:'pilot',SUPPORT_AGENT_ENABLED:'true',SUPPORT_CONVERSATIONAL_ENABLED:'true',SUPPORT_INVESTIGATOR:'codex',SUPPORT_CODEX_TRANSPORT:'responses',SUPPORT_INSTALLATION_ID:'reduced_cap',SUPPORT_AGENT_DAILY_CAP_USD:'0.25'})!;
 let calls=0;const apiKey='fixture-non-provider-credential';
 const service=await createService({databaseUrl:url.href,secret,version,sourceRoot:source!,apiKey,model:settings.model,engine:'codex',codexPaidEnabled:true,codexTransport:'responses',conversational:true,chatRuntimeFactory:agentFactory(settings,apiKey,(async()=>{calls++;throw Error('No network permitted');}) as typeof fetch)});
 const server=service.app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));const base='http://127.0.0.1:'+(server.address() as any).port;
 try{assert.equal((await (await fetch(base+'/health')).json()).chatRuntime.dailyCapUsd,.25);
 const usage=await (await fetch(base+'/usage',{headers:{Authorization:'Bearer '+secret,'X-Support-User':'fixture_owner','X-Support-Installation':settings.installationId}})).json();assert.equal(usage.dailyUsd,.25);assert.equal(usage.maximumDailyUsd,.25);assert.equal(usage.spentUsd,0);assert.equal(calls,0);
 }finally{await new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections();});await service.stop();await admin.query(`DROP SCHEMA ${schema} CASCADE`);}
});

const usageReply={kind:'reply',text:'1. En Reservas, abrí Nueva reserva.\n2. Revisá huésped y fechas antes de guardar.',certainty:null,cause:null,nextStep:null,evidence:[],technicalFollowUp:null,recommendedAction:null,proposedTests:[]};
async function usageFixture(change?:(answer:any,request:any)=>any){
 const root=await mkdtemp(path.join(tmpdir(),'xenia-usage-source-'));
 await mkdir(path.join(root,'client/src/pages'),{recursive:true});
 await writeFile(path.join(root,'client/src/pages/reservations.tsx'),"export const ReservationScreen = () => (\n  <main>\n    <h1>Reservas</h1>\n    <button>Nueva reserva</button>\n    <p>Revisá huésped y fechas antes de guardar.</p>\n  </main>\n);\n");
 try{
  const f=await setup((answer,request)=>{const value=answer.kind?{...answer,...usageReply}:answer;return change?change(value,request):value;},{sourceRoot:root,dailyCapMicros:250000});
  return {...f,async close(){try{await f.close();}finally{await rm(root,{recursive:true,force:true});}}};
 }catch(error){await rm(root,{recursive:true,force:true});throw error;}
}
test('code-backed usage steps get a bounded independent review without being turned into a diagnosis',async()=>{
 const f=await usageFixture();try{
  const body={requestId:randomUUID(),text:'LEER_CODIGO GUIA_USO: ¿Cómo registro una reserva?',images:[]};
  assert.equal((await f.request('/chat',body)).status,201);await f.service.tick();
  const saved=(await f.request('/cases')).data[0];assert.equal(saved.status,'needs_info');assert.equal(saved.report,null);assert.equal(saved.changeCandidate,undefined);
  assert.equal(saved.messages.at(-1).text,usageReply.text);assert.equal(saved.chatRuntime.reviews,1);assert.equal(saved.chatRuntime.tools,1);
  assert.equal(saved.chatRuntime.usageGuidance.reviewed,true);assert.equal(saved.chatRuntime.usageGuidance.steps,2);
  assert.deepEqual(saved.chatRuntime.usageGuidance.evidence.map((r:any)=>r.path),['client/src/pages/reservations.tsx']);
  const audit=f.provider.generations.find((r:any)=>r.text?.format?.schema?.properties?.procedureOnly);assert.ok(audit);assert.equal(audit.max_output_tokens,700);
  assert.equal(f.provider.generations.length,3);const usage=(await f.request('/usage')).data;assert.equal(usage.dailyUsd,.25);assert.ok(usage.spentUsd>0&&usage.spentUsd<=.25);assert.equal(usage.reservedUsd,0);
  assert.equal((await f.pool.query('SELECT count(*)::int AS n FROM support_sdk_attempts')).rows[0].n,1);
  assert.equal((await f.pool.query("SELECT count(*)::int AS n FROM support_provider_calls WHERE status='settled'")).rows[0].n,3);
  await f.request('/chat',body);await f.service.tick();assert.equal(f.provider.generations.length,3);assert.equal((await f.request('/usage')).data.spentUsd,usage.spentUsd);
 }finally{await f.close();}
});
test('a report of an actual incident cannot bypass diagnosis by asking for usage steps',async()=>{
 const f=await usageFixture();try{
  await f.request('/chat',{requestId:randomUUID(),text:'LEER_CODIGO GUIA_USO: ¿Cómo corrijo un error al registrar una reserva?',images:[]});await f.service.tick();
  const saved=(await f.request('/cases')).data[0];assert.equal(saved.status,'failed');assert.equal(saved.chatRuntime.errorCode,'evidence');
  assert.equal(saved.messages.filter((m:any)=>m.author==='assistant').length,0);assert.equal(saved.chatRuntime.usageGuidance,undefined);assert.equal(f.provider.generations.length,2);
 }finally{await f.close();}
});
test('a rejected usage audit or an invented quote never publishes the steps or retries automatically',async()=>{
 for(const changed of [{approved:false},{unsafeRetry:true},{checks:[{stepIndex:0,evidenceIndex:0,codeQuote:'Una cita inexistente en el código leído',supported:true}]}]){
  const f=await usageFixture((answer,request)=>request.text?.format?.schema?.properties?.procedureOnly?{...answer,...changed}:answer);
  try{await f.request('/chat',{requestId:randomUUID(),text:'LEER_CODIGO GUIA_USO: ¿Cómo registro una reserva?',images:[]});await f.service.tick();
   const saved=(await f.request('/cases')).data[0];assert.equal(saved.status,'failed');assert.equal(saved.chatRuntime.errorCode,'usage_guidance_review');assert.equal(saved.messages.filter((m:any)=>m.author==='assistant').length,0);assert.equal(f.provider.generations.length,3);
  }finally{await f.close();}
 }
});
test('a code-change proposal cannot be presented as an ordinary usage reply',async()=>{
 const f=await usageFixture(answer=>answer.kind?{...answer,technicalFollowUp:'Cambiar la implementación.',recommendedAction:'code_change',proposedTests:['Probar el cambio.']}:answer);
 try{await f.request('/chat',{requestId:randomUUID(),text:'LEER_CODIGO GUIA_USO: ¿Cómo registro una reserva?',images:[]});await f.service.tick();
  const saved=(await f.request('/cases')).data[0];assert.equal(saved.status,'failed');assert.equal(saved.chatRuntime.errorCode,'evidence');assert.equal(saved.changeCandidate,undefined);assert.equal(f.provider.generations.length,2);
 }finally{await f.close();}
});

test('the independent usage reviewer sees the same authorized capture without resetting its budget',async()=>{
 const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8m0AAAAASUVORK5CYII=';
 let imageReview=false;
 const f=await usageFixture((answer,request)=>{
  if(request.text?.format?.schema?.properties?.procedureOnly){
   const images=request.input.flatMap((m:any)=>Array.isArray(m.content)?m.content:[]).filter((c:any)=>c.type==='input_image');
   assert.deepEqual(images.map((c:any)=>c.image_url),[png]);imageReview=true;
  }
  return answer;
 });
 try {
  const body={requestId:randomUUID(),text:'LEER_CODIGO GUIA_USO: ¿Dónde consulto reservas y cómo preparo una desde esta captura ficticia?',images:[{name:'ficticia.png',dataUrl:png}]};
  await f.request('/chat',body);await f.service.tick();
  const saved=(await f.request('/cases')).data[0];
  assert.equal(imageReview,true);assert.equal(saved.chatRuntime.usageGuidance.reviewed,true);
  assert.equal(saved.chatRuntime.usageGuidanceReview.approved,true);
  assert.equal(saved.chatRuntime.usageGuidanceReview.captureCount,1);
  assert.deepEqual(saved.chatRuntime.usageGuidanceReview.issues,[]);
  assert.ok(saved.messages.some((m:any)=>m.author==='assistant'));
  assert.equal(f.provider.generations.length,3);
  assert.equal((await f.pool.query('SELECT count(*)::int n FROM support_sdk_attempts')).rows[0].n,1);
  const used=(await f.request('/usage')).data;assert.equal(used.dailyUsd,.25);assert.equal(used.reservedUsd,0);
  assert.ok(used.spentUsd>0&&used.spentUsd<=.25);
  await f.request('/chat',body);await f.service.tick();
  assert.equal(f.provider.generations.length,3);assert.equal((await f.request('/usage')).data.spentUsd,used.spentUsd);
 }finally{await f.close();}
});

test('a capture cannot override a rejected review or replace a literal code quote',async()=>{
 const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8m0AAAAASUVORK5CYII=';
 for(const rejection of ['rejected','invalid_quote']){
  const f=await usageFixture((answer,request)=>{
   if(!request.text?.format?.schema?.properties?.procedureOnly)return answer;
   return rejection==='rejected'?{...answer,approved:false}:{...answer,checks:answer.checks.map((c:any)=>({...c,codeQuote:'Contenido privado inventado sin lectura verificable.'}))};
  });
  try {
   await f.request('/chat',{requestId:randomUUID(),text:'LEER_CODIGO GUIA_USO: ¿Cómo registro una reserva con esta captura ficticia?',images:[{name:'ficticia.png',dataUrl:png}]});await f.service.tick();
   const saved=(await f.request('/cases')).data[0];
   assert.equal(saved.status,'failed');assert.equal(saved.chatRuntime.errorCode,'usage_guidance_review');
   assert.equal(saved.chatRuntime.usageGuidance,undefined);assert.equal(saved.chatRuntime.usageGuidanceReview.approved,false);
   assert.equal(saved.chatRuntime.usageGuidanceReview.captureCount,1);assert.ok(saved.chatRuntime.usageGuidanceReview.issues.includes(rejection));
   assert.equal(saved.messages.filter((m:any)=>m.author==='assistant').length,0);
   assert.doesNotMatch(JSON.stringify(saved.chatRuntime.usageGuidanceReview),/privado|data:image|Nueva reserva/);
   assert.equal(f.provider.generations.length,3);
  }finally{await f.close();}
 }
});

test('procedural screenshot advice without source readings cannot bypass the evidence review',async()=>{
 const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8m0AAAAASUVORK5CYII=';
 const f=await usageFixture();
 try {
  await f.request('/chat',{requestId:randomUUID(),text:'¿Cómo preparo una reserva desde esta captura ficticia?',images:[{name:'ficticia.png',dataUrl:png}]});await f.service.tick();
  const saved=(await f.request('/cases')).data[0];
  assert.equal(saved.status,'failed');assert.equal(saved.chatRuntime.errorCode,'evidence');
  assert.equal(saved.messages.filter((m:any)=>m.author==='assistant').length,0);
  assert.equal(f.provider.generations.length,1);
 }finally{await f.close();}
});
