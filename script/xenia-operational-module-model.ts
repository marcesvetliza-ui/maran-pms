import pg from 'pg';
import {randomUUID,randomBytes} from 'node:crypto';
import {writeFileSync,readFileSync} from 'node:fs';
import {createDisposableXeniaPostgres} from './xenia-control-postgres.mjs';
import {exportXeniaPmsSchema} from './xenia-pms-schema.mjs';
import {readXeniaPmsConfig} from '../server/xenia-pms/config';
import {setupXeniaPms} from '../server/xenia-pms/setup';
import {MAINTENANCE_EQUIPMENT_SQL,ROOM_PREVENTIVE_SQL} from '../server/maintenance/schema-ddl';
const fixture=createDisposableXeniaPostgres();const url=JSON.parse(fixture.env.XENIA_PROPERTY_DATABASES).extra;
const pool=new pg.Pool({connectionString:url});
const tables={
 housekeeping:['rooms','reservations','guests','bed_types','reservation_companions','guest_preferences','stay_notes','housekeeping_tasks','housekeeping_staff_availability','housekeeping_operational_staff','housekeeping_operational_availability','system_users','audit_logs','lost_found_items','safe_box_openings','loan_items','item_loans','inventory_items','item_categories','brands','inventory_item_suppliers','accounting_suppliers','maintenance_blocks','work_orders'],
 maintenance:['rooms','reservations','system_users','maintenance_staff','work_orders','maintenance_blocks','preventive_tasks','maintenance_equipment','maintenance_equipment_orders','maintenance_equipment_order_requests','maintenance_equipment_events','preventive_room_slots','preventive_room_completions'],
};
const added=['maintenance_equipment','maintenance_equipment_orders','maintenance_equipment_order_requests','maintenance_equipment_events','preventive_room_slots','preventive_room_completions'];
try{
 const config=readXeniaPmsConfig({NODE_ENV:'test',DATABASE_URL:url,SESSION_SECRET:randomBytes(40).toString('hex'),XENIA_PMS_MODE:'commercial_validation',XENIA_PMS_TEMPLATE:'custom',XENIA_PMS_OPERATIONS_ENABLED:'true',XENIA_PMS_COMMERCIAL_MODULES_ENABLED:'true',XENIA_PMS_DAILY_REPORT_ENABLED:'true',XENIA_PMS_PROPERTY_NAME:'Modelo propio descartable',XENIA_PMS_ORIGIN:'http://127.0.0.1:5191',XENIA_CONTROL_ORIGIN:'http://127.0.0.1:4186',XENIA_PMS_PROPERTY_ID:randomUUID(),XENIA_PMS_CLIENT_ID:randomUUID(),XENIA_PMS_CLIENT_SECRET:randomBytes(40).toString('hex')})!;
 await setupXeniaPms(config,exportXeniaPmsSchema());
 const postgresMajor=Math.floor(Number((await pool.query('SHOW server_version_num')).rows[0].server_version_num)/10000);
 const c=await pool.connect();try{
 await c.query('BEGIN');await c.query('SET LOCAL search_path=public');
 for(const statement of [...MAINTENANCE_EQUIPMENT_SQL,...ROOM_PREVENTIVE_SQL])await c.query(statement);
 const columns=(await c.query(`SELECT c.relname AS table,a.attname AS column,format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull AS required
 FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND a.attnum>0 AND NOT a.attisdropped ORDER BY c.relname,a.attnum`,[[...new Set([...tables.housekeeping,...tables.maintenance])]])).rows;
 for(const [module,list]of Object.entries(tables))for(const table of list)if(!columns.some(x=>x.table===table))throw Error(module+' dependency absent: '+table);
 // The column model checks NOT NULL on every supported major; named constraints
 // for it are a PostgreSQL 18 catalog detail, not an additional schema invariant.
 const constraints=(await c.query(`SELECT t.relname AS table,c.conname AS name,c.contype AS kind,pg_get_constraintdef(c.oid,true) AS definition,c.convalidated AS validated
 FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='public' AND t.relname=ANY($1::text[]) AND c.contype<>'n' ORDER BY t.relname,c.conname`,[added])).rows;
 const indexes=(await c.query(`SELECT t.relname AS table,c.relname AS name,pg_get_indexdef(i.indexrelid) AS definition,i.indisunique AS unique,i.indisvalid AS valid
 FROM pg_index i JOIN pg_class t ON t.oid=i.indrelid JOIN pg_namespace n ON n.oid=t.relnamespace JOIN pg_class c ON c.oid=i.indexrelid WHERE n.nspname='public' AND t.relname=ANY($1::text[]) ORDER BY t.relname,c.relname`,[added])).rows;
 const fn=(await c.query(`SELECT p.prosrc AS body,p.prosecdef AS privileged,p.proconfig AS options FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.proname='maintenance_equipment_order_history' AND p.pronargs=0`)).rows[0];
 const trigger=(await c.query(`SELECT pg_get_triggerdef(t.oid,true) AS definition,t.tgenabled AS enabled FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
 JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='work_orders' AND t.tgname='maintenance_equipment_order_history'`)).rows[0];
 const result=Object.fromEntries(Object.entries(tables).map(([module,list])=>[module,{tables:list,columns:columns.filter(c=>list.includes(c.table)),...(module==='maintenance'?{addedTables:added,constraints,indexes,historyFunction:fn,historyTrigger:trigger}:{})}]));
 const path='server/xenia-pms/operational-module-model.ts';
 const source='/** PostgreSQL metadata from the common model in an owned empty fixture; contains no rows or defaults. */\nexport default '+JSON.stringify(result,null,2)+';\n';
 if(process.argv.includes('--write'))writeFileSync(path,source);
 if(process.argv.includes('--check')&&readFileSync(path,'utf8')!==source)throw Error('La referencia operativa cambió: revisá las dependencias y su versión antes de regenerarla.');
 await c.query('ROLLBACK');console.log(JSON.stringify({source:'owned Unix PostgreSQL only',postgresMajor,housekeepingTables:tables.housekeeping.length,maintenanceTables:tables.maintenance.length,newTables:added.length,columns:columns.length,constraints:constraints.length,indexes:indexes.length,operatingReads:0}));
 }finally{c.release();}
}finally{await pool.end();fixture.close();}
