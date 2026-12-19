import {createHash} from 'node:crypto';
import type pg from 'pg';
import {XENIA_PROPERTY_ROLES,XENIA_OPERATIONAL_PROPERTY_ROLES,isOperationalPropertyRole} from '../../shared/xeniaPropertyRoles';
const literals=(values:readonly string[])=>values.map(value=>"'"+value+"'").join(',');
export const PROPERTY_ROLE_SCHEMA_SQL=`
ALTER TABLE xenia_control.memberships DROP CONSTRAINT memberships_role_check;
ALTER TABLE xenia_control.memberships ADD CONSTRAINT memberships_role_check CHECK(role IN (${literals(XENIA_PROPERTY_ROLES)}));
ALTER TABLE xenia_control.pms_installations ADD COLUMN operational_roles text[] NOT NULL DEFAULT '{}';
ALTER TABLE xenia_control.pms_installations ADD CONSTRAINT pms_operational_roles_known CHECK(operational_roles <@ ARRAY[${literals(XENIA_OPERATIONAL_PROPERTY_ROLES)}]::text[]);
`;
export const PROPERTY_ROLE_SCHEMA_DIGEST=createHash('sha256').update(PROPERTY_ROLE_SCHEMA_SQL).digest('hex');
type Executor=Pick<pg.PoolClient,'query'>;
export class PropertyRoleUnavailableError extends Error{readonly status=409;}
/** A named profile can be assigned only after this property's authenticated PMS
 * announces that its local permissions and runtime are ready for that profile. */
export async function requireSupportedPropertyRole(c:Executor,propertyIds:string[],role:string){
 if(!isOperationalPropertyRole(role))return;
 const result=await c.query(`SELECT p.id FROM xenia_control.properties p JOIN xenia_control.pms_installations i ON i.property_id=p.id
 WHERE p.id=ANY($1::uuid[]) AND p.status='active' AND p.storage_kind='pms' AND i.enabled AND i.verified_revision IS NOT NULL AND $2=ANY(i.operational_roles) FOR SHARE OF p,i`,[propertyIds,role]);
 if(result.rowCount!==propertyIds.length)throw new PropertyRoleUnavailableError('Este perfil todavía no está preparado en todos los establecimientos elegidos.');
}
