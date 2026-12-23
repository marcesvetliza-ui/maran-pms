import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { mock } from 'node:test';
import { executiveIdentity } from './base';
import { requireFixture } from './capture-schema';
import { extract, hydrate, projections } from './d1-adapter';
import { algorithm, type HotelInputsV2, type Scope } from './d1-contract';
import { compute, type Source } from './d1-worker';

export type Historical = { url: string; scope: Scope; transport: 'railway-private' | 'fixture' };
export type RemoteSource = Source & { transport: Historical['transport'] };
export type CaptureKey = { id: string; cut: string; purpose: 'synthetic-benchmark' | 'synthetic-daily' };
export type Metrics = { [key: string]: number | boolean | string };
export type Phase = 'reading' | 'sourceClosed' | 'beforeCommit' | 'afterCommit';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const clock = () => performance.now();
const actualNow = Date.now.bind(Date);

// Explicit laboratory schema. Benchmark observations carry their own immutable
// capture identity; they are never disguised as a daily commercial time series.
export const historicalDdl = `
CREATE TABLE executive_d4_site(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),scope jsonb UNIQUE NOT NULL,
 target oid NOT NULL,enabled boolean NOT NULL DEFAULT false,reader name NOT NULL,
 calculator name NOT NULL,expires timestamptz NOT NULL,max_bytes int NOT NULL
 CHECK(max_bytes BETWEEN 1 AND 33554432));
CREATE TABLE executive_d4_inputs(
 scope jsonb NOT NULL REFERENCES executive_d4_site(scope),capture uuid NOT NULL,
 cut date NOT NULL,purpose text NOT NULL CHECK(purpose IN ('synthetic-benchmark','synthetic-daily')),
 attempt uuid UNIQUE NOT NULL,payload jsonb NOT NULL,stored timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(scope,capture),
 CHECK((payload->'scope'=scope AND payload->>'cut'=cut::text AND
 payload->>'contract'='hotel-input/2' AND payload->>'synthetic'='true'
 AND payload->>'origin'='observed') IS TRUE));
CREATE UNIQUE INDEX executive_d4_daily_cut ON executive_d4_inputs(scope,cut)
 WHERE purpose='synthetic-daily';
CREATE TABLE executive_d4_journal(
 scope jsonb NOT NULL REFERENCES executive_d4_site(scope),capture uuid NOT NULL,
 attempt uuid NOT NULL,event text NOT NULL CHECK(event IN ('start','complete','failed','interrupted')),
 reason text,at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(scope,capture,attempt,event));
CREATE UNIQUE INDEX executive_d4_terminal ON executive_d4_journal(scope,capture,attempt) WHERE event<>'start';
CREATE TABLE executive_d4_outputs(
 scope jsonb NOT NULL,capture uuid NOT NULL,algorithm text NOT NULL,revision int NOT NULL CHECK(revision>0),
 reason text NOT NULL CHECK(length(reason)>0),result jsonb NOT NULL,
 computed timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(scope,capture,algorithm,revision),FOREIGN KEY(scope,capture) REFERENCES executive_d4_inputs,
 CHECK((jsonb_array_length(result->'board')=400 AND jsonb_array_length(result->'days')=400) IS TRUE));
CREATE FUNCTION executive_d4_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s public.executive_d4_site%ROWTYPE;
BEGIN
 SELECT * INTO s FROM public.executive_d4_site p WHERE p.scope=NEW.scope
 AND p.target=(SELECT oid FROM pg_database WHERE datname=current_database())
 AND session_user=CASE WHEN TG_TABLE_NAME='executive_d4_outputs' THEN p.calculator ELSE p.reader END FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'fenced' USING ERRCODE='42501'; END IF;
 IF s.enabled AND s.expires>clock_timestamp() THEN RETURN NEW; END IF;
 -- Revocation prevents photographs, but does not erase the failure of an
 -- already-authorized attempt. A new attempt/completion remains forbidden.
 IF TG_TABLE_NAME='executive_d4_journal' THEN
   IF NEW.event IN ('failed','interrupted') AND EXISTS(
     SELECT 1 FROM public.executive_d4_journal j WHERE j.scope=NEW.scope AND j.capture=NEW.capture
     AND j.attempt=NEW.attempt AND j.event='start') AND NOT EXISTS(
     SELECT 1 FROM public.executive_d4_inputs i WHERE i.scope=NEW.scope AND i.capture=NEW.capture)
   THEN RETURN NEW; END IF;
 END IF;
 RAISE EXCEPTION 'fenced' USING ERRCODE='42501';
END $$;
REVOKE ALL ON FUNCTION executive_d4_guard() FROM PUBLIC;
` + ['inputs', 'journal', 'outputs'].map(t => `CREATE TRIGGER executive_d4_insert_guard BEFORE INSERT ON
 executive_d4_${t} FOR EACH ROW EXECUTE FUNCTION executive_d4_guard();`).join('\n');

export function checkConnection(value: string, kind: 'read' | 'store' | 'calc', transport: Historical['transport']) {
  const u = new URL(value);
  if (u.protocol !== 'postgresql:' || !/^lab_(read|store|calc)_[abc]$/.test(u.username) ||
      !u.username.startsWith('lab_' + kind + '_') || !u.password || !/^\/xenia_hotel_[abc]$/.test(u.pathname))
    throw Error('synthetic_connection_required');
  if (transport === 'fixture') {
    if (process.env.RAILWAY_PROJECT_ID) throw Error('local_fixture_on_remote_service');
    const clean = new URL(value); clean.password = '';
    requireFixture(clean.href);
  } else if (transport === 'railway-private') {
    const expected = kind === 'read' ? 'pms-postgres-synthetic.railway.internal' : 'executive-postgres-historical.railway.internal';
    if (u.hostname !== expected || u.port !== '5432' || u.search || u.hash)
      throw Error('private_lab_host_required');
  } else throw Error('transport');
  return u;
}
function checkKey(key: CaptureKey) {
  if (!uuid.test(key.id) || !/^2027-\d\d-\d\d$/.test(key.cut) ||
      !['synthetic-benchmark', 'synthetic-daily'].includes(key.purpose)) throw Error('capture_key');
}
async function policy(c: pg.PoolClient, scope: Scope, calculate = false) {
  if (scope.environment !== 'synthetic' || Object.entries(scope).some(([k,v]) => k !== 'environment' && !uuid.test(v)))
    throw Error('synthetic_scope');
  const p = (await c.query(`SELECT max_bytes FROM public.executive_d4_site WHERE enabled AND scope=$1
    AND expires>clock_timestamp() AND target=(SELECT oid FROM pg_database WHERE datname=current_database())
    AND session_user=CASE WHEN $2 THEN calculator ELSE reader END`, [scope, calculate])).rows[0];
  if (!p) throw Error('historical_authority');
  return p;
}

export async function readOriginal(source: RemoteSource, scope: Scope, cut: string, m: Metrics,
  afterUnits: () => Promise<void> = async () => {}) {
  checkConnection(source.url, 'read', source.transport);
  if (source.context.environment !== 'synthetic') throw Error('source_environment');
  const p = new pg.Pool({ connectionString: source.url, max: 1, connectionTimeoutMillis: 3000,
    application_name: 'executive-d4-synthetic-reader' });
  const begin = clock(), cpu = process.cpuUsage();
  m.sourceOpenAt=actualNow();
  let c: pg.PoolClient | undefined;
  try {
    c = await p.connect(); m.openMs = clock() - begin;m.sourceConnectedAt=actualNow();
    c.on('error', () => {});
    c.query = new Proxy(c.query, { apply(target,self,args) {
      const start = clock();
      const result = Reflect.apply(target,self,args);
      if (!result || typeof result.then !== 'function') throw Error('unmeasured_callback_query');
      return result.finally(() => {
        m.sourceQueries = Number(m.sourceQueries ?? 0) + 1;
        m.sourceSqlClientMs = Number(m.sourceSqlClientMs ?? 0) + clock() - start;
      });
    } });
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout='4s'; SET LOCAL lock_timeout='500ms'; SET LOCAL transaction_timeout='15s'");
    const pin = (await c.query(`SELECT clock_timestamp() observed,pg_backend_pid() pid,
      current_setting('transaction_read_only') ro,current_setting('transaction_isolation') iso,
      (SELECT rolsuper FROM pg_roles WHERE rolname=session_user) privileged`)).rows[0];
    if (pin.ro !== 'on' || pin.iso !== 'repeatable read' || pin.privileged) throw Error('source_isolation');
    const { id, enabled } = await executiveIdentity(c, { ...source.context, authorizeInstance: async x =>
      x.property === scope.property && x.installation === scope.installation && x.dataset === scope.dataset &&
      x.oid === source.oid && x.runtime === source.runtime });
    if (!enabled || id.dataset !== scope.dataset || !(await c.query(`SELECT 1 FROM executive_capture_access
      WHERE principal=session_user AND allowed AND origin=(SELECT oid FROM pg_database WHERE datname=current_database())`)).rowCount)
      throw Error('source_authority');
    const writes = await c.query(`SELECT bool_or(has_table_privilege(session_user,t,'INSERT,UPDATE,DELETE,TRUNCATE')) allowed
      FROM unnest($1::text[]) t`, [projections.map(x => 'public.' + x.table)]);
    if (writes.rows[0].allowed) throw Error('source_write_privilege');
    const extractStart = clock();m.extractBeginAt=actualNow();
    const input = await extract(c, scope, cut, pin.observed.toISOString(), afterUnits);
    m.extractMs = clock() - extractStart;m.extractEndAt=actualNow();
    await c.query('COMMIT');
    m.sourcePid = pin.pid;
    const socket = (c as pg.PoolClient & { connection: { stream: { bytesRead: number; bytesWritten: number } } }).connection.stream;
    m.sourceRxBytes = socket.bytesRead; m.sourceTxBytes = socket.bytesWritten;
    return input;
  } catch (error) {
    if (c) await c.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    const start = clock();
    let closed: Promise<void> | undefined;
    if (c) closed = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('source_close_timeout')), 3000);
      c!.once('end', () => { clearTimeout(timer); resolve(); });
    });
    c?.release(true); await p.end(); await closed;
    const used = process.cpuUsage(cpu);
    Object.assign(m, { closeMs: clock() - start, sourceWindowMs: clock() - begin,
      sourceClosed: true, sourceCloseAt:actualNow(),sourceCpuMs: (used.user + used.system) / 1000 });
  }
}

async function captureUsing(h: Historical, key: CaptureKey, m: Metrics,
  supply:()=>Promise<HotelInputsV2>,
  fault?: 'extraction' | 'beforeCommit' | 'afterCommit',
  observe: (phase: Phase, metrics: Metrics) => Promise<void> = async () => {}) {
  checkKey(key); checkConnection(h.url, 'store', h.transport);
  const p = new pg.Pool({ connectionString: h.url, max: 1, connectionTimeoutMillis: 3000 });
  let c: pg.PoolClient;
  try { c = await p.connect(); } catch (error) { await p.end(); throw error; }
  c.on('error', () => {});
  const attempt = randomUUID(); let started = false, committed = false;
  const log = (event: string, reason?: string) => c.query(`INSERT INTO executive_d4_journal
    (scope,capture,attempt,event,reason) VALUES($1,$2,$3,$4,$5)`, [h.scope, key.id, attempt, event, reason]);
  try {
    await c.query("SET statement_timeout='4s'; SET lock_timeout='500ms'; SET transaction_timeout='15s'");
    const limits = await policy(c, h.scope);
    if (!(await c.query('SELECT pg_try_advisory_lock(204,hashtext($1)) ok', [key.id])).rows[0].ok) return 'busy';
    const prior = (await c.query('SELECT cut::text,purpose FROM executive_d4_inputs WHERE scope=$1 AND capture=$2', [h.scope, key.id])).rows[0];
    if (prior) {
      if (prior.cut !== key.cut || prior.purpose !== key.purpose) throw Error('capture_identity_reused');
      return 'duplicate';
    }
    await c.query(`INSERT INTO executive_d4_journal(scope,capture,attempt,event,reason)
      SELECT scope,capture,attempt,'interrupted','restart' FROM executive_d4_journal WHERE scope=$1 AND capture=$2
      GROUP BY scope,capture,attempt HAVING count(*)=1 AND bool_or(event='start')`, [h.scope, key.id]);
    const count = Number((await c.query("SELECT count(*) FROM executive_d4_journal WHERE scope=$1 AND capture=$2 AND event='start'", [h.scope,key.id])).rows[0].count);
    if (count >= 3) return 'exhausted';
    await log('start'); started = true;
    const input = await supply();
    if (m.sourceClosed !== true || !isDeepStrictEqual(input.scope, h.scope)) throw Error('source_not_closed');
    await observe('sourceClosed',m);
    const serialization = clock();
    const body = JSON.stringify(input);
    m.serializeMs = clock() - serialization; m.inputBytes = Buffer.byteLength(body);
    if (Number(m.inputBytes) > limits.max_bytes || !input.data.units.length) throw Error('input_limit');
    const start = clock();
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    await policy(c, h.scope);
    await c.query(`INSERT INTO executive_d4_inputs(scope,capture,cut,purpose,attempt,payload) VALUES($1,$2,$3,$4,$5,$6)`,
      [h.scope,key.id,key.cut,key.purpose,attempt,body]);
    await observe('beforeCommit',m);
    if (fault === 'beforeCommit') throw Error('synthetic_interruption');
    await log('complete'); await c.query('COMMIT'); committed = true;
    m.preserveMs = clock() - start;
    await observe('afterCommit',m);
    if (fault === 'afterCommit') throw Error('synthetic_lost_reply');
    return 'complete';
  } catch (error) {
    if (!committed) {
      await c.query('ROLLBACK');
      const reasons=['source_authority','historical_authority','input_limit','source_not_closed','synthetic_interruption'];
      const reason=error instanceof Error && reasons.includes(error.message)?error.message:'capture_failed';
      if (started) await log('failed', reason);
    }
    throw error;
  } finally { c.release(true); await p.end(); }
}

export function capture(h:Historical,source:RemoteSource,key:CaptureKey,m:Metrics,
  fault?:'extraction'|'beforeCommit'|'afterCommit',
  observe:(phase:Phase,metrics:Metrics)=>Promise<void>=async()=>{}) {
  return captureUsing(h,key,m,()=>readOriginal(source,h.scope,key.cut,m,async()=>{
    await observe('reading',m);
    if(fault==='extraction')throw Error('synthetic_interruption');
  }),fault,observe);
}

/** Separate preservation benchmark: the observation time stays unchanged and
 * the record is explicitly labelled as a benchmark, never a new daily photo. */
export function preserveObserved(h:Historical,input:HotelInputsV2,key:CaptureKey,m:Metrics) {
  if(key.purpose!=='synthetic-benchmark' || input.cut!==key.cut || input.origin!=='observed' ||
    input.synthetic!==true || input.contract!=='hotel-input/2')throw Error('detached_input_required');
  m.sourceClosed=true;m.sourceAlreadyDetached=true;
  return captureUsing(h,key,m,async()=>input);
}

// A fresh calculator process receives only this historical URL, never source credentials.
export async function calculate(h: Historical, captureId: string, revision: number, m: Metrics) {
  checkConnection(h.url, 'calc', h.transport);
  if (!uuid.test(captureId) || !Number.isSafeInteger(revision) || revision < 1 ||
      process.env.DATABASE_URL !== h.url || process.env.PGHOST || process.env.D4_SOURCE_URL) throw Error('calculator_context');
  const { pool, withRepeatableReadDatabaseTransaction } = await import('../db');
  let pinned!: pg.PoolClient; pool.once('acquire', c => { pinned = c; });
  const start = clock();
  try {
    return await withRepeatableReadDatabaseTransaction(async () => {
      const c = pinned;
      await c.query("SET LOCAL statement_timeout='4s'; SET LOCAL lock_timeout='500ms'; SET LOCAL transaction_timeout='15s'");
      await policy(c,h.scope,true);
      const key = [h.scope,captureId,algorithm,revision];
      if (!(await c.query('SELECT pg_try_advisory_xact_lock(205,hashtext($1)) ok',[captureId+':'+revision])).rows[0].ok)
        return 'busy';
      if ((await c.query('SELECT 1 FROM executive_d4_outputs WHERE scope=$1 AND capture=$2 AND algorithm=$3 AND revision=$4',key)).rowCount) return 'duplicate';
      const input: HotelInputsV2 = (await c.query('SELECT payload FROM executive_d4_inputs WHERE scope=$1 AND capture=$2',[h.scope,captureId])).rows[0]?.payload;
      if (!input || !isDeepStrictEqual(input.scope,h.scope)) throw Error('historical_identity');
      mock.timers.enable({apis:['Date'],now:Date.parse(input.cut+'T07:30Z')});
      await hydrate(c,input);
      const result = await compute(c,input.cut);
      await c.query(`INSERT INTO public.executive_d4_outputs(scope,capture,algorithm,revision,reason,result)
        VALUES($1,$2,$3,$4,$5,$6)`,[...key,revision===1?'original synthetic calculation':'explicit synthetic benchmark replay',result]);
      Object.assign(m,{calculateMs:clock()-start,resultBytes:Buffer.byteLength(JSON.stringify(result))});
      return 'calculated';
    });
  } finally { mock.timers.reset(); await pool.end(); }
}
