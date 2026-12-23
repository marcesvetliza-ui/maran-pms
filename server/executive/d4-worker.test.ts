import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
// @ts-expect-error disposable owned clusters only
import {createDisposableXeniaPostgres} from '../../script/xenia-control-postgres.mjs';
// @ts-expect-error schema compiled offline
import {exportXeniaPmsSchema} from '../../script/xenia-pms-schema.mjs';
import {provisionProfile} from './d4-bootstrap';
import {privateAuth,workerServer} from './d4-worker';
import {workerClient} from './d4-client';
import {startProbe} from './d4-probes';
import {paired} from './d4-experiment';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('private worker authorization rejects missing, incorrect and undersized credentials',()=>{
  const s='synthetic-secret-'.repeat(3);
  assert.equal(privateAuth('Bearer '+s,s),true);
  for(const value of [undefined,'Bearer wrong','Basic '+s])assert.equal(privateAuth(value,s),false);
  assert.equal(privateAuth('Bearer short','short'),false);
});

test('HTTP worker completes an isolated cycle and preserves/replays without operational login',
  {skip:!process.env.EXECUTIVE_D4_RUNTIME_TEST,timeout:120000},async()=>{
  const left=createDisposableXeniaPostgres(),right=createDisposableXeniaPostgres();
  const a=Object.values(JSON.parse(left.env.XENIA_PROPERTY_DATABASES))[0] as string;
  const b=Object.values(JSON.parse(right.env.XENIA_PROPERTY_DATABASES))[0] as string;
  const source=new pg.Pool({connectionString:a}),history=new pg.Pool({connectionString:b});
  const secret=randomBytes(32).toString('hex');
  const server=workerServer(secret,Date.now()+90000,true);
  try {
    const hotel=await provisionProfile({rooms:66,sourceUrl:a,historyUrl:b,schema:exportXeniaPmsSchema(),transport:'fixture'});
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
    const address=server.address();assert.ok(address && typeof address==='object');
    const base='http://127.0.0.1:'+address.port;
    const post=(path:string,body:unknown)=>fetch(base+path,{method:'POST',headers:{Authorization:'Bearer '+secret,
      'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(45000)});
    assert.equal((await fetch(base+'/register',{method:'POST'})).status,403);
    assert.equal((await post('/register',hotel)).status,200);
    const job=async(body:unknown)=>{
      const response=await post('/job',body);assert.equal(response.status,200);
      const text=await response.text();
      assert.ok(!text.includes(new URL(hotel.source.url).password));
      const events=text.trim().split('\n').map(x=>JSON.parse(x));
      return {events,result:events.at(-1)};
    };
    assert.equal((await job({rooms:66,kind:'idle'})).result.status,'idle');
    const read=await job({rooms:66,kind:'read',cut:'2027-03-01'});
    assert.equal(read.result.status,'observed',JSON.stringify(read.result));assert.equal(read.result.metrics.sourceClosed,true);
    assert.ok(read.events.some(e=>e.phase==='reading'));
    const key={id:randomUUID(),cut:'2027-03-01',purpose:'synthetic-benchmark'};
    assert.equal((await job({rooms:66,kind:'cycle',key})).result.status,'calculated');
    assert.equal((await history.query('SELECT FROM executive_d4_outputs WHERE capture=$1',[key.id])).rowCount,1);
    const client=workerClient(base,secret,true),probe=startProbe(a,66,'fixture');
    const dest=mkdtempSync(join(tmpdir(),'d4-pairs-'));
    try {
      await probe.ready;
      const result=await paired({rooms:66,kind:'extract',probe,worker:client,captureId:key.id,
        dest,emit:()=>{},firstBillableAt:new Date().toISOString(),end:Date.now()+120000,fixturePairs:3});
      assert.equal(result.pairs.length,3);
      assert.ok(result.pairs.every(x=>x.control.events?.length===27 && x.active.events?.length===27 && x.phaseObserved));
    } finally {await probe.call('stop').catch(()=>probe.kill());rmSync(dest,{recursive:true,force:true});}
    await source.query('ALTER ROLE lab_read_a NOLOGIN');
    const detached=await job({rooms:66,kind:'preserve',key:{...key,id:randomUUID()}});
    assert.equal(detached.result.status,'complete');assert.equal(detached.result.metrics.sourceAlreadyDetached,true);
    assert.equal((await job({rooms:66,kind:'calculate',captureId:key.id,revision:2})).result.status,'calculated');
    assert.equal((await source.query("SELECT FROM pg_stat_activity WHERE usename='lab_read_a'")).rowCount,0);
    assert.equal((await history.query('SELECT FROM executive_d4_inputs')).rowCount,2);
  } finally {
    server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));
    await source.end();await history.end();left.close();right.close();
  }
});
