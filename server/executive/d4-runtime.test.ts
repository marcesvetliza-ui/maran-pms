import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { fork } from 'node:child_process';
import pg from 'pg';
// @ts-expect-error shared disposable laboratory helper
import { createDisposableXeniaPostgres } from '../../script/xenia-control-postgres.mjs';
// @ts-expect-error schema compiled locally, no database connection
import { exportXeniaPmsSchema } from '../../script/xenia-pms-schema.mjs';
import { setup, fingerprint } from './performance-pms.fixture';
import { compute } from './d1-worker';
import { projections } from './d1-adapter';
import type { Scope } from './d1-contract';
import { capture, readOriginal, checkConnection, historicalDdl,preserveObserved,
  type RemoteSource, type Historical, type Metrics, type CaptureKey, type Phase } from './d4-runtime';

const scope = (): Scope => ({ customer: randomUUID(), property: randomUUID(), installation: randomUUID(),
  dataset: randomUUID(), generation: randomUUID(), environment: 'synthetic' });
const scopedUrl = (url: string, role: string, password: string) => {
  const u = new URL(url); u.username = role; u.password = password; return u.href;
};
function calculator(historical: Historical, id: string, revision = 1): Promise<{ status: string; metrics: Metrics }> {
  const child = fork(new URL('./d4-calc.fixture.ts',import.meta.url), [], {
    execArgv: ['--import','tsx'], stdio: ['ignore','ignore','ignore','ipc'],
    env: { PATH: process.env.PATH, NODE_ENV: 'test', DATABASE_URL: historical.url }
  });
  return new Promise((resolve,reject) => {
    let reply: { status: string; metrics: Metrics } | undefined;
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(Error('calculator timeout')); },30000);
    child.on('message',m => { reply = m as typeof reply; });
    child.on('error',reject);
    child.once('exit',() => { clearTimeout(timer); if (reply) resolve(reply); else reject(Error('calculator exited without evidence')); });
    child.send({ historical,id,revision });
  });
}

test('connection guards refuse public or unrelated sources before connecting', () => {
  const privateUrl = 'postgresql://lab_read_a:synthetic@pms-postgres-synthetic.railway.internal:5432/xenia_hotel_a';
  assert.doesNotThrow(() => checkConnection(privateUrl,'read','railway-private'));
  for (const value of [privateUrl.replace('pms-postgres-synthetic.railway.internal','maranpms.com.ar'),
    privateUrl.replace('lab_read_a','postgres'),privateUrl.replace(':synthetic@','@'),
    privateUrl.replace('/xenia_hotel_a','/other'),privateUrl+'?sslmode=disable'])
    assert.throws(() => checkConnection(value,'read','railway-private'));
  assert.throws(() => checkConnection(privateUrl,'store','railway-private'));
});

test('portable capture preserves raw inputs, disconnects, and replays with source revoked',
  { skip: !process.env.EXECUTIVE_D4_RUNTIME_TEST, timeout: 180000 }, async t => {
  assert.equal(process.env.NODE_ENV,'test'); assert.ok(!process.env.DATABASE_URL);
  const left = createDisposableXeniaPostgres(),right = createDisposableXeniaPostgres();
  const a: string = Object.values(JSON.parse(left.env.XENIA_PROPERTY_DATABASES))[0] as string;
  const b: string = Object.values(JSON.parse(right.env.XENIA_PROPERTY_DATABASES))[0] as string;
  const sourceDb = new pg.Pool({connectionString:a}),historyDb = new pg.Pool({connectionString:b});
  let enginePool: pg.Pool | undefined;
  try {
    const owner = userInfo().username;
    assert.match(owner,/^[a-z_][a-z_0-9-]*$/);
    for (const cluster of [left,right]) writeFileSync(cluster.base+'/data/pg_hba.conf',
      'local all '+owner+' peer\nlocal all all scram-sha-256\n');
    for (const db of [sourceDb,historyDb]) {
      await db.query('SELECT pg_reload_conf()');
      await db.query('CREATE ROLE executive_lab_worker NOLOGIN');
      for (const name of ['xenia_hotel_a','xenia_hotel_b','xenia_hotel_c','xenia_control','postgres','template1'])
        await db.query('REVOKE CONNECT,TEMP ON DATABASE '+name+' FROM PUBLIC');
    }
    const id = scope();
    const {job} = await setup(66,sourceDb,exportXeniaPmsSchema(),id.dataset,id.property,id.installation);
    const p = [0,1,2].map(() => randomBytes(24).toString('hex'));
    await sourceDb.query(`CREATE ROLE lab_read_a LOGIN PASSWORD '${p[0]}' CONNECTION LIMIT 1;
      GRANT CONNECT ON DATABASE xenia_hotel_a TO lab_read_a;
      GRANT USAGE ON SCHEMA xenia_pms TO lab_read_a;
      GRANT SELECT ON xenia_pms.installation,xenia_pms.recovery_schema,xenia_pms.recovery_state,
      executive_identity,executive_control,executive_permissions,executive_capture_access TO lab_read_a;
      INSERT INTO executive_capture_access SELECT 'lab_read_a',true,oid FROM pg_database WHERE datname=current_database();`+
      projections.map(x => 'GRANT SELECT ('+x.columns+') ON '+x.table+' TO lab_read_a;').join('\n'));
    await historyDb.query(historicalDdl+`
      CREATE ROLE lab_store_a LOGIN PASSWORD '${p[1]}' CONNECTION LIMIT 2;
      CREATE ROLE lab_calc_a LOGIN PASSWORD '${p[2]}' CONNECTION LIMIT 1;
      GRANT CONNECT ON DATABASE xenia_hotel_a TO lab_store_a,lab_calc_a;
      GRANT TEMP ON DATABASE xenia_hotel_a TO lab_calc_a;
      GRANT SELECT ON executive_d4_site,executive_d4_inputs TO lab_store_a,lab_calc_a;
      GRANT SELECT,INSERT ON executive_d4_journal TO lab_store_a;
      GRANT INSERT ON executive_d4_inputs TO lab_store_a;
      GRANT SELECT,INSERT ON executive_d4_outputs TO lab_calc_a;`);
    await historyDb.query(`INSERT INTO executive_d4_site(scope,target,enabled,reader,calculator,expires,max_bytes)
      SELECT $1,oid,true,'lab_store_a','lab_calc_a',clock_timestamp()+interval '15 minutes',33554432
      FROM pg_database WHERE datname=current_database()`,[id]);
    const config = job(0);
    const source: RemoteSource = { url:scopedUrl(a,'lab_read_a',p[0]),context:config.lab.context,...config.origin,transport:'fixture' };
    const history: Historical = {url:scopedUrl(b,'lab_store_a',p[1]),scope:id,transport:'fixture'};
    const calc: Historical = {...history,url:scopedUrl(b,'lab_calc_a',p[2])};
    const key = (): CaptureKey => ({id:randomUUID(),cut:'2027-03-01',purpose:'synthetic-benchmark'});
    const before = await fingerprint(sourceDb);
    process.env.DATABASE_URL = a;
    const engine = await import('../db'); enginePool = engine.pool;
    let pinned!: pg.PoolClient; engine.pool.once('acquire',c => {pinned=c;});
    t.mock.timers.enable({apis:['Date'],now:Date.parse('2027-03-01T07:30Z')});
    const oracle = await engine.withReadOnlyDatabaseTransaction(() => compute(pinned,'2027-03-01'));
    t.mock.timers.reset();
    delete process.env.DATABASE_URL;

    await t.test('one consistent source snapshot survives a concurrent category change',async () => {
      const m: Metrics = {};
      const input = await readOriginal(source,id,'2027-03-01',m,async () => {
        await sourceDb.query("UPDATE room_types SET name='changed later' WHERE id='t1'");
      });
      assert.equal(m.sourceClosed,true);
      assert.notEqual(input.data.categories.find(x=>x.id==='t1')!.name,'changed later');
      await sourceDb.query("UPDATE room_types SET name='Clase 1' WHERE id='t1'");
    });
    const original = key(),m: Metrics = {};
    await t.test('capture is atomic, idempotent and does not retain the source connection',async () => {
      assert.equal(await capture(history,source,original,m),'complete');
      assert.equal(m.sourceClosed,true);
      assert.equal((await sourceDb.query("SELECT FROM pg_stat_activity WHERE usename='lab_read_a'")).rowCount,0);
      assert.equal(await capture(history,source,original,{}),'duplicate');
      await assert.rejects(capture(history,source,{...original,cut:'2027-03-02'},{}));
      const input = (await historyDb.query('SELECT payload FROM executive_d4_inputs WHERE capture=$1',[original.id])).rows[0].payload;
      assert.equal(input.contract,'hotel-input/2');
      assert.equal(input.scope.dataset,id.dataset);
      assert.ok(!JSON.stringify(input).includes(p[0]));
    });
    await t.test('concurrent capture commits a single complete observation',async () => {
      const k = key();
      const outcomes = await Promise.all([capture(history,source,k,{}),capture(history,source,k,{})]);
      assert.equal(outcomes.filter(x=>x==='complete').length,1);
      assert.ok(outcomes.every(x=>['complete','busy','duplicate'].includes(x)));
      assert.equal((await historyDb.query('SELECT FROM executive_d4_inputs WHERE capture=$1',[k.id])).rowCount,1);
    });
    await t.test('failed extraction and failed preservation leave evidence without partial input',async () => {
      for (const fault of ['extraction','beforeCommit'] as const) {
        const k = key(); await assert.rejects(capture(history,source,k,{},fault));
        assert.equal((await historyDb.query('SELECT FROM executive_d4_inputs WHERE capture=$1',[k.id])).rowCount,0);
        assert.equal((await historyDb.query("SELECT FROM executive_d4_journal WHERE capture=$1 AND event='failed'",[k.id])).rowCount,1);
        assert.equal(await capture(history,source,k,{}),'complete');
      }
      const k = key(); await assert.rejects(capture(history,source,k,{},'afterCommit'));
      assert.equal(await capture(history,source,k,{}),'duplicate');
    });
    await t.test('SIGKILL during extraction, before COMMIT and after COMMIT recovers coherently',async () => {
      for (const phase of ['reading','beforeCommit','afterCommit'] as Phase[]) {
        const k = key();
        const child = fork(new URL('./d4-capture.fixture.ts',import.meta.url),[],{
          execArgv:['--import','tsx'],stdio:['ignore','ignore','ignore','ipc'],
          env:{PATH:process.env.PATH,NODE_ENV:'test'}
        });
        await new Promise<void>((resolve,reject) => {
          const timer = setTimeout(() => {child.kill('SIGKILL');reject(Error('capture fixture timeout'));},30000);
          child.once('error',reject);
          child.on('message',message => {
            const m = message as {phase?:Phase;metrics:Metrics};
            if (m.phase === phase) {
              if (phase !== 'reading') assert.equal(m.metrics.sourceClosed,true);
              child.kill('SIGKILL');
            }
          });
          child.once('exit',(_code,signal) => {clearTimeout(timer);if(signal==='SIGKILL')resolve();else reject(Error('capture did not reach the interruption point'));});
          child.send({historical:history,source,key:k,pause:phase});
        });
        const until = performance.now()+2000;
        for (const [db,role] of [[sourceDb,'lab_read_a'],[historyDb,'lab_store_a']] as const) {
          let n: number;
          do {
            n = Number((await db.query('SELECT count(*) FROM pg_stat_activity WHERE usename=$1',[role])).rows[0].count);
            if (n) await new Promise(resolve=>setTimeout(resolve,20));
          } while (n && performance.now()<until);
          assert.equal(n,0,'terminated capture connections must close');
        }
        const completed = phase === 'afterCommit';
        assert.equal((await historyDb.query('SELECT FROM executive_d4_inputs WHERE capture=$1',[k.id])).rowCount,Number(completed));
        assert.equal(await capture(history,source,k,{}),completed?'duplicate':'complete');
        if (!completed) assert.equal((await historyDb.query("SELECT FROM executive_d4_journal WHERE capture=$1 AND event='interrupted'",[k.id])).rowCount,1);
      }
    });
    await t.test('calculation remains equivalent when operational login is revoked',async () => {
      await sourceDb.query('ALTER ROLE lab_read_a NOLOGIN');
      const input=(await historyDb.query('SELECT payload FROM executive_d4_inputs WHERE capture=$1',[original.id])).rows[0].payload;
      const detached:Metrics={};
      assert.equal(await preserveObserved(history,input,key(),detached),'complete');
      assert.equal(detached.sourceAlreadyDetached,true);assert.equal(detached.sourcePid,undefined);
      assert.equal((await calculator(calc,original.id)).status,'calculated');
      const result = (await historyDb.query('SELECT result FROM executive_d4_outputs WHERE capture=$1',[original.id])).rows[0].result;
      assert.deepEqual(result,oracle);
      assert.equal(result.days.length,400); assert.equal(result.board.length,400);
      assert.equal((await calculator(calc,original.id)).status,'duplicate');
      assert.equal((await calculator(calc,original.id,2)).status,'calculated');
      await sourceDb.query('ALTER ROLE lab_read_a LOGIN');
    });
    await t.test('revocation after extraction aborts preservation while retaining the failed attempt',async()=>{
      const k=key();
      await assert.rejects(capture(history,source,k,{},undefined,async phase=>{
        if(phase==='sourceClosed')await historyDb.query('UPDATE executive_d4_site SET enabled=false');
      }));
      assert.equal((await historyDb.query('SELECT FROM executive_d4_inputs WHERE capture=$1',[k.id])).rowCount,0);
      const journal=(await historyDb.query('SELECT event,reason FROM executive_d4_journal WHERE capture=$1 ORDER BY at',[k.id])).rows;
      assert.deepEqual(journal.map(x=>x.event),['start','failed']);
      assert.equal(journal[1].reason,'historical_authority');
      await historyDb.query('UPDATE executive_d4_site SET enabled=true');
    });
    await t.test('history remains immutable for ordinary technical roles',async () => {
      for (const url of [history.url,calc.url]) {
        const c = new pg.Client({connectionString:url}); await c.connect();
        try {
          for (const table of ['inputs','outputs','journal','site'])
            for (const query of ['DELETE FROM executive_d4_'+table+' WHERE false','TRUNCATE executive_d4_'+table])
              await assert.rejects(c.query(query),{code:'42501'});
        } finally { await c.end(); }
      }
      assert.deepEqual(await fingerprint(sourceDb),before);
    });
    await t.test('disabled history does not query the source',async () => {
      await historyDb.query('UPDATE executive_d4_site SET enabled=false');
      const metrics: Metrics = {};
      await assert.rejects(capture(history,source,key(),metrics));
      assert.equal(metrics.sourcePid,undefined);
      assert.equal((await sourceDb.query("SELECT FROM pg_stat_activity WHERE usename='lab_read_a'")).rowCount,0);
    });
  } finally {
    t.mock.timers.reset(); delete process.env.DATABASE_URL;
    await enginePool?.end(); await sourceDb.end(); await historyDb.end(); left.close(); right.close();
  }
});
