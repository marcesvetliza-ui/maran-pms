import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { Socket } from 'node:net';
import { readdir } from 'node:fs/promises';
import pg from 'pg';
import { ChatStore } from '../chat-store';
import { PersistentAgentBudget } from '../agent/budget';
import { capture } from '../backup/archive';
import { openLab, fingerprints, ownedUrl, networkFence } from './lab';
// This compiled bundle resolves the same isolated dependency directory as the deployed image.
// @ts-expect-error Built by pretest.
import { runIsolated, copyProof, REVISION,labEnabled } from './dist/runner.mjs';
let retainedCaseId:string,retainedFailedCaseId:string;
let lab: Awaited<ReturnType<typeof openLab>>, pool: pg.Pool, encrypted: Buffer, rows: Awaited<ReturnType<typeof fingerprints>>, tables: string[];
const key = randomBytes(32), identity = { installation: 'fixture-assistant', mode: 'fixture' as const, revision: REVISION };
before(async () => {
  lab = await openLab(process.env.RECOVERY_LAB_PG_BIN || '/usr/lib/postgresql/18/bin');
  pool = new pg.Pool({ connectionString: await lab.database('fixture_source') });
  await pool.query(`CREATE TABLE support_cases(id uuid PRIMARY KEY,owner text NOT NULL,request_id uuid NOT NULL,data jsonb NOT NULL,UNIQUE(owner,request_id));
    CREATE TABLE support_runs(id uuid PRIMARY KEY,owner text NOT NULL,request_id uuid NOT NULL,case_id uuid REFERENCES support_cases(id),kind text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(owner,request_id));`);
  await new ChatStore(pool, 2, 20, undefined, 250000).initialize();
  await new PersistentAgentBudget(pool, identity.installation, 'fixture').initialize();
  await pool.query(`CREATE TABLE official_agent_sessions(installation text NOT NULL,case_id uuid NOT NULL,owner text NOT NULL,revision text NOT NULL,runtime text NOT NULL,history jsonb NOT NULL,last_user_id text,read_ledger jsonb NOT NULL,PRIMARY KEY(installation,case_id))`);
  const id = randomUUID();
  await pool.query('INSERT INTO support_cases VALUES($1,$2,$3,$4)', [id, 'fictional_owner', randomUUID(), { id, title: 'Consulta ficticia anterior', module: 'recepcion', actual: 'Consulta ficticia que debe retenerse.', expected: 'No ejecutar otra vez.', status: 'queued', createdBy: 'fictional_owner', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), version: REVISION, environment: 'pilot', messages: [] }]);
  for (const delivery of ['pending','sending','disabled','sent']) await pool.query("INSERT INTO support_alerts(id,event_key,kind,title,body,case_id,delivery) VALUES($1,$2,'owner_review','Aviso ficticio','No enviar',$3,$4)", [randomUUID(), 'fictional/' + delivery, id, delivery]);
  retainedCaseId=randomUUID();const now=new Date().toISOString();
  await pool.query('INSERT INTO support_cases VALUES($1,$2,$3,$4)',[retainedCaseId,'retained_fixture_owner',randomUUID(),{id:retainedCaseId,title:'Conversación ficticia recuperada',module:'recepcion',actual:'Ayuda ficticia del sistema',expected:'Conservar la respuesta',status:'closed',createdBy:'retained_fixture_owner',createdAt:now,updatedAt:now,version:'946bf87b1e18f73adc645fc908a53622d4bf3580',environment:'pilot',messages:[{id:randomUUID(),author:'user',text:'Pregunta ficticia de ensayo.',createdAt:now},{id:randomUUID(),author:'assistant',text:'Respuesta ficticia que debe permanecer legible.',createdAt:now}]}]);
  retainedFailedCaseId=randomUUID();
  await pool.query('INSERT INTO support_cases VALUES($1,$2,$3,$4)',[retainedFailedCaseId,'retained_fixture_owner',randomUUID(),{id:retainedFailedCaseId,title:'Fallo ficticio anterior a la actualización',module:'recepcion',actual:'Consulta histórica de uso',expected:'Conservar el fallo sin inventar una respuesta',status:'failed',lastError:'Revisión histórica no aprobada.',createdBy:'retained_fixture_owner',createdAt:now,updatedAt:now,version:'946bf87b1e18f73adc645fc908a53622d4bf3580',environment:'pilot',messages:[{id:randomUUID(),author:'user',text:'Pregunta ficticia que no obtuvo respuesta publicada.',createdAt:now}]}]);
  await pool.query('INSERT INTO support_usage_days(day,spent_micros,reserved_micros) VALUES(current_date,216375,0)');
  const captured = await capture({ databaseUrl: lab.url('fixture_source'), identity, key, pgBin: lab.bin }); encrypted = captured.encrypted; tables = captured.manifest.tables;
  rows = await fingerprints(pool, tables);
}, { timeout: 120000 });
after(async () => { await pool?.end(); await lab?.close(); key.fill(0); encrypted?.fill(0); });
test('recovered API works with fresh authorization while old work, providers and source stay isolated', { timeout: 240000 }, async () => {
  const proof = await runIsolated({ encrypted, key, identity, bin: lab.bin,expectedCaseId:retainedCaseId,expectedCaseRevision:'946bf87b1e18f73adc645fc908a53622d4bf3580',expectedFailedCaseId:retainedFailedCaseId,expectedFailedCaseRevision:'946bf87b1e18f73adc645fc908a53622d4bf3580' });
  assert.equal(proof.status, 'assistant_remote_functional_restore_verified');
  for (const k of ['recoveredHistoryReadable','budgetConfigurationPreserved','applicationVerified','apiVerified','recoveryHoldEnforced','httpLoopbackOnly','newSecretOnly','importedOutboxStillHeld','importedRowsUnchangedAfterPreparation','caseCreated','caseHistoryReadable','messagesPersisted','retriesIdempotent','caseClosed','ownerBoundaryEnforced','anonymousDenied','budgetWriteDenied','usageReadable','paidAnalysisDenied','networkFenceVerified','temporaryPostgresRemoved','temporaryFilesRemoved']) assert.equal(proof[k], true, k);
  assert.equal(proof.failedHistoryPreserved,true);assert.equal(proof.recoveredFailedCaseRevision,'946bf87b1e18f73adc645fc908a53622d4bf3580');assert.equal(proof.usageLedgerPreserved,true);assert.equal(proof.recoveredHistoryRevision,'946bf87b1e18f73adc645fc908a53622d4bf3580');assert.equal(proof.recoveredConversationId,retainedCaseId);assert.equal(proof.recoveredMessageCount,2);
  assert.equal(proof.importedJobsQuarantined, 1); assert.equal(proof.heldAlerts, 3);
  for (const k of ['sourceDatabaseConnected','workerReceivedStorageCredentials','officialAgentRuntimeExercised','productionActivationVerified','nativeSnapshotRestored']) assert.equal(proof[k], false, k);
  for (const k of ['storageWrites','modelCalls','mailCalls','screenshotsWritten']) assert.equal(proof[k], 0, k);
  assert.deepEqual(await fingerprints(pool, tables), rows);
  assert.ok(!JSON.stringify(proof).includes(key.toString('base64')));
});
test('a corrupt encrypted archive is rejected before PostgreSQL preparation', async () => {
  const broken = Buffer.from(encrypted); broken[broken.length - 1] ^= 1; const progress: string[] = [];
  await assert.rejects(runIsolated({ encrypted: broken, key, identity, bin: lab.bin, progress: s => progress.push(s) }), /ARCHIVE_AUTHENTICATION_FAILED/);
  assert.deepEqual(progress, []);
});
test('a failed application process removes its restored cluster and retains the original fixture', { timeout: 120000 }, async () => {
  await assert.rejects(runIsolated({ encrypted, key, identity, bin: lab.bin, worker: '/nonexistent-assistant-recovery-worker.mjs', tempParent: lab.root }), /worker_failed/);
  assert.deepEqual((await readdir(lab.root)).filter(n => n.startsWith('recovery-lab-')), []);
  assert.deepEqual(await fingerprints(pool, tables), rows);
});
test('database and network guards refuse anything outside the owned socket and loopback port', () => {
  assert.throws(() => ownedUrl('postgresql://owner:secret@original.railway.internal/railway', '/tmp/fake'), /database_not_owned/);
  const f = networkFence('/tmp/fictional', new Set([12345]));
  try { const s = new Socket(); assert.throws(() => s.connect(5432, '127.0.0.1'), /network_denied/); s.destroy(); assert.equal(f.count(), 1); } finally { f.close(); }
});
test('COPY comparison preserves timestamp microseconds across server zones and rejects incomplete payloads', () => {
  const c = { support_runs: new Set(['created_at']) };
  const sql = (v: string) => 'COPY public.support_runs (created_at) FROM stdin;\n' + v + '\n\\.\n';
  assert.deepEqual(copyProof(sql('2026-12-17 21:00:00.123456-03'), c), copyProof(sql('2026-12-18 00:00:00.123456+00'), c));
  assert.notDeepEqual(copyProof(sql('2026-12-18 00:00:00.123456+00'), c), copyProof(sql('2026-12-18 00:00:00.123457+00'), c));
  assert.throws(() => copyProof('COPY public.support_runs (created_at) FROM stdin;\nunfinished', c));
});

test('the lab is inert by default and accepts only its scoped service with an expiring authorization and no source credentials',()=>{
  assert.equal(labEnabled({}),false);assert.equal(labEnabled({RECOVERY_LAB_ENABLED:'false',ASSISTANT_DATABASE_URL:'must-not-be-read'}),false);
  const now=Date.now(),e={NODE_ENV:'production',RECOVERY_LAB_ENABLED:'true',RECOVERY_LAB_CONFIRM:'ISOLATED_CURRENT_ENSAYO_RESTORE_20261220',RAILWAY_PROJECT_ID:'04d6392e-514a-4a35-963e-1322c0671eb7',RAILWAY_ENVIRONMENT_ID:'4d702160-f43b-4fb4-b47d-d5531cfae523',RAILWAY_SERVICE_ID:'9461d72b-39f5-4745-a91b-1297170a0dc9',RECOVERY_LAB_SERVICE_ID:'9461d72b-39f5-4745-a91b-1297170a0dc9',RAILWAY_SERVICE_NAME:'xenia-assistant-functional-recovery-20261218',RECOVERY_LAB_ACCESS_VALID_UNTIL:new Date(now+3600000).toISOString()};
  assert.equal(labEnabled(e,now),true);
  for(const change of [{RECOVERY_LAB_ENABLED:'yes'},{RAILWAY_SERVICE_ID:randomUUID()},{RAILWAY_ENVIRONMENT_ID:randomUUID()},{RECOVERY_LAB_ACCESS_VALID_UNTIL:new Date(now-1).toISOString()},{RECOVERY_LAB_ACCESS_VALID_UNTIL:new Date(now+3*3600000).toISOString()},{ASSISTANT_DATABASE_URL:'postgresql://source.invalid/private'},{OPENAI_API_KEY:'fixture-private'},{RESEND_API_KEY:'fixture-private'},{XENIA_PMS_CLIENT_SECRET:'fixture-private'},{NODE_TLS_REJECT_UNAUTHORIZED:'0'}])assert.throws(()=>labEnabled({...e,...change},now));
});
