import { createHash } from 'node:crypto';
import type pg from 'pg';
import { GROUP_BLOCK_ASSIGNMENT_SCHEMA_SQL } from '../groupBlockSchema';
import { GROUP_ROOM_INVOICE_BATCH_SCHEMA_SQL } from '../groupRoomInvoiceBatchSchema';
import { CC_TRACKING_SCHEMA_SQL, CC_RECEIPT_OPERATION_SCHEMA_SQL } from '../ccReceiptSchema';
import { INITIAL_ROLE_PERMISSIONS, API_RESOURCE_PERMISSIONS } from '../permissionCatalog';
import { XENIA_COMMERCIAL_RESOURCE_KEYS } from '../../shared/xeniaCommercial';

type Executor = Pick<pg.PoolClient, 'query'>;
const roles = new Set(['admin','manager','reception']);
const defaults = { ...INITIAL_ROLE_PERMISSIONS, ...API_RESOURCE_PERMISSIONS };
const grants = XENIA_COMMERCIAL_RESOURCE_KEYS.map(key => ({key,roles:defaults[key].filter(role => roles.has(role))}));
const folios = [['group','GR'],['company','CO'],['agency','AG']] as const;
const sequenceSql = folios.map(([kind,prefix]) => `
DO $$ DECLARE first_value bigint; BEGIN
 IF to_regclass('public.folio_seq_${kind}') IS NULL THEN
  CREATE SEQUENCE public.folio_seq_${kind};
  SELECT COALESCE(MAX(SUBSTRING(codigo FROM '^${prefix}-([0-9]{1,18})$')::bigint),0)+1
   INTO first_value FROM public.folios WHERE entity_type='${kind}';
  PERFORM setval('public.folio_seq_${kind}',first_value,false);
 END IF;
END $$;`).join('\n');
const sql = GROUP_BLOCK_ASSIGNMENT_SCHEMA_SQL + GROUP_ROOM_INVOICE_BATCH_SCHEMA_SQL
  + CC_TRACKING_SCHEMA_SQL + CC_RECEIPT_OPERATION_SCHEMA_SQL + sequenceSql;
export const COMMERCIAL_SCHEMA_VERSION = '20261219-commercial-core-v1';
export const COMMERCIAL_SCHEMA_DIGEST = createHash('sha256').update(sql).update(JSON.stringify(grants)).digest('hex');

const columns: Record<string,Record<string,string>> = {
 group_reservation_links:{block_id:'character varying'},
 group_reservation_imports:{operation_id:'character varying!',fingerprint:'text!',group_id:'character varying!',reservation_id:'character varying!',result:'jsonb!',created_at:'timestamp without time zone!'},
 group_room_invoice_batches:{operation_id:'character varying!',group_id:'character varying!',actor_id:'character varying!',fingerprint:'text!',reservation_ids:'text[]!',plan:'jsonb!',status:'text!',collection_finished:'boolean!',created_at:'timestamp without time zone!'},
 cc_manual_tracking:{id:'integer!',request_id:'uuid!',sales_invoice_id:'integer',entity_name:'text!',reference:'text!',fecha:'date!',motivo:'text!',monto:'numeric(14,2)',estado:'text!',observaciones:'text',updated_by:'text',updated_at:'timestamp with time zone!',account_movement_id:'character varying'},
 cc_movement_tracking:{account_movement_id:'character varying!',estado:'text!',observaciones:'text',updated_by:'text',updated_at:'timestamp with time zone!'},
 cc_receipt_operations:{request_id:'uuid!',actor_id:'character varying!',entity_type:'character varying!',entity_id:'character varying!',fingerprint:'text!',result:'jsonb!',created_at:'timestamp with time zone!'},
};
const uniqueIndexes = ['group_reservation_imports_pkey','group_reservation_imports_reservation_id_key',
 'group_room_invoice_batches_pkey','cc_manual_tracking_pkey','cc_manual_tracking_request_id_key',
 'cc_manual_tracking_sales_invoice_id_key','cc_manual_tracking_movement_unique','cc_movement_tracking_pkey','cc_receipt_operations_pkey'];
const indexKeys: Record<string, {table: string; keys: string[]}> = {
 group_reservation_imports_pkey: {table:'group_reservation_imports',keys:['operation_id']},
 group_reservation_imports_reservation_id_key: {table:'group_reservation_imports',keys:['reservation_id']},
 group_room_invoice_batches_pkey: {table:'group_room_invoice_batches',keys:['operation_id']},
 cc_manual_tracking_pkey: {table:'cc_manual_tracking',keys:['id']},
 cc_manual_tracking_request_id_key: {table:'cc_manual_tracking',keys:['request_id']},
 cc_manual_tracking_sales_invoice_id_key: {table:'cc_manual_tracking',keys:['sales_invoice_id']},
 cc_manual_tracking_movement_unique: {table:'cc_manual_tracking',keys:['account_movement_id']},
 cc_movement_tracking_pkey: {table:'cc_movement_tracking',keys:['account_movement_id']},
 cc_receipt_operations_pkey: {table:'cc_receipt_operations',keys:['request_id']},
 group_reservation_links_block_idx: {table:'group_reservation_links',keys:['group_id','block_id']},
 group_room_invoice_batches_group_idx: {table:'group_room_invoice_batches',keys:['group_id','created_at']},
};
const indexes = ['group_reservation_links_block_idx','group_room_invoice_batches_group_idx'];

export async function assertCommercialPhysicalSchema(connection: Executor, allowMissing = false) {
 const present=(await connection.query(`SELECT c.relname AS table,a.attname AS column,
  format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull AS required
  FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND a.attnum>0 AND NOT a.attisdropped`,[Object.keys(columns)])).rows;
 for(const [table,fields] of Object.entries(columns))for(const [column,definition] of Object.entries(fields)){
  const row=present.find(r=>r.table===table&&r.column===column),required=definition.endsWith('!');
  if(!row&&allowMissing&&(!present.some(r=>r.table===table)||(table==='cc_manual_tracking'&&column==='account_movement_id')||(table==='group_reservation_links'&&column==='block_id')))continue;
  if(!row||row.type!==definition.replace(/!$/,'')||row.required!==required)
   throw Error('El esquema comercial no coincide: '+table+'.'+column);
 }
 const found=(await connection.query(`SELECT c.relname,i.indisunique,i.indisvalid,t.relname AS table,
  ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum,ord)
   JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum ORDER BY k.ord) AS keys,
  pg_get_expr(i.indpred,i.indrelid) AS predicate FROM pg_class c
  JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_index i ON i.indexrelid=c.oid JOIN pg_class t ON t.oid=i.indrelid
  WHERE n.nspname='public' AND c.relname=ANY($1::text[])`,[[...uniqueIndexes,...indexes]])).rows;
 for(const name of [...uniqueIndexes,...indexes]){
  const row=found.find(r=>r.relname===name);
  if(!row&&allowMissing)continue;
  if(!row?.indisvalid || (uniqueIndexes.includes(name)&&!row.indisunique)
   ||row.table!==indexKeys[name].table||JSON.stringify(row.keys)!==JSON.stringify(indexKeys[name].keys)
   ||(name==='cc_manual_tracking_movement_unique' ? row.predicate!=='(account_movement_id IS NOT NULL)' : row.predicate!==null))throw Error('Falta un índice comercial válido: '+name);
 }
 const sequences=(await connection.query(`SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relkind='S' AND relname=ANY($1::text[])`,[folios.map(([kind])=>'folio_seq_'+kind)])).rows;
 if(!allowMissing&&sequences.length!==folios.length)throw Error('Falta preparar los contadores de folios comerciales.');
}

export async function assertCommercialSchema(connection: Executor) {
 if(!(await connection.query("SELECT to_regclass('xenia_pms.commercial_schema') AS present")).rows[0].present)
  throw Error('Falta aplicar la preparación explícita de módulos comerciales de esta propiedad.');
 const row=(await connection.query('SELECT digest FROM xenia_pms.commercial_schema WHERE version=$1',[COMMERCIAL_SCHEMA_VERSION])).rows[0];
 if(row?.digest!==COMMERCIAL_SCHEMA_DIGEST)throw Error('La preparación comercial requiere una migración explícita.');
 await assertCommercialPhysicalSchema(connection);
}

/** The caller checks this property's binding, ready state and shared locks.
 * Existing business data, settings, grants and counters are never replaced. */
export async function prepareCommercialSchema(connection: Executor) {
 await connection.query(`CREATE TABLE IF NOT EXISTS xenia_pms.commercial_schema(
  version text PRIMARY KEY,digest text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())`);
 const previous=(await connection.query('SELECT digest FROM xenia_pms.commercial_schema WHERE version=$1',[COMMERCIAL_SCHEMA_VERSION])).rows[0];
 if(previous){await assertCommercialSchema(connection);return {applied:false};}
 await connection.query(sql);
 await assertCommercialPhysicalSchema(connection);
 for(const {key,roles:allowed} of grants){
  const marker=await connection.query(`INSERT INTO resource_permission_seeds(resource_key) VALUES($1)
   ON CONFLICT DO NOTHING RETURNING resource_key`,[key]);
  if(!marker.rows.length)continue;
  for(const role of allowed)await connection.query(`INSERT INTO role_permissions(role,resource_key) VALUES($1,$2) ON CONFLICT DO NOTHING`,[role,key]);
 }
 await connection.query('INSERT INTO xenia_pms.commercial_schema(version,digest) VALUES($1,$2)',[COMMERCIAL_SCHEMA_VERSION,COMMERCIAL_SCHEMA_DIGEST]);
 return {applied:true};
}
