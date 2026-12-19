import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import pg from 'pg';
// @ts-expect-error Own Unix-only disposable PostgreSQL, never an operating URL.
import {createDisposableXeniaPostgres} from '../../script/xenia-control-postgres.mjs';
// @ts-expect-error Pure SQL model exporter.
import {exportXeniaPmsSchema} from '../../script/xenia-pms-schema.mjs';
import {readXeniaPmsConfig} from './config';
import {setupXeniaPms} from './setup';
import {prepareOperationalModulesPms} from './operational-modules-cli';
import {assertOperationalModules} from './operational-modules-schema';
import {operationalModuleRequest} from '../../shared/xeniaOperationalModules';
let fixture:ReturnType<typeof createDisposableXeniaPostgres>,root:pg.Pool;
const schema=exportXeniaPmsSchema();
before(()=>{fixture=createDisposableXeniaPostgres();root=new pg.Pool({connectionString:fixture.env.XENIA_CONTROL_DATABASE_URL});});
after(async()=>{await root?.end();fixture?.close();});
async function installation(housekeeping=false,maintenance=false){
 const name='modules_'+randomUUID().replaceAll('-','');await root.query(`CREATE DATABASE "${name}"`);const url=new URL(fixture.env.XENIA_CONTROL_DATABASE_URL);url.pathname='/'+name;
 const env={NODE_ENV:'test',DATABASE_URL:url.href,SESSION_SECRET:randomBytes(40).toString('hex'),XENIA_PMS_TEMPLATE:'custom',XENIA_PMS_MODE:'commercial_validation',XENIA_PMS_OPERATIONS_ENABLED:'true',XENIA_PMS_DAILY_REPORT_ENABLED:'true',XENIA_PMS_HOUSEKEEPING_ENABLED:String(housekeeping),XENIA_PMS_MAINTENANCE_ENABLED:String(maintenance),XENIA_PMS_PROPERTY_NAME:'Propiedad del módulo',XENIA_PMS_PROPERTY_ID:randomUUID(),XENIA_PMS_CLIENT_ID:randomUUID(),XENIA_PMS_CLIENT_SECRET:randomBytes(40).toString('hex'),XENIA_PMS_ORIGIN:'http://127.0.0.1:5191',XENIA_CONTROL_ORIGIN:'http://127.0.0.1:4186'};
 const config=readXeniaPmsConfig(env)!;await setupXeniaPms(config,schema);return {env,config,pool:new pg.Pool({connectionString:url.href})};
}
test('preview is read-only; explicit module preparation preserves data, settings and revoked grants',async()=>{
 const {config:base,pool}=await installation();const config={...base,housekeepingEnabled:true,maintenanceEnabled:true};try{
  const settings=(await pool.query('SELECT * FROM system_settings ORDER BY key')).rows;
  assert.equal((await prepareOperationalModulesPms(config,schema)).status,'operational_modules_preview');
  for(const table of ['xenia_pms.operational_module_schema','public.maintenance_equipment'])assert.equal((await pool.query('SELECT to_regclass($1) AS present',[table])).rows[0].present,null);
  await assert.rejects(setupXeniaPms(config,schema),/preparación explícita/);
  const r=await prepareOperationalModulesPms(config,schema,true);assert.ok(r.modules.every(m=>m.applied));await assertOperationalModules(pool,config);await setupXeniaPms(config,schema);
  assert.deepEqual((await pool.query('SELECT * FROM system_settings ORDER BY key')).rows,settings);
  for(const table of ['rooms','reservations','guests','payments','charges'])assert.equal((await pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count,'0');
  assert.equal((await pool.query("SELECT count(*) FROM role_permissions WHERE role='xenia_viewer' AND resource_key IN ('sidebar:/housekeeping','sidebar:/maintenance')")).rows[0].count,'0');
  await pool.query("DELETE FROM role_permissions WHERE role='reception' AND resource_key='sidebar:/housekeeping'");
  const again=await Promise.all([prepareOperationalModulesPms(config,schema,true),prepareOperationalModulesPms(config,schema,true)]);assert.ok(again.every(r=>r.modules.every(m=>!m.applied)));
  await setupXeniaPms(config,schema);assert.equal((await pool.query("SELECT count(*) FROM role_permissions WHERE role='reception' AND resource_key='sidebar:/housekeeping'")).rows[0].count,'0');
  await pool.query("UPDATE xenia_pms.recovery_state SET state='frozen'");
  await assert.rejects(pool.query("INSERT INTO maintenance_equipment(name,location)VALUES('No permitido','Local')"),/recuperación/);
  await assert.rejects(pool.query("DELETE FROM xenia_pms.operational_module_schema"),/recuperación/);
 }finally{await pool.end();}
});
test('new properties independently prepare housekeeping or maintenance without demo users or stays',async()=>{
 for(const [housekeeping,maintenance]of [[true,false],[false,true]] as const){
  const {config,pool}=await installation(housekeeping,maintenance);try{
   await assertOperationalModules(pool,config);
   const rows=(await pool.query('SELECT module FROM xenia_pms.operational_module_schema ORDER BY module')).rows;
   assert.deepEqual(rows.map(r=>r.module),[housekeeping?'housekeeping':'maintenance']);
   assert.equal(!!(await pool.query("SELECT to_regclass('public.maintenance_equipment') AS present")).rows[0].present,maintenance);
   for(const table of ['system_users','rooms','guests','reservations'])assert.equal((await pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count,'0');
  }finally{await pool.end();}
 }
});
test('wrong property, frozen source, altered core column and unselected modules refuse preparation',async()=>{
 const {config:base,pool}=await installation();const config={...base,maintenanceEnabled:true};try{
  await assert.rejects(prepareOperationalModulesPms({...config,propertyId:randomUUID()},schema,true));
  await assert.rejects(prepareOperationalModulesPms(base,schema,true),/Seleccioná/);
  await assert.rejects(prepareOperationalModulesPms(config,schema+'\n',true));
  await pool.query("UPDATE xenia_pms.recovery_state SET state='frozen'");await assert.rejects(prepareOperationalModulesPms(config,schema,true));await pool.query("UPDATE xenia_pms.recovery_state SET state='ready'");
  await pool.query('ALTER TABLE work_orders ALTER COLUMN title DROP NOT NULL');await assert.rejects(prepareOperationalModulesPms(config,schema,true),/Dependencia operativa/);
  assert.equal((await pool.query("SELECT to_regclass('public.maintenance_equipment') AS present")).rows[0].present,null);
  await pool.query("UPDATE xenia_pms.daily_report_schema SET digest='changed'");
  await assert.rejects(prepareOperationalModulesPms({...base,housekeepingEnabled:true},schema,true),/migración explícita/);
 }finally{await pool.end();}
});
test('changed index, foreign key and privileged history function are not silently repaired',async()=>{
 const {config,pool}=await installation(false,true);try{
  await pool.query('ALTER TABLE maintenance_equipment ALTER COLUMN name DROP NOT NULL');await assert.rejects(prepareOperationalModulesPms(config,schema,true),/Dependencia operativa/);
  await pool.query('ALTER TABLE maintenance_equipment ALTER COLUMN name SET NOT NULL');
  await pool.query('DROP INDEX maintenance_equipment_orders_equipment_idx');await assert.rejects(prepareOperationalModulesPms(config,schema,true),/índice operativo/);
  await pool.query('CREATE INDEX maintenance_equipment_orders_equipment_idx ON maintenance_equipment_orders(equipment_id)');
  await pool.query('ALTER TABLE maintenance_equipment_orders DROP CONSTRAINT maintenance_equipment_orders_equipment_id_fkey');await assert.rejects(prepareOperationalModulesPms(config,schema,true),/restricción/);
  await pool.query('ALTER TABLE maintenance_equipment_orders ADD CONSTRAINT maintenance_equipment_orders_equipment_id_fkey FOREIGN KEY(equipment_id) REFERENCES maintenance_equipment(id) ON DELETE RESTRICT');
  await pool.query('ALTER FUNCTION maintenance_equipment_order_history() SECURITY DEFINER');await assert.rejects(prepareOperationalModulesPms(config,schema,true),/función común/);
 }finally{await pool.end();}
});
test('compiled CLI previews by default and requires the exact property before applying',async()=>{
 const {env,config,pool}=await installation();try{
  const run=(args:string[])=>spawnSync(process.execPath,['dist/xenia-pms/operational-modules.js',...args],{env:{...env,PATH:process.env.PATH,XENIA_PMS_HOUSEKEEPING_ENABLED:'true',XENIA_PMS_MAINTENANCE_ENABLED:'true'},encoding:'utf8',timeout:30000});
  const preview=run([]);assert.equal(preview.status,0,preview.stderr);assert.equal(JSON.parse(preview.stdout).status,'operational_modules_preview');
  assert.notEqual(run(['--apply']).status,0);assert.notEqual(run(['--apply','--confirm-property',randomUUID()]).status,0);
  const applied=run(['--apply','--confirm-property',config.propertyId]);assert.equal(applied.status,0,applied.stderr);
  await assertOperationalModules(pool,{...config,housekeepingEnabled:true,maintenanceEnabled:true});
 }finally{await pool.end();}
});
test('configuration and native method boundaries retain the report and other modules independently',()=>{
 assert.throws(()=>readXeniaPmsConfig({XENIA_PMS_MODE:'qa',XENIA_PMS_HOUSEKEEPING_ENABLED:'true'}),/módulos operativos/);
 assert.throws(()=>readXeniaPmsConfig({XENIA_PMS_MODE:'commercial_validation',XENIA_PMS_MAINTENANCE_ENABLED:'yes'}),/XENIA_PMS_MAINTENANCE_ENABLED/);
 for(const method of ['GET','HEAD','POST','PUT','PATCH','DELETE'])assert.equal(operationalModuleRequest(method,'/api/housekeeping/daily-report'),undefined);
 assert.equal(operationalModuleRequest('PUT','/api/housekeeping/availability/person/2026-12-19'),'housekeeping');
 assert.equal(operationalModuleRequest('POST','/api/maintenance/equipment/equipment/work-orders'),'maintenance');
 for(const path of ['/api/restaurant/tables','/api/spa/services','/api/system-users','/api/maintenance/equipment/id/unknown','/api/housekeeping/id/unknown'])assert.equal(operationalModuleRequest('GET',path),undefined,path);
});
