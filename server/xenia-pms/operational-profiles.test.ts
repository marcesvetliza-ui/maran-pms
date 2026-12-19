import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import type {Request} from 'express';
import pg from 'pg';
// @ts-expect-error Owned disposable Unix PostgreSQL only.
import {createDisposableXeniaPostgres} from '../../script/xenia-control-postgres.mjs';
// @ts-expect-error Pure common model exporter.
import {exportXeniaPmsSchema} from '../../script/xenia-pms-schema.mjs';
import {readXeniaPmsConfig} from './config';
import {setupXeniaPms} from './setup';
import {prepareOperationalProfilesPms} from './operational-profiles-cli';
import {assertOperationalProfiles,operationalProfileGrants} from './operational-profiles-schema';
import {supportedOperationalProfiles} from '../../shared/xeniaOperationalProfiles';
import type {SystemUserRole} from '../../shared/schema';
let fixture:ReturnType<typeof createDisposableXeniaPostgres>,root:pg.Pool;const schema=exportXeniaPmsSchema();
let operationalProfileRequestAllowed:typeof import('./operational-profiles-access').operationalProfileRequestAllowed,projectOperationalProfileRead:typeof import('./operational-profiles-access').projectOperationalProfileRead,setRolePermissionsCacheForTests:typeof import('../permissions').setRolePermissionsCacheForTests;
before(async()=>{fixture=createDisposableXeniaPostgres();root=new pg.Pool({connectionString:fixture.env.XENIA_CONTROL_DATABASE_URL});process.env.DATABASE_URL=fixture.env.XENIA_CONTROL_DATABASE_URL;({operationalProfileRequestAllowed,projectOperationalProfileRead}=await import('./operational-profiles-access'));({setRolePermissionsCacheForTests}=await import('../permissions'));});
after(async()=>{await (await import('../db')).pool.end();await root?.end();fixture?.close();});
async function installation(enabled=false,allModules=true){
 const name='profiles_'+randomUUID().replaceAll('-','');await root.query(`CREATE DATABASE "${name}"`);const url=new URL(fixture.env.XENIA_CONTROL_DATABASE_URL);url.pathname='/'+name;
 const env={NODE_ENV:'test',DATABASE_URL:url.href,SESSION_SECRET:randomBytes(40).toString('hex'),XENIA_PMS_MODE:'commercial_validation',XENIA_PMS_TEMPLATE:'custom',XENIA_PMS_OPERATIONS_ENABLED:'true',XENIA_PMS_COMMERCIAL_MODULES_ENABLED:String(allModules),XENIA_PMS_DAILY_REPORT_ENABLED:String(allModules),XENIA_PMS_HOUSEKEEPING_ENABLED:String(allModules),XENIA_PMS_MAINTENANCE_ENABLED:'true',XENIA_PMS_OPERATIONAL_PROFILES_ENABLED:String(enabled),XENIA_PMS_PROPERTY_NAME:'Propiedad de perfiles',XENIA_PMS_ORIGIN:'http://127.0.0.1:5191',XENIA_CONTROL_ORIGIN:'http://127.0.0.1:4186',XENIA_PMS_PROPERTY_ID:randomUUID(),XENIA_PMS_CLIENT_ID:randomUUID(),XENIA_PMS_CLIENT_SECRET:randomBytes(40).toString('hex')};
 const config=readXeniaPmsConfig(env)!;await setupXeniaPms(config,schema);return {env,config,pool:new pg.Pool({connectionString:url.href})};
}
test('profile preview changes nothing; explicit preparation keeps existing roles, settings and property data',async()=>{
 const {config:base,pool}=await installation();const config={...base,operationalProfilesEnabled:true};try{
  const settings=(await pool.query('SELECT * FROM system_settings ORDER BY key')).rows,old=(await pool.query('SELECT * FROM role_permissions ORDER BY role,resource_key')).rows;
  assert.equal((await prepareOperationalProfilesPms(config,schema)).status,'operational_profiles_preview');assert.equal((await pool.query("SELECT to_regclass('xenia_pms.operational_profiles_schema') AS present")).rows[0].present,null);
  assert.deepEqual((await pool.query('SELECT * FROM role_permissions ORDER BY role,resource_key')).rows,old);
  await assert.rejects(setupXeniaPms(config,schema),/preparación explícita/);
  assert.equal((await prepareOperationalProfilesPms(config,schema,true)).applied,true);await assertOperationalProfiles(pool,config);
  assert.deepEqual((await pool.query('SELECT * FROM system_settings ORDER BY key')).rows,settings);
  assert.deepEqual((await pool.query("SELECT * FROM role_permissions WHERE role IN ('admin','manager','reception','xenia_viewer') ORDER BY role,resource_key")).rows,old);
  for(const table of ['system_users','rooms','guests','reservations','payments','charges'])assert.equal((await pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count,'0');
  for(const role of ['restaurant','spa','events','resp_deposito'])assert.equal((await pool.query('SELECT count(*) FROM role_permissions WHERE role=$1',[role])).rows[0].count,'0');
 }finally{await pool.end();}
});
test('profile initialization is concurrent, idempotent, respects revocations and remains fenced during recovery',async()=>{
 const {config,pool}=await installation(true);try{
  await pool.query("DELETE FROM role_permissions WHERE role='housekeeping' AND resource_key='sidebar:/housekeeping'");
  const results=await Promise.all([prepareOperationalProfilesPms(config,schema,true),prepareOperationalProfilesPms(config,schema,true)]);assert.ok(results.every(value=>!value.applied));await setupXeniaPms(config,schema);
  assert.equal((await pool.query("SELECT count(*) FROM role_permissions WHERE role='housekeeping' AND resource_key='sidebar:/housekeeping'")).rows[0].count,'0');
  await pool.query("UPDATE xenia_pms.recovery_state SET state='frozen'");await assert.rejects(pool.query('DELETE FROM xenia_pms.operational_profiles_schema'),/recuperación/);await assert.rejects(pool.query("DELETE FROM role_permissions WHERE role='maintenance'"),/recuperación/);
  await assert.rejects(prepareOperationalProfilesPms(config,schema,true));
 }finally{await pool.end();}
});
test('unprepared, wrong property, altered model, disabled flag and incompatible capabilities refuse profile preparation',async()=>{
 const {config:base,pool}=await installation();const config={...base,operationalProfilesEnabled:true};try{
  await assert.rejects(prepareOperationalProfilesPms(base,schema,true));await assert.rejects(prepareOperationalProfilesPms({...config,propertyId:randomUUID()},schema,true));await assert.rejects(prepareOperationalProfilesPms(config,schema+'\n',true));
  await prepareOperationalProfilesPms(config,schema,true);await assert.rejects(prepareOperationalProfilesPms({...config,commercialModulesEnabled:false},schema,true),/migración explícita/);
  await pool.query("UPDATE xenia_pms.operational_profiles_schema SET digest='altered'");await assert.rejects(prepareOperationalProfilesPms(config,schema,true),/migración explícita/);
  assert.throws(()=>readXeniaPmsConfig({XENIA_PMS_MODE:'qa',XENIA_PMS_OPERATIONAL_PROFILES_ENABLED:'true'}),/perfiles operativos/);
 }finally{await pool.end();}
});
test('a maintenance-only property prepares its supported profiles without unrelated area grants',async()=>{
 const {config,pool}=await installation(true,false);try{
  assert.deepEqual(supportedOperationalProfiles(config),['jefe_recepcion','maintenance','responsable_area']);await assertOperationalProfiles(pool,config);
  for(const role of ['ama_de_llaves','housekeeping','restaurant','spa','events','resp_deposito','comercial','resp_administracion'])assert.equal((await pool.query('SELECT count(*) FROM role_permissions WHERE role=$1',[role])).rows[0].count,'0');
 }finally{await pool.end();}
});
test('the compiled profile CLI defaults to read-only preview and requires this exact property',async()=>{
 const {env,config,pool}=await installation();try{
  const run=(args:string[])=>spawnSync(process.execPath,['dist/xenia-pms/operational-profiles.js',...args],{env:{...env,PATH:process.env.PATH,XENIA_PMS_OPERATIONAL_PROFILES_ENABLED:'true'},encoding:'utf8',timeout:30000});
  const preview=run([]);assert.equal(preview.status,0,preview.stderr);assert.equal(JSON.parse(preview.stdout).status,'operational_profiles_preview');
  assert.notEqual(run(['--apply']).status,0);assert.notEqual(run(['--apply','--confirm-property',randomUUID()]).status,0);
  const applied=run(['--apply','--confirm-property',config.propertyId]);assert.equal(applied.status,0,applied.stderr);await assertOperationalProfiles(pool,{...config,operationalProfilesEnabled:true});
 }finally{await pool.end();}
});
test('area profiles cannot reach financial, guest, configuration or supervisor endpoints by guessing URLs',async()=>{
 const {config,pool}=await installation(true);try{
  setRolePermissionsCacheForTests(operationalProfileGrants(config).flatMap(({role,resources})=>resources.map(resourceKey=>({role:role as SystemUserRole,resourceKey}))));
  const allowed=(role:string,method:string,path:string,c=config)=>operationalProfileRequestAllowed({user:{role},method,path} as Request,c);
  for(const role of ['housekeeping','ama_de_llaves','maintenance','responsable_area'])for(const path of ['/api/payments','/api/cash/shifts/open','/api/guests/person','/api/reservations','/api/system-settings','/api/xenia/backup/status','/api/admin/users','/api/programming-support/chat'])assert.equal(allowed(role,path==='/api/payments'?'POST':'GET',path),false,role+': '+path);
  for(const path of ['/api/housekeeping/staff','/api/housekeeping/planning','/api/housekeeping/inventory','/api/lost-found','/api/maintenance/equipment'])assert.equal(allowed('housekeeping','GET',path),false,path);
  assert.equal(allowed('housekeeping','POST','/api/housekeeping/task/start'),true);assert.equal(allowed('housekeeping','POST','/api/housekeeping/task/inspect'),false);assert.equal(allowed('housekeeping','DELETE','/api/housekeeping/task'),false);
  assert.equal(allowed('maintenance','GET','/api/maintenance/work-orders'),true);assert.equal(allowed('maintenance','POST','/api/maintenance/equipment'),true);assert.equal(allowed('maintenance','GET','/api/rooms'),true);
  assert.equal(allowed('comercial','POST','/api/payments'),false);assert.equal(allowed('comercial','GET','/api/dashboard/stats'),false);assert.equal(allowed('comercial','POST','/api/groups/group/payment'),false);
  assert.equal(allowed('jefe_recepcion','POST','/api/payments'),true);assert.equal(allowed('jefe_recepcion','GET','/api/reservations'),true);
  assert.equal(allowed('maintenance','GET','/api/maintenance/work-orders',{...config,operationalProfilesEnabled:false}),false);
 }finally{setRolePermissionsCacheForTests([]);await pool.end();}
});
test('shared lookup projections keep task context while dropping guest documents, contacts, financial data and room notes',()=>{
 const row={id:'one',firstName:'Nombre ficticio',lastName:'Apellido',active:true,email:'private',phone:'private',documentNumber:'private',notes:'private',totalRoomAmount:'private',roomNumber:'OPS',roomType:{id:'type',name:'Doble',code:'DB',baseRate:'private'},guest:{id:'guest',firstName:'Nombre',lastName:'Apellido',phone:'private'},room:{id:'room',roomNumber:'OPS',notes:'private'},reservationCode:'ENS',checkInDate:'2026-12-19',checkOutDate:'2026-12-20',status:'checked_in'};
 for(const role of ['housekeeping','ama_de_llaves','responsable_area','maintenance'])for(const body of [[row],row])assert.ok(!JSON.stringify(projectOperationalProfileRead(role,'/api/rooms',body)).includes('private'));
 for(const role of ['housekeeping','ama_de_llaves','responsable_area'])for(const path of ['/api/reservations/check-in','/api/reservations/check-out'])assert.ok(!JSON.stringify(projectOperationalProfileRead(role,path,[row])).includes('private'));
 assert.deepEqual(projectOperationalProfileRead('ama_de_llaves','/api/guests',[row]),[{id:'one',firstName:'Nombre ficticio',lastName:'Apellido',active:true}]);
 assert.equal('guest' in projectOperationalProfileRead('housekeeping','/api/reservations/check-out',[row])[0],false);
});
