import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
// @ts-expect-error Creates an owned Unix-only disposable cluster.
import { createDisposableXeniaPostgres } from '../../script/xenia-control-postgres.mjs';
// @ts-expect-error Pure schema exporter with no database connection.
import { exportXeniaPmsSchema } from '../../script/xenia-pms-schema.mjs';
import { readXeniaPmsConfig } from './config';
import { setupXeniaPms } from './setup';
import { prepareCommercialPms } from './commercial-cli';
import { assertCommercialSchema } from './commercial-schema';

let fixture: ReturnType<typeof createDisposableXeniaPostgres>, root: pg.Pool;
const schema = exportXeniaPmsSchema();
before(() => { fixture=createDisposableXeniaPostgres();root=new pg.Pool({connectionString:fixture.env.XENIA_CONTROL_DATABASE_URL}); });
after(async () => {await root?.end();fixture?.close();});
async function installation(enabled=false) {
 const name='commercial_'+randomUUID().replaceAll('-','');await root.query(`CREATE DATABASE "${name}"`);
 const url=new URL(fixture.env.XENIA_CONTROL_DATABASE_URL);url.pathname='/'+name;
 const env={NODE_ENV:'test',DATABASE_URL:url.href,SESSION_SECRET:randomBytes(40).toString('hex'),
  XENIA_PMS_TEMPLATE:'custom',XENIA_PMS_MODE:'commercial_validation',XENIA_PMS_OPERATIONS_ENABLED:'true',
  XENIA_PMS_COMMERCIAL_MODULES_ENABLED:String(enabled),XENIA_PMS_PROPERTY_NAME:'Hotel propio Costa',
  XENIA_PMS_PROPERTY_ID:randomUUID(),XENIA_PMS_CLIENT_ID:randomUUID(),XENIA_PMS_CLIENT_SECRET:randomBytes(40).toString('hex'),
  XENIA_PMS_ORIGIN:'http://127.0.0.1:5191',XENIA_CONTROL_ORIGIN:'http://127.0.0.1:4186'};
 const config=readXeniaPmsConfig(env)!;await setupXeniaPms(config,schema);
 return {env,config:{...config,commercialModulesEnabled:true},pool:new pg.Pool({connectionString:url.href})};
}
test('preview changes nothing; explicit preparation retains property records, settings and revoked grants',async()=>{
 const {config,pool}=await installation();try{
  await pool.query("UPDATE system_settings SET value='Identidad propia' WHERE key='hotel_name'");
  const before=(await pool.query('SELECT * FROM system_settings ORDER BY key')).rows;
  assert.equal((await prepareCommercialPms(config,schema)).status,'commercial_modules_preview');
  assert.equal((await pool.query("SELECT to_regclass('xenia_pms.commercial_schema') AS present")).rows[0].present,null);
  await assert.rejects(setupXeniaPms(config,schema),/preparación explícita/);
  assert.equal((await prepareCommercialPms(config,schema,true)).applied,true);
  await assertCommercialSchema(pool);await setupXeniaPms(config,schema);
  assert.deepEqual((await pool.query('SELECT * FROM system_settings ORDER BY key')).rows,before);
  assert.equal((await pool.query('SELECT count(*) FROM groups')).rows[0].count,'0');
  assert.equal((await pool.query('SELECT count(*) FROM account_movements')).rows[0].count,'0');
  assert.equal((await pool.query("SELECT count(*) FROM role_permissions WHERE role='admin' AND resource_key='sidebar:/groups'")).rows[0].count,'1');
  await pool.query("DELETE FROM role_permissions WHERE role='admin' AND resource_key='sidebar:/groups'");
  await pool.query("SELECT setval('folio_seq_group',83,true)");
  assert.equal((await prepareCommercialPms(config,schema,true)).applied,false);
  assert.equal((await pool.query("SELECT count(*) FROM role_permissions WHERE role='admin' AND resource_key='sidebar:/groups'")).rows[0].count,'0');
  assert.equal((await pool.query('SELECT last_value FROM folio_seq_group')).rows[0].last_value,'83');
 }finally{await pool.end();}
});
test('fresh enabled installations use common grants without importing historical business data',async()=>{
 const {config,pool}=await installation(true);try{
  await assertCommercialSchema(pool);assert.equal((await prepareCommercialPms(config,schema,true)).applied,false);
  for(const table of ['groups','companies','agencies','presupuestos','account_movements','cc_receipt_operations'])
   assert.equal((await pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count,'0',table);
 }finally{await pool.end();}
});
test('concurrent explicit applications run once',async()=>{
 const {config,pool}=await installation();try{
  const results=await Promise.all([prepareCommercialPms(config,schema,true),prepareCommercialPms(config,schema,true)]);
  assert.equal(results.filter(result=>result.applied).length,1);await assertCommercialSchema(pool);
 }finally{await pool.end();}
});
test('an incompatible pre-existing table rolls back all additive changes',async()=>{
 const {config,pool}=await installation();try{
  await pool.query('CREATE TABLE cc_receipt_operations(request_id text PRIMARY KEY)');
  await assert.rejects(prepareCommercialPms(config,schema,true),/esquema comercial/);
  assert.equal((await pool.query("SELECT to_regclass('xenia_pms.commercial_schema') AS present")).rows[0].present,null);
  assert.equal((await pool.query("SELECT to_regclass('public.group_reservation_imports') AS present")).rows[0].present,null);
 }finally{await pool.end();}
});
test('a journal never masks a replaced unique index or changed digest',async()=>{
 const {config,pool}=await installation(true);try{
  await pool.query('ALTER TABLE cc_receipt_operations DROP CONSTRAINT cc_receipt_operations_pkey');
  await pool.query('CREATE UNIQUE INDEX cc_receipt_operations_pkey ON cc_receipt_operations(actor_id)');
  await assert.rejects(prepareCommercialPms(config,schema),/índice comercial/);
  await pool.query('DROP INDEX cc_receipt_operations_pkey;ALTER TABLE cc_receipt_operations ADD PRIMARY KEY(request_id)');
  await pool.query("UPDATE xenia_pms.commercial_schema SET digest='changed'");
  await assert.rejects(prepareCommercialPms(config,schema),/migración explícita/);
 }finally{await pool.end();}
});
test('wrong property, unknown schema, disabled capability and frozen recovery refuse preparation',async()=>{
 const {config,pool}=await installation();try{
  await assert.rejects(prepareCommercialPms({...config,propertyId:randomUUID()},schema,true));
  await assert.rejects(prepareCommercialPms(config,schema+'\n',true),/modelo compilado/);
  await assert.rejects(prepareCommercialPms({...config,commercialModulesEnabled:false},schema,true));
  await pool.query("UPDATE xenia_pms.recovery_state SET state='frozen'");
  await assert.rejects(prepareCommercialPms(config,schema,true));
  assert.equal((await pool.query("SELECT to_regclass('xenia_pms.commercial_schema') AS present")).rows[0].present,null);
 }finally{await pool.end();}
});
test('compiled CLI is read-only by default and requires the property for application',async()=>{
 const {config,env,pool}=await installation();try{
  const run=(args:string[])=>spawnSync(process.execPath,['dist/xenia-pms/commercial-modules.js',...args],{
   env:{...env,PATH:process.env.PATH,XENIA_PMS_COMMERCIAL_MODULES_ENABLED:'true'},encoding:'utf8',timeout:20000});
  const preview=run([]);assert.equal(preview.status,0,preview.stderr);assert.equal(JSON.parse(preview.stdout).status,'commercial_modules_preview');
  assert.notEqual(run(['--apply']).status,0);
  const apply=run(['--apply','--confirm-property',config.propertyId]);assert.equal(apply.status,0,apply.stderr);
  await assertCommercialSchema(pool);
 }finally{await pool.end();}
});
