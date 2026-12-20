import { createHash } from 'node:crypto';
import type pg from 'pg';
import { INITIAL_ROLE_PERMISSIONS } from '../permissionCatalog';
import { supportedOperationalProfiles } from '../../shared/xeniaOperationalProfiles';
import { XENIA_COMMERCIAL_REPORTS_RESOURCE } from '../../shared/xeniaCommercialReports';
import { assertCommercialSchema } from './commercial-schema';
import { assertOperationalProfiles } from './operational-profiles-schema';
import { pmsInstallationMode, type XeniaPmsConfig } from './config';

type Executor = Pick<pg.PoolClient, 'query'>;
export const COMMERCIAL_REPORTS_VERSION = '20261220-commercial-reports-v1';
// Exact dependencies of the shared report queries; no hotel data is imported.
const columns: Record<string, Record<string, string>> = {
  reservations: { id: 'character varying', guest_id: 'character varying', company_id: 'character varying', agency_id: 'character varying', hospitality_package_id: 'character varying', ota_channel_id: 'character varying', source: 'text', status: 'text', notes: 'text', created_at: 'timestamp without time zone' },
  packages: { id: 'character varying', name: 'text' },
  guests: { id: 'character varying', segment: 'text' },
  companies: { id: 'character varying', cuil_cuit: 'text' },
  group_reservation_links: { reservation_id: 'character varying' },
  sales_invoices: { id: 'integer', tipo_comprobante: 'text', numero: 'integer', estado: 'text', cae: 'text', nota_credito_id: 'integer', monto_total: 'numeric', fiscal_identity: 'jsonb', modo_ficticio: 'boolean', recipient_entity_type: 'text', recipient_entity_id: 'character varying', cliente_cuit: 'text' },
  sales_control_archive: { kind: 'text', record_id: 'text' },
};
export function commercialReportRoles(config: XeniaPmsConfig): string[] {
  const available = new Set(['admin', 'manager', ...supportedOperationalProfiles(config)]);
  return INITIAL_ROLE_PERMISSIONS[XENIA_COMMERCIAL_REPORTS_RESOURCE]
    .filter(role => available.has(role) && ['admin', 'manager', 'jefe_recepcion', 'comercial', 'resp_administracion'].includes(role)).sort();
}
export const commercialReportsDigest = (config: XeniaPmsConfig) => createHash('sha256')
  .update(JSON.stringify({ version: COMMERCIAL_REPORTS_VERSION, columns, roles: commercialReportRoles(config) })).digest('hex');
export function assertCommercialReportsConfig(config: XeniaPmsConfig) {
  if (config.commercialReportsEnabled && (config.template !== 'custom' || pmsInstallationMode(config) !== 'commercial_validation'
    || !config.operationsEnabled || !config.commercialModulesEnabled))
    throw Error('Los informes comerciales requieren una propiedad custom de validación con operaciones y módulos comerciales preparados.');
}
export async function assertCommercialReportsDependencies(c: Executor, config: XeniaPmsConfig) {
  assertCommercialReportsConfig(config);
  await assertCommercialSchema(c);
  await assertOperationalProfiles(c, config);
  const rows = (await c.query(`SELECT table_name,column_name,data_type FROM information_schema.columns
    WHERE table_schema='public' AND table_name=ANY($1::text[])`, [Object.keys(columns)])).rows;
  for (const [table, fields] of Object.entries(columns)) for (const [column, type] of Object.entries(fields)) {
    if (rows.find(row => row.table_name === table && row.column_name === column)?.data_type !== type)
      throw Error('Los informes comerciales requieren el esquema aprobado: ' + table + '.' + column);
  }
}
export async function assertCommercialReports(c: Executor, config: XeniaPmsConfig) {
  if (!config.commercialReportsEnabled) return;
  await assertCommercialReportsDependencies(c, config);
  const present = (await c.query("SELECT to_regclass('xenia_pms.commercial_reports_schema') AS present")).rows[0].present;
  if (!present) throw Error('Falta la preparación explícita de los informes comerciales de esta propiedad.');
  const row = (await c.query('SELECT digest FROM xenia_pms.commercial_reports_schema WHERE version=$1', [COMMERCIAL_REPORTS_VERSION])).rows[0];
  if (row?.digest !== commercialReportsDigest(config)) throw Error('Los informes comerciales requieren una migración explícita.');
}
export async function prepareCommercialReports(c: Executor, config: XeniaPmsConfig) {
  if (!config.commercialReportsEnabled) throw Error('Seleccioná explícitamente los informes comerciales de esta propiedad.');
  await assertCommercialReportsDependencies(c, config);
  await c.query('CREATE TABLE IF NOT EXISTS xenia_pms.commercial_reports_schema(version text PRIMARY KEY,digest text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())');
  const row = (await c.query('SELECT digest FROM xenia_pms.commercial_reports_schema WHERE version=$1', [COMMERCIAL_REPORTS_VERSION])).rows[0];
  if (row) { await assertCommercialReports(c, config); return { applied: false }; }
  // Respect an earlier native permission initialization and its later revocations.
  const marker = await c.query('INSERT INTO resource_permission_seeds(resource_key) VALUES($1) ON CONFLICT DO NOTHING RETURNING resource_key', [XENIA_COMMERCIAL_REPORTS_RESOURCE]);
  if (marker.rowCount) for (const role of commercialReportRoles(config))
    await c.query('INSERT INTO role_permissions(role,resource_key) VALUES($1,$2) ON CONFLICT DO NOTHING', [role, XENIA_COMMERCIAL_REPORTS_RESOURCE]);
  await c.query('INSERT INTO xenia_pms.commercial_reports_schema(version,digest) VALUES($1,$2)', [COMMERCIAL_REPORTS_VERSION, commercialReportsDigest(config)]);
  return { applied: true };
}
