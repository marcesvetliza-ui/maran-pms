import {test} from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
// @ts-expect-error disposable owned clusters
import {createDisposableXeniaPostgres} from '../../script/xenia-control-postgres.mjs';
// @ts-expect-error compiled schema
import {exportXeniaPmsSchema} from '../../script/xenia-pms-schema.mjs';
import {provisionProfile} from './d4-bootstrap';
import {startProbe} from './d4-probes';
import {d4Operations} from './d4-authority';
import {fingerprint} from './performance-pms.fixture';

test('PMS storage probes cover all nine operations and roll back their synthetic writes',
  {skip:!process.env.EXECUTIVE_D4_RUNTIME_TEST,timeout:120000},async()=>{
  const left=createDisposableXeniaPostgres(),right=createDisposableXeniaPostgres();
  const a=Object.values(JSON.parse(left.env.XENIA_PROPERTY_DATABASES))[0] as string;
  const b=Object.values(JSON.parse(right.env.XENIA_PROPERTY_DATABASES))[0] as string;
  const source=new pg.Pool({connectionString:a});let probe:ReturnType<typeof startProbe>|undefined;
  try {
    await provisionProfile({rooms:66,sourceUrl:a,historyUrl:b,schema:exportXeniaPmsSchema(),transport:'fixture'});
    const before=await fingerprint(source);
    probe=startProbe(a,66,'fixture');await probe.ready;
    const measured=await probe.call('cycle',[d4Operations]);
    assert.equal(measured.status,'complete');assert.equal(measured.events!.length,9);
    assert.deepEqual(measured.events!.map(x=>x.op),d4Operations);
    assert.ok(measured.events!.every(x=>x.ms>=x.storageMs && x.queries>0));
    assert.deepEqual(await fingerprint(source),before);
    const oracle=await probe.call('oracle');assert.equal(oracle.status,'oracle');
    const value=oracle.result as {days:unknown[];board:unknown[]};
    assert.equal(value.days.length,400);assert.equal(value.board.length,400);
    await probe.call('stop');
  } finally {
    probe?.kill();await source.end();left.close();right.close();
  }
});
