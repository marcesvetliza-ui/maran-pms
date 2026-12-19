import {createHash} from 'node:crypto';
import type pg from 'pg';
import {INITIAL_ROLE_PERMISSIONS,API_RESOURCE_PERMISSIONS} from '../permissionCatalog';
import {XENIA_QA_READ_RESOURCES,XENIA_QA_WRITE_RESOURCES,XENIA_QA_OPERATIONS_RESOURCES,XENIA_QA_OPERATE_STAY} from '../../shared/xeniaPms';
import {XENIA_COMMERCIAL_RESOURCE_KEYS} from '../../shared/xeniaCommercial';
import {OPERATIONAL_RESOURCES} from '../../shared/xeniaOperationalModules';
import {supportedOperationalProfiles} from '../../shared/xeniaOperationalProfiles';
import {XENIA_DAILY_REPORT_RESOURCE} from '../../shared/xeniaDailyReport';
import {assertOperationalModules} from './operational-modules-schema';
import {assertCommercialSchema} from './commercial-schema';
import {assertDailyReportSchema} from './daily-report-schema';
import {pmsInstallationMode,type XeniaPmsConfig} from './config';
type Executor=Pick<pg.PoolClient,'query'>;
const defaults:Record<string,readonly string[]>={...INITIAL_ROLE_PERMISSIONS,...API_RESOURCE_PERMISSIONS};
export const OPERATIONAL_PROFILE_VERSION='20261219-operational-profiles-v1';
export function operationalProfileGrants(config:XeniaPmsConfig){
 return supportedOperationalProfiles(config).map(role=>{
  const keys=new Set<string>();
  const add=(resources:readonly string[])=>resources.forEach(key=>{if(defaults[key]?.includes(role))keys.add(key);});
  if(['jefe_recepcion','comercial'].includes(role)){
   add(XENIA_QA_READ_RESOURCES.filter(key=>role!=='comercial'||key!=='sidebar:/'));add(XENIA_QA_WRITE_RESOURCES.filter(key=>!['api:rooms:write','api:rates:write'].includes(key)&&(role!=='comercial'||key!=='sidebar:/')));
  }
  if(role==='jefe_recepcion'){for(const key of [...XENIA_QA_OPERATIONS_RESOURCES,XENIA_QA_OPERATE_STAY])keys.add(key);}
  if(config.commercialModulesEnabled&&['jefe_recepcion','comercial','resp_administracion'].includes(role))add(XENIA_COMMERCIAL_RESOURCE_KEYS);
  if(config.housekeepingEnabled&&['ama_de_llaves','housekeeping','responsable_area'].includes(role))add(OPERATIONAL_RESOURCES.housekeeping);
  if(config.maintenanceEnabled&&['ama_de_llaves','maintenance','responsable_area'].includes(role)){
   add(OPERATIONAL_RESOURCES.maintenance);
   // The native maintenance role's own area is its initial view; this grant is
   // local to the explicitly prepared property and never alters hotel grants.
   if(role==='maintenance')keys.add('sidebar:/maintenance');
  }
  if(config.dailyReportEnabled&&['jefe_recepcion','ama_de_llaves','housekeeping','responsable_area'].includes(role))add([XENIA_DAILY_REPORT_RESOURCE,'sidebar:group/reportes-recepcion']);
  if(role==='jefe_recepcion'||role==='comercial')keys.add('reservations:edit-accommodation');
  return {role,resources:[...keys].sort()};
 });
}
export function assertOperationalProfileConfig(config:XeniaPmsConfig){
 if(config.operationalProfilesEnabled&&(config.template!=='custom'||pmsInstallationMode(config)!=='commercial_validation'||!config.operationsEnabled))throw Error('Los perfiles operativos requieren la propiedad custom de validación preparada.');
}
export const operationalProfileDigest=(config:XeniaPmsConfig)=>createHash('sha256').update(JSON.stringify({version:OPERATIONAL_PROFILE_VERSION,grants:operationalProfileGrants(config)})).digest('hex');
export async function assertOperationalProfileDependencies(c:Executor,config:XeniaPmsConfig){
 assertOperationalProfileConfig(config);await assertOperationalModules(c,config);
 if(config.commercialModulesEnabled)await assertCommercialSchema(c);if(config.dailyReportEnabled)await assertDailyReportSchema(c);
}
export async function assertOperationalProfiles(c:Executor,config:XeniaPmsConfig){
 if(!config.operationalProfilesEnabled)return;
 await assertOperationalProfileDependencies(c,config);
 if(!(await c.query("SELECT to_regclass('xenia_pms.operational_profiles_schema') AS present")).rows[0].present)throw Error('Falta la preparación explícita de los perfiles operativos.');
 const row=(await c.query('SELECT digest FROM xenia_pms.operational_profiles_schema WHERE version=$1',[OPERATIONAL_PROFILE_VERSION])).rows[0];
 if(row?.digest!==operationalProfileDigest(config))throw Error('Los perfiles operativos requieren una migración explícita para estas capacidades.');
}
export async function prepareOperationalProfiles(c:Executor,config:XeniaPmsConfig){
 if(!config.operationalProfilesEnabled)throw Error('Seleccioná explícitamente los perfiles operativos de esta propiedad.');
 await assertOperationalProfileDependencies(c,config);
 await c.query('CREATE TABLE IF NOT EXISTS xenia_pms.operational_profiles_schema(version text PRIMARY KEY,digest text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())');
 const row=(await c.query('SELECT digest FROM xenia_pms.operational_profiles_schema WHERE version=$1',[OPERATIONAL_PROFILE_VERSION])).rows[0];
 if(row){await assertOperationalProfiles(c,config);return {applied:false};}
 for(const {role,resources}of operationalProfileGrants(config))for(const resource of resources){
  const marker=await c.query('INSERT INTO resource_permission_seeds(resource_key) VALUES($1) ON CONFLICT DO NOTHING RETURNING resource_key',['xenia:operational-profile:v1:'+role+':'+resource]);
  if(marker.rowCount)await c.query('INSERT INTO role_permissions(role,resource_key) VALUES($1,$2) ON CONFLICT DO NOTHING',[role,resource]);
 }
 await c.query('INSERT INTO xenia_pms.operational_profiles_schema(version,digest) VALUES($1,$2)',[OPERATIONAL_PROFILE_VERSION,operationalProfileDigest(config)]);
 return {applied:true};
}
