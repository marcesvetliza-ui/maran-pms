import type pg from 'pg';
import { COMMERCIAL_FOLLOWUP_SCHEMA_SQL } from '../commercialFollowupSql';
import { specialDatesTables } from '../hospitalitySpecialDatesSchema';
import { XENIA_FOLLOWUP } from '../../shared/commercialFollowup';
import { supportedOperationalProfiles } from '../../shared/xeniaOperationalProfiles';
import { assertCommercialSchema } from './commercial-schema';
import { assertOperationalProfiles } from './operational-profiles-schema';
import type { XeniaPmsConfig } from './config';
import { FOLLOWUP_VERSION, FOLLOWUP_DIGEST, assertFollowupConfig, assertPhysical, assertCommercialFollowupSnapshot } from './commercial-followup-contract';
export { FOLLOWUP_VERSION, assertFollowupConfig } from './commercial-followup-contract';
type Executor = Pick<pg.PoolClient, 'query'>;
export function followupRoles(config: XeniaPmsConfig) {
  return ['admin','manager','reception', ...supportedOperationalProfiles(config).filter(r => ['jefe_recepcion','comercial','resp_administracion'].includes(r))];
}
export async function assertCommercialFollowup(c: Executor, config: XeniaPmsConfig) {
  if (!config.commercialFollowupEnabled) return;
  assertFollowupConfig(config);
  await assertCommercialSchema(c); await assertOperationalProfiles(c, config);
  await assertCommercialFollowupSnapshot(c, config);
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
  await c.query('INSERT INTO xenia_pms.commercial_followup_schema(version,digest) VALUES($1,$2)',[FOLLOWUP_VERSION,FOLLOWUP_DIGEST]);
  return {applied:true};
}
