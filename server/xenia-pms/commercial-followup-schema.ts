import { createHash } from 'node:crypto';
import type pg from 'pg';
import { COMMERCIAL_FOLLOWUP_SCHEMA_SQL } from '../commercialFollowupSql';
import { specialDatesTables } from '../hospitalitySpecialDatesSchema';
import { XENIA_FOLLOWUP } from '../../shared/commercialFollowup';
import { supportedOperationalProfiles } from '../../shared/xeniaOperationalProfiles';
import { assertCommercialSchema } from './commercial-schema';
import { assertOperationalProfiles } from './operational-profiles-schema';
import { pmsInstallationMode, type XeniaPmsConfig } from './config';

type Executor = Pick<pg.PoolClient, 'query'>;
export const FOLLOWUP_VERSION = '20261222-xenia-followup-v1';
const digest = createHash('sha256').update(COMMERCIAL_FOLLOWUP_SCHEMA_SQL)
  .update(specialDatesTables.find(t => t.name === 'hospitality_marketing_exclusions')!.ddl).digest('hex');
const fields: Record<string, Record<string, string>> = {
  commercial_opportunities: {id:'uuid!',name:'text!',email:'text!',phone:'text!',interest:'text!',notes:'text!',next_action:'text!',next_on:'date',owner_id:'character varying',source_type:'text',source_id:'character varying',source_label:'text!',guest_id:'character varying',outcome:'text!',result_type:'text',result_id:'character varying',result_label:'text!',version:'integer!',created_by:'character varying!',created_by_name:'text!',created_at:'timestamp with time zone!',updated_at:'timestamp with time zone!',last_contact_at:'timestamp with time zone'},
  commercial_contact_preferences: {contact_key:'text!',blocked:'boolean!',note:'text!',updated_by:'character varying!',updated_at:'timestamp with time zone!'},
  commercial_activities: {id:'uuid!',opportunity_id:'uuid!',kind:'text!',notes:'text!',detail:'jsonb!',actor_id:'character varying!',actor_name:'text!',created_at:'timestamp with time zone!'},
  commercial_operations: {request_id:'uuid!',request_hash:'text!',actor_id:'character varying!',result:'jsonb!',created_at:'timestamp with time zone!'},
  hospitality_marketing_exclusions: {guest_id:'character varying!',blocked:'boolean!',reason:'text!',updated_by:'text!',updated_at:'timestamp with time zone!'},
};
export function assertFollowupConfig(config: XeniaPmsConfig) {
  if (config.commercialFollowupEnabled && (config.template !== 'custom' || pmsInstallationMode(config) !== 'commercial_validation' || !config.operationsEnabled || !config.commercialModulesEnabled))
    throw Error('El seguimiento requiere una instalación Xenia custom de validación con módulos comerciales.');
}
export function followupRoles(config: XeniaPmsConfig) {
  return ['admin','manager','reception', ...supportedOperationalProfiles(config).filter(r => ['jefe_recepcion','comercial','resp_administracion'].includes(r))];
}
async function assertPhysical(c: Executor) {
  const columns = (await c.query(`SELECT table_name,column_name,data_type,is_nullable FROM information_schema.columns
    WHERE table_schema='public' AND table_name=ANY($1::text[])`, [Object.keys(fields)])).rows;
  for (const [table, columnsByName] of Object.entries(fields)) for (const [name, type] of Object.entries(columnsByName)) {
    const actual = columns.find(row => row.table_name === table && row.column_name === name);
    if (!actual || actual.data_type !== type.replace(/!$/, '') || (actual.is_nullable === 'NO') !== type.endsWith('!'))
      throw Error('El esquema de seguimiento no coincide: '+table+'.'+name);
  }
  const keys: Record<string, [string,string[]]> = {
    commercial_opportunities_pkey:['commercial_opportunities',['id']],commercial_contact_preferences_pkey:['commercial_contact_preferences',['contact_key']],
    commercial_activities_pkey:['commercial_activities',['id']],commercial_operations_pkey:['commercial_operations',['request_id']],
    hospitality_marketing_exclusions_pkey:['hospitality_marketing_exclusions',['guest_id']],
    commercial_agenda_idx:['commercial_opportunities',['outcome','next_on','id']],commercial_guest_idx:['commercial_opportunities',['guest_id']],commercial_activity_opportunity_idx:['commercial_activities',['opportunity_id','created_at','id']],
  };
  const indexes = (await c.query(`SELECT i.relname,t.relname AS table,x.indisvalid,x.indisunique,pg_get_expr(x.indpred,x.indrelid) AS predicate,
    ARRAY(SELECT a.attname::text FROM unnest(x.indkey) WITH ORDINALITY k(attnum,ord) JOIN pg_attribute a ON a.attrelid=x.indrelid AND a.attnum=k.attnum ORDER BY k.ord) AS keys
    FROM pg_index x JOIN pg_class i ON i.oid=x.indexrelid JOIN pg_class t ON t.oid=x.indrelid JOIN pg_namespace n ON n.oid=t.relnamespace
    WHERE n.nspname='public' AND i.relname=ANY($1::text[])`, [Object.keys(keys)])).rows;
  for (const [name,[table,columns]] of Object.entries(keys)) {
    const row=indexes.find(r=>r.relname===name);
    if(!row?.indisvalid||row.table!==table||JSON.stringify(row.keys)!==JSON.stringify(columns)||row.predicate!==null||(name.endsWith('_pkey')&&!row.indisunique))
      throw Error('Falta un índice válido de seguimiento: '+name);
  }
}
export async function assertCommercialFollowup(c: Executor, config: XeniaPmsConfig) {
  if (!config.commercialFollowupEnabled) return;
  assertFollowupConfig(config);
  await assertCommercialSchema(c); await assertOperationalProfiles(c, config);
  if (!(await c.query("SELECT to_regclass('xenia_pms.commercial_followup_schema') AS present")).rows[0].present)
    throw Error('Falta preparar el seguimiento de esta instalación.');
  const row=(await c.query('SELECT digest FROM xenia_pms.commercial_followup_schema WHERE version=$1',[FOLLOWUP_VERSION])).rows[0];
  if(row?.digest!==digest)throw Error('El seguimiento requiere su preparación aprobada.');
  await assertPhysical(c);
}
/** Caller owns the bound, ready property's setup transaction and recovery lock.
 * Additive opt-in preparation: never import hotel data or restore revoked grants. */
export async function prepareCommercialFollowup(c: Executor, config: XeniaPmsConfig) {
  assertFollowupConfig(config);
  if (!config.commercialFollowupEnabled) throw Error('El seguimiento no está seleccionado.');
  await c.query("SET LOCAL lock_timeout='3s';SET LOCAL statement_timeout='30s'");
  await assertCommercialSchema(c); await assertOperationalProfiles(c,config);
  await c.query('CREATE TABLE IF NOT EXISTS xenia_pms.commercial_followup_schema(version text PRIMARY KEY,digest text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())');
  const old=(await c.query('SELECT digest FROM xenia_pms.commercial_followup_schema WHERE version=$1',[FOLLOWUP_VERSION])).rows[0];
  if(old){await assertCommercialFollowup(c,config);return {applied:false};}
  await c.query(COMMERCIAL_FOLLOWUP_SCHEMA_SQL);
  if(!(await c.query("SELECT to_regclass('public.hospitality_marketing_exclusions') AS present")).rows[0].present)
    await c.query(specialDatesTables.find(t=>t.name==='hospitality_marketing_exclusions')!.ddl);
  await assertPhysical(c);
  for(const resource of Object.values(XENIA_FOLLOWUP)){
    const marker=await c.query('INSERT INTO resource_permission_seeds(resource_key) VALUES($1) ON CONFLICT DO NOTHING RETURNING resource_key',[resource]);
    if(marker.rowCount)for(const role of followupRoles(config))await c.query('INSERT INTO role_permissions(role,resource_key) VALUES($1,$2) ON CONFLICT DO NOTHING',[role,resource]);
  }
  await c.query('INSERT INTO xenia_pms.commercial_followup_schema(version,digest) VALUES($1,$2)',[FOLLOWUP_VERSION,digest]);
  return {applied:true};
}
