import {createHash} from 'node:crypto';
import type pg from 'pg';
import {INITIAL_ROLE_PERMISSIONS} from '../permissionCatalog';
import {XENIA_DAILY_REPORT_RESOURCE} from '../../shared/xeniaDailyReport';

type Executor=Pick<pg.PoolClient,'query'>;
// Exact dependencies of the common report's explicit, privacy-limited projection.
export const DAILY_REPORT_COLUMNS:Record<string,Record<string,string>>={
 reservations:{id:'character varying',guest_id:'character varying',room_id:'character varying',room_history:'jsonb',check_in_date:'date',check_out_date:'date',status:'text',bed_type_notes:'text',bed_type_id:'character varying',number_of_guests:'integer',early_check_in:'boolean',early_check_in_time:'text',late_check_out:'boolean',late_check_out_time:'text',housekeeping_preparation:'jsonb'},
 rooms:{id:'character varying',room_number:'text',status:'text',is_virtual:'boolean'},
 guests:{id:'character varying',first_name:'text',last_name:'text'},
 bed_types:{id:'character varying',name:'text'},
 reservation_companions:{reservation_id:'character varying',guest_id:'character varying'},
 guest_preferences:{guest_id:'character varying',category:'text',title:'text',description:'text',visible_to:'text[]',priority:'text',is_active:'boolean'},
 stay_notes:{reservation_id:'character varying',category:'text',title:'text',description:'text',visible_to:'text[]',priority:'text',is_resolved:'boolean'},
};
const grants=[XENIA_DAILY_REPORT_RESOURCE,'sidebar:group/reportes-recepcion'].map(key=>({key,roles:INITIAL_ROLE_PERMISSIONS[key].filter(role=>['admin','manager','reception'].includes(role))}));
export const DAILY_REPORT_VERSION='20261219-housekeeping-daily-report-v1';
export const DAILY_REPORT_DIGEST=createHash('sha256').update(JSON.stringify(DAILY_REPORT_COLUMNS)).update(JSON.stringify(grants)).digest('hex');
export async function assertDailyReportDependencies(connection:Executor){
 const rows=(await connection.query(`SELECT table_name,column_name,CASE WHEN data_type='ARRAY' AND udt_name='_text' THEN 'text[]' ELSE data_type END AS data_type FROM information_schema.columns
  WHERE table_schema='public' AND table_name=ANY($1::text[])`,[Object.keys(DAILY_REPORT_COLUMNS)])).rows;
 for(const [table,columns]of Object.entries(DAILY_REPORT_COLUMNS))for(const [column,type]of Object.entries(columns)){
  const found=rows.find(row=>row.table_name===table&&row.column_name===column);
  if(found?.data_type!==type)throw Error('La planilla diaria requiere el esquema aprobado: '+table+'.'+column);
 }
}
export async function assertDailyReportSchema(connection:Executor){
 const exists=(await connection.query("SELECT to_regclass('xenia_pms.daily_report_schema') AS present")).rows[0].present;
 if(!exists)throw Error('Falta la preparación explícita de la planilla diaria de esta propiedad.');
 const row=(await connection.query('SELECT digest FROM xenia_pms.daily_report_schema WHERE version=$1',[DAILY_REPORT_VERSION])).rows[0];
 if(row?.digest!==DAILY_REPORT_DIGEST)throw Error('La planilla diaria requiere una migración explícita.');
 await assertDailyReportDependencies(connection);
}
export async function prepareDailyReportSchema(connection:Executor){
 await assertDailyReportDependencies(connection);
 await connection.query(`CREATE TABLE IF NOT EXISTS xenia_pms.daily_report_schema(
  version text PRIMARY KEY,digest text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())`);
 const row=(await connection.query('SELECT digest FROM xenia_pms.daily_report_schema WHERE version=$1',[DAILY_REPORT_VERSION])).rows[0];
 if(row){await assertDailyReportSchema(connection);return {applied:false};}
 for(const {key,roles}of grants){
  const seed=await connection.query('INSERT INTO resource_permission_seeds(resource_key) VALUES($1) ON CONFLICT DO NOTHING RETURNING resource_key',[key]);
  if(seed.rows.length)for(const role of roles)await connection.query('INSERT INTO role_permissions(role,resource_key) VALUES($1,$2) ON CONFLICT DO NOTHING',[role,key]);
 }
 await connection.query('INSERT INTO xenia_pms.daily_report_schema(version,digest) VALUES($1,$2)',[DAILY_REPORT_VERSION,DAILY_REPORT_DIGEST]);
 return {applied:true};
}
