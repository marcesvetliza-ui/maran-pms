import {test} from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {randomUUID} from 'node:crypto';
// @ts-expect-error disposable owned clusters only
import {createDisposableXeniaPostgres} from '../../script/xenia-control-postgres.mjs';
// @ts-expect-error locally compiled schema, no external database
import {exportXeniaPmsSchema} from '../../script/xenia-pms-schema.mjs';
import {checkPreparerUrl,provisionProfile} from './d4-bootstrap';
import {capture,type Metrics} from './d4-runtime';

test('bootstrap refuses a remote preparer without an owned lease and rejects unsupported sizes',()=>{
  assert.throws(()=>checkPreparerUrl('postgresql://lab_preparer:fake@pms-postgres-synthetic.railway.internal:5432/xenia_hotel_a',
    'source','railway-private',66));
  assert.throws(()=>checkPreparerUrl('postgresql://lab_preparer:fake@pms-postgres-synthetic.railway.internal:5432/xenia_hotel_a',
    'source','railway-private',500));
});

test('single-use bootstrap prepares new synthetic instances and minimal reader grants',
  {skip:!process.env.EXECUTIVE_D4_RUNTIME_TEST,timeout:120000},async()=>{
  assert.equal(process.env.NODE_ENV,'test');assert.ok(!process.env.DATABASE_URL);
  const source=createDisposableXeniaPostgres(),historical=createDisposableXeniaPostgres();
  const a=Object.values(JSON.parse(source.env.XENIA_PROPERTY_DATABASES))[0] as string;
  const b=Object.values(JSON.parse(historical.env.XENIA_PROPERTY_DATABASES))[0] as string;
  const options={rooms:66,sourceUrl:a,historyUrl:b,schema:exportXeniaPmsSchema(),transport:'fixture' as const};
  const sourceDb=new pg.Pool({connectionString:a}),historyDb=new pg.Pool({connectionString:b});
  try {
    await assert.rejects(provisionProfile({...options,historyUrl:a}),{message:'independent_clusters_required'});
    assert.equal((await sourceDb.query("SELECT FROM pg_tables WHERE schemaname='public'")).rowCount,0);
    const hotel=await provisionProfile(options);
    assert.equal(hotel.rooms,66);assert.equal(hotel.scope.environment,'synthetic');
    assert.equal(Number((await sourceDb.query('SELECT count(*) FROM rooms WHERE is_active AND NOT is_virtual')).rows[0].count),66);
    const c=new pg.Client({connectionString:hotel.source.url});await c.connect();
    try {
      for(const query of ['SELECT guest_id FROM reservations','SELECT * FROM guests','UPDATE rooms SET status=status WHERE false'])
        await assert.rejects(c.query(query),{code:'42501'});
    } finally {await c.end();}
    const m:Metrics={};
    assert.equal(await capture(hotel.store,hotel.source,{id:randomUUID(),cut:'2027-03-01',purpose:'synthetic-daily'},m),'complete');
    assert.equal(m.sourceClosed,true);
    assert.equal((await historyDb.query('SELECT FROM executive_d4_inputs')).rowCount,1);
    await assert.rejects(provisionProfile(options),{message:'bootstrap_requires_empty_database'});
    assert.equal((await historyDb.query('SELECT FROM executive_d4_inputs')).rowCount,1);
  } finally {
    await sourceDb.end();await historyDb.end();source.close();historical.close();
  }
});
