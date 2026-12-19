import {createHash} from 'node:crypto';
import type pg from 'pg';
import {INITIAL_ROLE_PERMISSIONS,API_RESOURCE_PERMISSIONS} from '../permissionCatalog';
import {MAINTENANCE_EQUIPMENT_SQL,ROOM_PREVENTIVE_SQL} from '../maintenance/schema-ddl';
import {OPERATIONAL_MODULES,OPERATIONAL_RESOURCES,type OperationalModule} from '../../shared/xeniaOperationalModules';
import type {XeniaPmsConfig} from './config';
import {pmsInstallationMode} from './config';
import reference from './operational-module-model';
import {assertDailyReportSchema} from './daily-report-schema';
type Executor=Pick<pg.PoolClient,'query'>;
type Column={table:string;column:string;type:string;required:boolean};
type Model={tables:string[];columns:Column[];addedTables?:string[];constraints?:Record<string,unknown>[];indexes?:Record<string,unknown>[];historyFunction?:Record<string,unknown>;historyTrigger?:Record<string,unknown>};
const models:Record<OperationalModule,Model>=reference;
const statements={housekeeping:[],maintenance:[...MAINTENANCE_EQUIPMENT_SQL,...ROOM_PREVENTIVE_SQL]};
const defaults={...INITIAL_ROLE_PERMISSIONS,...API_RESOURCE_PERMISSIONS};
const grants=Object.fromEntries(OPERATIONAL_MODULES.map(module=>[module,OPERATIONAL_RESOURCES[module].map(key=>({key,roles:defaults[key].filter(role=>['admin','manager','reception'].includes(role))}))])) as Record<OperationalModule,{key:string;roles:string[]}[]>;
export const operationalModuleEnabled=(c:XeniaPmsConfig,m:OperationalModule)=>m==='housekeeping'?!!c.housekeepingEnabled:!!c.maintenanceEnabled;
export const operationalModuleVersion=(m:OperationalModule)=>'20261219-'+m+'-v1';
export const operationalModuleDigest=(m:OperationalModule)=>createHash('sha256').update(JSON.stringify({model:models[m],sql:statements[m],grants:grants[m]})).digest('hex');
export function assertOperationalModuleConfig(config:XeniaPmsConfig){
 if(OPERATIONAL_MODULES.some(m=>operationalModuleEnabled(config,m))&&(pmsInstallationMode(config)!=='commercial_validation'||config.template!=='custom'||!config.operationsEnabled))
  throw Error('Los módulos operativos requieren una propiedad custom de validación con operaciones habilitadas.');
 if(config.housekeepingEnabled&&!config.dailyReportEnabled)throw Error('Housekeeping requiere la planilla diaria preparada para esta propiedad.');
}
export async function assertOperationalModulePhysical(c:Executor,module:OperationalModule,preview=false){
 if(module==='housekeeping')await assertDailyReportSchema(c);
 const model=models[module];
 const columns=(await c.query(`SELECT c.relname AS table,a.attname AS column,format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull AS required
 FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND a.attnum>0 AND NOT a.attisdropped ORDER BY c.relname,a.attnum`,[model.tables])).rows;
 const absent=model.tables.filter(table=>!columns.some(x=>x.table===table));
 for(const expected of model.columns){
  const actual=columns.find(x=>x.table===expected.table&&x.column===expected.column);
  if(!actual&&preview&&(model.addedTables?.includes(expected.table)&&absent.includes(expected.table)||module==='maintenance'&&expected.table==='preventive_tasks'&&expected.column==='last_overdue_days'))continue;
  if(!actual||actual.type!==expected.type||actual.required!==expected.required)throw Error('Dependencia operativa diferente: '+expected.table+'.'+expected.column);
 }
 if(module!=='maintenance')return;
 // NOT NULL is already checked through attnotnull above. Its named pg_constraint
 // records exist only since PostgreSQL 18, so compare other constraints separately.
 const constraints=(await c.query(`SELECT t.relname AS table,c.conname AS name,c.contype AS kind,pg_get_constraintdef(c.oid,true) AS definition,c.convalidated AS validated
 FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='public' AND t.relname=ANY($1::text[]) AND c.contype<>'n' ORDER BY t.relname,c.conname`,[model.addedTables])).rows;
 const indexes=(await c.query(`SELECT t.relname AS table,c.relname AS name,pg_get_indexdef(i.indexrelid) AS definition,i.indisunique AS unique,i.indisvalid AS valid
 FROM pg_index i JOIN pg_class t ON t.oid=i.indrelid JOIN pg_namespace n ON n.oid=t.relnamespace JOIN pg_class c ON c.oid=i.indexrelid WHERE n.nspname='public' AND t.relname=ANY($1::text[]) ORDER BY t.relname,c.relname`,[model.addedTables])).rows;
 for(const [actual,expected]of [[constraints,model.constraints!],[indexes,model.indexes!]] as const)for(const item of expected){
  const found=actual.find((x:any)=>x.table===item.table&&x.name===item.name);
  if(!found&&preview&&absent.includes(String(item.table)))continue;
  if(JSON.stringify(found)!==JSON.stringify(item))throw Error('Falta una restricción o índice operativo válido: '+item.name);
 }
 const fn=(await c.query(`SELECT p.prosrc AS body,p.prosecdef AS privileged,p.proconfig AS options FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.proname='maintenance_equipment_order_history' AND p.pronargs=0`)).rows[0];
 const trigger=(await c.query(`SELECT pg_get_triggerdef(t.oid,true) AS definition,t.tgenabled AS enabled FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
 JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='work_orders' AND t.tgname='maintenance_equipment_order_history'`)).rows[0];
 const newCatalog=preview&&model.addedTables!.every(t=>absent.includes(t));
 if(!(newCatalog&&!fn)&&JSON.stringify(fn)!==JSON.stringify(model.historyFunction))throw Error('El historial de equipos requiere su función común aprobada.');
 if(!(newCatalog&&!trigger)&&JSON.stringify(trigger)!==JSON.stringify(model.historyTrigger))throw Error('El historial de órdenes requiere su disparador común aprobado.');
}
export async function assertOperationalModuleSchema(c:Executor,module:OperationalModule){
 const present=(await c.query("SELECT to_regclass('xenia_pms.operational_module_schema') AS present")).rows[0].present;
 if(!present)throw Error('Falta la preparación explícita del módulo '+module+'.');
 const row=(await c.query('SELECT version,digest FROM xenia_pms.operational_module_schema WHERE module=$1',[module])).rows[0];
 if(row?.version!==operationalModuleVersion(module)||row.digest!==operationalModuleDigest(module))throw Error('El módulo '+module+' requiere una migración explícita.');
 await assertOperationalModulePhysical(c,module);
}
export async function assertOperationalModules(c:Executor,config:XeniaPmsConfig){
 assertOperationalModuleConfig(config);
 for(const module of OPERATIONAL_MODULES)if(operationalModuleEnabled(config,module))await assertOperationalModuleSchema(c,module);
}
export async function prepareOperationalModuleSchema(c:Executor,module:OperationalModule){
 await assertOperationalModulePhysical(c,module,true);
 await c.query(`CREATE TABLE IF NOT EXISTS xenia_pms.operational_module_schema(module text PRIMARY KEY,version text NOT NULL,digest text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())`);
 const row=(await c.query('SELECT 1 FROM xenia_pms.operational_module_schema WHERE module=$1',[module])).rows[0];
 if(row){await assertOperationalModuleSchema(c,module);return {applied:false};}
 for(const statement of statements[module])await c.query(statement);
 await assertOperationalModulePhysical(c,module);
 for(const {key,roles}of grants[module]){
  const marker=await c.query('INSERT INTO resource_permission_seeds(resource_key) VALUES($1) ON CONFLICT DO NOTHING RETURNING resource_key',[key]);
  if(marker.rows.length)for(const role of roles)await c.query('INSERT INTO role_permissions(role,resource_key) VALUES($1,$2) ON CONFLICT DO NOTHING',[role,key]);
 }
 await c.query('INSERT INTO xenia_pms.operational_module_schema(module,version,digest) VALUES($1,$2,$3)',[module,operationalModuleVersion(module),operationalModuleDigest(module)]);
 return {applied:true};
}
