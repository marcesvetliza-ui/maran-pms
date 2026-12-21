import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { readXeniaPmsConfig, type XeniaPmsConfig } from './config';
import { assertXeniaPmsBinding } from './binding';
import { requireReadyInstance, prepareRecoverySchema, RECOVERY_LOCK } from './recovery-state';
import { assertCoreModelRuntime, coreModelUpgrade } from './core-model-upgrade';
import { schemaDigest } from './model-digest';
import { assertCommercialReportsDependencies, assertCommercialReports, prepareCommercialReports, commercialReportRoles } from './commercial-reports-schema';

export async function prepareCommercialReportsPms(config: XeniaPmsConfig, schema: string, apply = false) {
  if (!config.commercialReportsEnabled) throw Error('Seleccioná explícitamente los informes comerciales de esta propiedad.');
  if (schemaDigest(schema) !== coreModelUpgrade.targetDigest) throw Error('El modelo compilado no coincide con el núcleo aprobado.');
  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 1, connectionTimeoutMillis: 5000 });
  let c: pg.PoolClient | undefined;
  try {
    c = await pool.connect(); await c.query(apply ? 'BEGIN' : 'BEGIN READ ONLY');
    await c.query("SET LOCAL search_path=public;SET LOCAL lock_timeout='3s';SET LOCAL statement_timeout='30s'");
    await c.query('SELECT pg_advisory_xact_lock(87934230)');
    if (apply) await c.query('SELECT pg_advisory_xact_lock($1)', [RECOVERY_LOCK]);
    await assertXeniaPmsBinding(c, config); await requireReadyInstance(c); await assertCoreModelRuntime(c);
    await assertCommercialReportsDependencies(c, config);
    const installed = !!(await c.query("SELECT to_regclass('xenia_pms.commercial_reports_schema') AS present")).rows[0].present;
    if (installed) await assertCommercialReports(c, config);
    const result = apply ? await prepareCommercialReports(c, config) : { applied: false };
    if (apply) await prepareRecoverySchema(c);
    await c.query('COMMIT');
    return { ...result, status: apply || installed ? 'commercial_reports_verified' : 'commercial_reports_preview', alreadyApplied: installed,
      roles: commercialReportRoles(config), operationalDataImported: false, existingSettingsChanged: false, providersCalled: false };
  } catch (error) { await c?.query('ROLLBACK'); throw error; }
  finally { c?.release(); await pool.end(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = readXeniaPmsConfig(process.env); if (!config) throw Error('Se requiere una instalación Xenia identificada.');
  const apply = process.argv.includes('--apply'), at = process.argv.indexOf('--confirm-property');
  if (apply && (at < 0 || process.argv[at + 1] !== config.propertyId)) throw Error('La aplicación requiere --confirm-property con esta propiedad.');
  console.log(JSON.stringify(await prepareCommercialReportsPms(config, await readFile('dist/xenia-pms/schema.sql', 'utf8'), apply)));
}
