import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import pg from 'pg';
// @ts-expect-error Owned Unix-only disposable cluster, never an operating URL.
import {createDisposableXeniaPostgres} from '../../script/xenia-control-postgres.mjs';
// @ts-expect-error Pure schema exporter.
import {exportXeniaPmsSchema} from '../../script/xenia-pms-schema.mjs';
import {readXeniaPmsConfig} from './config';
import {setupXeniaPms} from './setup';
import {prepareDailyReportPms} from './daily-report-cli';
import {assertDailyReportSchema} from './daily-report-schema';
import {dailyReportRequest} from '../../shared/xeniaDailyReport';
let fixture:ReturnType<typeof createDisposableXeniaPostgres>,root:pg.Pool;
const schema=exportXeniaPmsSchema();
before(()=>{fixture=createDisposableXeniaPostgres();root=new pg.Pool({connectionString:fixture.env.XENIA_CONTROL_DATABASE_URL});});
after(async()=>{await root?.end();fixture?.close();});
async function installation(enabled=false){
 const name='report_'+randomUUID().replaceAll('-','');await root.query(`CREATE DATABASE "${name}"`);const url=new URL(fixture.env.XENIA_CONTROL_DATABASE_URL);url.pathname='/'+name;
 const env={NODE_ENV:'test',DATABASE_URL:url.href,SESSION_SECRET:randomBytes(40).toString('hex'),XENIA_PMS_TEMPLATE:'custom',XENIA_PMS_MODE:'commercial_validation',XENIA_PMS_OPERATIONS_ENABLED:'true',XENIA_PMS_DAILY_REPORT_ENABLED:String(enabled),XENIA_PMS_PROPERTY_NAME:'Hotel propio del informe',XENIA_PMS_PROPERTY_ID:randomUUID(),XENIA_PMS_CLIENT_ID:randomUUID(),XENIA_PMS_CLIENT_SECRET:randomBytes(40).toString('hex'),XENIA_PMS_ORIGIN:'http://127.0.0.1:5191',XENIA_CONTROL_ORIGIN:'http://127.0.0.1:4186'};
 const config=readXeniaPmsConfig(env)!;await setupXeniaPms(config,schema);return {env,config:{...config,dailyReportEnabled:true},pool:new pg.Pool({connectionString:url.href})};
}
test('read-only preview and explicit preparation preserve property data and local revocations',async()=>{
 const {config,pool}=await installation();try{
  const settings=(await pool.query('SELECT * FROM system_settings ORDER BY key')).rows;
  assert.equal((await prepareDailyReportPms(config,schema)).status,'daily_report_preview');
  assert.equal((await pool.query("SELECT to_regclass('xenia_pms.daily_report_schema') AS present")).rows[0].present,null);
  await assert.rejects(setupXeniaPms(config,schema),/preparación explícita/);
  const applied=await prepareDailyReportPms(config,schema,true);assert.equal(applied.applied,true);await assertDailyReportSchema(pool);await setupXeniaPms(config,schema);
  assert.deepEqual((await pool.query('SELECT * FROM system_settings ORDER BY key')).rows,settings);
  assert.equal((await pool.query('SELECT count(*) FROM reservations')).rows[0].count,'0');
  const roles=(await pool.query("SELECT role FROM role_permissions WHERE resource_key='sidebar:/housekeeping-daily-report' ORDER BY role")).rows.map(r=>r.role);assert.deepEqual(roles,['admin','manager','reception']);
  await pool.query("DELETE FROM role_permissions WHERE role='reception' AND resource_key='sidebar:/housekeeping-daily-report'");
  assert.equal((await prepareDailyReportPms(config,schema,true)).applied,false);await setupXeniaPms(config,schema);
  assert.equal((await pool.query("SELECT count(*) FROM role_permissions WHERE role='reception' AND resource_key='sidebar:/housekeeping-daily-report'")).rows[0].count,'0');
 }finally{await pool.end();}
});
test('new installations are empty and concurrent applications are repeatable',async()=>{
 const {config,pool}=await installation(true);try{
  await assertDailyReportSchema(pool);for(const table of ['reservations','guests','payments','charges'])assert.equal((await pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count,'0');
  const results=await Promise.all([prepareDailyReportPms(config,schema,true),prepareDailyReportPms(config,schema,true)]);assert.ok(results.every(r=>r.applied===false));
  await pool.query("UPDATE xenia_pms.daily_report_schema SET digest='changed'");await assert.rejects(prepareDailyReportPms(config,schema),/migración explícita/);
 }finally{await pool.end();}
});
test('wrong property, altered dependency, disabled scope and frozen recovery refuse preparation',async()=>{
 const {config,pool}=await installation();try{
  await assert.rejects(prepareDailyReportPms({...config,propertyId:randomUUID()},schema,true));
  await assert.rejects(prepareDailyReportPms({...config,dailyReportEnabled:false},schema,true));
  await assert.rejects(prepareDailyReportPms(config,schema+'\n',true));
  await pool.query("UPDATE xenia_pms.recovery_state SET state='frozen'");await assert.rejects(prepareDailyReportPms(config,schema,true));await pool.query("UPDATE xenia_pms.recovery_state SET state='ready'");
  await pool.query('ALTER TABLE guest_preferences ALTER COLUMN visible_to DROP DEFAULT;ALTER TABLE guest_preferences ALTER COLUMN visible_to TYPE jsonb USING to_jsonb(visible_to)');
  await assert.rejects(prepareDailyReportPms(config,schema,true),/esquema aprobado/);
  assert.equal((await pool.query("SELECT to_regclass('xenia_pms.daily_report_schema') AS present")).rows[0].present,null);
 }finally{await pool.end();}
});
test('compiled CLI defaults to preview and needs an exact property confirmation',async()=>{
 const {config,env,pool}=await installation();try{
  const run=(args:string[])=>spawnSync(process.execPath,['dist/xenia-pms/daily-report.js',...args],{env:{...env,PATH:process.env.PATH,XENIA_PMS_DAILY_REPORT_ENABLED:'true'},encoding:'utf8',timeout:20000});
  const preview=run([]);assert.equal(preview.status,0,preview.stderr);assert.equal(JSON.parse(preview.stdout).status,'daily_report_preview');assert.notEqual(run(['--apply']).status,0);
  assert.notEqual(run(['--apply','--confirm-property',randomUUID()]).status,0);const result=run(['--apply','--confirm-property',config.propertyId]);assert.equal(result.status,0,result.stderr);await assertDailyReportSchema(pool);
 }finally{await pool.end();}
});
test('configuration and routing cannot broaden this read-only report to other modules',()=>{
 assert.equal(dailyReportRequest('GET','/api/housekeeping/daily-report'),true);assert.equal(dailyReportRequest('HEAD','/api/housekeeping/daily-report'),true);
 for(const method of ['POST','PATCH','DELETE','PUT'])assert.equal(dailyReportRequest(method,'/api/housekeeping/daily-report'),false);
 for(const path of ['/api/housekeeping','/api/housekeeping/daily-report/1','/api/housekeeping/staff'])assert.equal(dailyReportRequest('GET',path),false);
 assert.throws(()=>readXeniaPmsConfig({XENIA_PMS_MODE:'qa',XENIA_PMS_DAILY_REPORT_ENABLED:'true'}),/planilla diaria/);
 assert.throws(()=>readXeniaPmsConfig({XENIA_PMS_MODE:'commercial_validation',XENIA_PMS_DAILY_REPORT_ENABLED:'yes'}),/XENIA_PMS_DAILY_REPORT_ENABLED/);
});
