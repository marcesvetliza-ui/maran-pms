import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import type { Request } from 'express';
import pg from 'pg';
// @ts-expect-error Owned Unix-socket PostgreSQL; no operational connection is used.
import { createDisposableXeniaPostgres } from '../../script/xenia-control-postgres.mjs';
// @ts-expect-error Pure common model exporter.
import { exportXeniaPmsSchema } from '../../script/xenia-pms-schema.mjs';
import { readXeniaPmsConfig } from './config';
import { setupXeniaPms } from './setup';
import { prepareCommercialReportsPms } from './commercial-reports-cli';
import { assertCommercialReports, commercialReportRoles } from './commercial-reports-schema';
import { operationalProfileDigest } from './operational-profiles-schema';
import type { SystemUserRole } from '../../shared/schema';

let fixture: ReturnType<typeof createDisposableXeniaPostgres>, root: pg.Pool;
const schema = exportXeniaPmsSchema();
let access: typeof import('./commercial-reports-access').commercialReportRequestAllowed;
let profileAccess: typeof import('./operational-profiles-access').operationalProfileRequestAllowed;
let setPermissions: typeof import('../permissions').setRolePermissionsCacheForTests;
before(async () => {
  fixture = createDisposableXeniaPostgres(); root = new pg.Pool({ connectionString: fixture.env.XENIA_CONTROL_DATABASE_URL });
  process.env.DATABASE_URL = fixture.env.XENIA_CONTROL_DATABASE_URL;
  ({ commercialReportRequestAllowed: access } = await import('./commercial-reports-access'));
  ({ operationalProfileRequestAllowed: profileAccess } = await import('./operational-profiles-access'));
  ({ setRolePermissionsCacheForTests: setPermissions } = await import('../permissions'));
});
after(async () => { await (await import('../db')).pool.end(); await root?.end(); fixture?.close(); });
async function installation(enabled = false) {
  const name = 'reports_test_' + randomUUID().replaceAll('-', ''); await root.query(`CREATE DATABASE "${name}"`);
  const url = new URL(fixture.env.XENIA_CONTROL_DATABASE_URL); url.pathname = '/' + name;
  const env = { NODE_ENV: 'test', DATABASE_URL: url.href, SESSION_SECRET: randomBytes(40).toString('hex'), XENIA_PMS_MODE: 'commercial_validation',
    XENIA_PMS_TEMPLATE: 'custom', XENIA_PMS_OPERATIONS_ENABLED: 'true', XENIA_PMS_COMMERCIAL_MODULES_ENABLED: 'true',
    XENIA_PMS_OPERATIONAL_PROFILES_ENABLED: 'true', XENIA_PMS_COMMERCIAL_REPORTS_ENABLED: String(enabled),
    XENIA_PMS_PROPERTY_NAME: 'Ensayo de informes', XENIA_PMS_ORIGIN: 'http://127.0.0.1:5191', XENIA_CONTROL_ORIGIN: 'http://127.0.0.1:4186',
    XENIA_PMS_PROPERTY_ID: randomUUID(), XENIA_PMS_CLIENT_ID: randomUUID(), XENIA_PMS_CLIENT_SECRET: randomBytes(40).toString('hex') };
  const config = readXeniaPmsConfig(env)!; await setupXeniaPms(config, schema);
  return { env, config, pool: new pg.Pool({ connectionString: url.href }) };
}
test('preview preserves the hotel; explicit preparation adds only report grants and its fenced metadata', async () => {
  const { config: base, pool } = await installation(); const config = { ...base, commercialReportsEnabled: true };
  try {
    const settings = (await pool.query('SELECT * FROM system_settings ORDER BY key')).rows;
    const old = (await pool.query('SELECT * FROM role_permissions ORDER BY role,resource_key')).rows;
    const profiles = (await pool.query('SELECT * FROM xenia_pms.operational_profiles_schema')).rows;
    const digest = operationalProfileDigest(base);
    assert.equal((await prepareCommercialReportsPms(config, schema)).status, 'commercial_reports_preview');
    assert.equal((await pool.query("SELECT to_regclass('xenia_pms.commercial_reports_schema') AS present")).rows[0].present, null);
    assert.deepEqual((await pool.query('SELECT * FROM role_permissions ORDER BY role,resource_key')).rows, old);
    await assert.rejects(setupXeniaPms(config, schema), /preparación explícita/);
    assert.equal((await prepareCommercialReportsPms(config, schema, true)).applied, true);
    await assertCommercialReports(pool, config); await setupXeniaPms(config, schema);
    assert.equal(operationalProfileDigest(config), digest);
    assert.deepEqual((await pool.query('SELECT * FROM xenia_pms.operational_profiles_schema')).rows, profiles);
    assert.deepEqual((await pool.query('SELECT * FROM system_settings ORDER BY key')).rows, settings);
    assert.deepEqual((await pool.query("SELECT * FROM role_permissions WHERE resource_key<>'sidebar:/reports' ORDER BY role,resource_key")).rows, old);
    assert.deepEqual((await pool.query("SELECT role FROM role_permissions WHERE resource_key='sidebar:/reports' ORDER BY role")).rows.map(x => x.role), ['admin', 'comercial', 'jefe_recepcion', 'manager', 'resp_administracion']);
    for (const table of ['system_users', 'rooms', 'guests', 'reservations', 'payments', 'charges', 'sales_invoices'])
      assert.equal((await pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count, '0', table);
    assert.equal((await pool.query("SELECT count(*) FROM pg_trigger WHERE tgrelid='xenia_pms.commercial_reports_schema'::regclass AND tgname='xenia_write_fence'")).rows[0].count, '1');
  } finally { await pool.end(); }
});
test('concurrent preparation is idempotent, preserves prior revocations, and refuses frozen copies', async () => {
  const { config, pool } = await installation(true);
  try {
    await pool.query("DELETE FROM role_permissions WHERE role='comercial' AND resource_key='sidebar:/reports'");
    const results = await Promise.all([prepareCommercialReportsPms(config, schema, true), prepareCommercialReportsPms(config, schema, true)]);
    assert.ok(results.every(r => !r.applied));
    await setupXeniaPms(config, schema);
    assert.equal((await pool.query("SELECT count(*) FROM role_permissions WHERE role='comercial' AND resource_key='sidebar:/reports'")).rows[0].count, '0');
    await pool.query("UPDATE xenia_pms.recovery_state SET state='frozen'");
    await assert.rejects(prepareCommercialReportsPms(config, schema, true), /recuperación/);
    await assert.rejects(pool.query('DELETE FROM xenia_pms.commercial_reports_schema'), /recuperación/);
  } finally { await pool.end(); }
});
test('a native permission marker is respected even before module preparation', async () => {
  const { config: base, pool } = await installation(); const config = { ...base, commercialReportsEnabled: true };
  try {
    await pool.query("INSERT INTO resource_permission_seeds(resource_key) VALUES('sidebar:/reports')");
    await prepareCommercialReportsPms(config, schema, true);
    assert.equal((await pool.query("SELECT count(*) FROM role_permissions WHERE resource_key='sidebar:/reports'")).rows[0].count, '0');
  } finally { await pool.end(); }
});
test('wrong property, client, mode, model, dependency, disabled flag and altered metadata fail closed', async () => {
  const { config: base, pool } = await installation(); const config = { ...base, commercialReportsEnabled: true };
  try {
    await assert.rejects(prepareCommercialReportsPms(base, schema, true));
    await assert.rejects(prepareCommercialReportsPms({ ...config, propertyId: randomUUID() }, schema, true));
    await assert.rejects(prepareCommercialReportsPms({ ...config, clientId: randomUUID() }, schema, true));
    await assert.rejects(prepareCommercialReportsPms({ ...config, commercialModulesEnabled: false }, schema, true));
    await assert.rejects(prepareCommercialReportsPms(config, schema + '\n', true));
    await pool.query('ALTER TABLE guests RENAME COLUMN segment TO missing_segment');
    await assert.rejects(prepareCommercialReportsPms(config, schema, true), /guests.segment/);
    assert.equal((await pool.query("SELECT to_regclass('xenia_pms.commercial_reports_schema') AS present")).rows[0].present, null);
    await pool.query('ALTER TABLE guests RENAME COLUMN missing_segment TO segment');
    await prepareCommercialReportsPms(config, schema, true);
    await pool.query("UPDATE xenia_pms.commercial_reports_schema SET digest='altered'");
    await assert.rejects(setupXeniaPms(config, schema), /migración explícita/);
    assert.throws(() => readXeniaPmsConfig({ XENIA_PMS_MODE: 'qa', XENIA_PMS_COMMERCIAL_REPORTS_ENABLED: 'true' }), /informes comerciales/);
    assert.throws(() => readXeniaPmsConfig({ XENIA_PMS_MODE: 'qa', XENIA_PMS_COMMERCIAL_REPORTS_ENABLED: 'yes' }), /requiere true o false/);
  } finally { await pool.end(); }
});
test('compiled CLI previews by default and requires the exact property before writing', async () => {
  const { env, config, pool } = await installation();
  try {
    const run = (args: string[]) => spawnSync(process.execPath, ['dist/xenia-pms/commercial-reports.js', ...args], { env: { ...env, PATH: process.env.PATH, XENIA_PMS_COMMERCIAL_REPORTS_ENABLED: 'true' }, encoding: 'utf8', timeout: 30000 });
    const preview = run([]); assert.equal(preview.status, 0, preview.stderr); assert.equal(JSON.parse(preview.stdout).status, 'commercial_reports_preview');
    assert.notEqual(run(['--apply']).status, 0); assert.notEqual(run(['--apply', '--confirm-property', randomUUID()]).status, 0);
    const applied = run(['--apply', '--confirm-property', config.propertyId]); assert.equal(applied.status, 0, applied.stderr);
    await assertCommercialReports(pool, { ...config, commercialReportsEnabled: true });
  } finally { await pool.end(); }
});
test('reports require prepared capability and the current permission; guessed financial URLs and writes stay denied', async () => {
  const { config, pool } = await installation(true);
  try {
    const rows = (await pool.query('SELECT role,resource_key AS "resourceKey" FROM role_permissions')).rows;
    setPermissions(rows);
    const req = (role: string, method: string, path: string) => ({ user: { role }, method, path }) as Request;
    for (const role of commercialReportRoles(config)) for (const path of ['/api/reports/commercial/package-sales', '/api/reports/commercial/reservation-segments']) {
      assert.equal(access(req(role, 'GET', path), config), true);
      assert.equal(profileAccess(req(role, 'GET', path), config), true);
      assert.equal(access(req(role, 'HEAD', path), config), true);
      assert.equal(access(req(role, 'GET', path), { ...config, commercialReportsEnabled: false }), false);
      for (const method of ['POST', 'PATCH', 'DELETE']) assert.equal(access(req(role, method, path), config), false);
    }
    for (const role of ['xenia_viewer', 'reception', 'housekeeping', 'ama_de_llaves', 'maintenance', 'responsable_area'])
      assert.equal(access(req(role, 'GET', '/api/reports/commercial/package-sales'), config), false, role);
    for (const role of ['housekeeping', 'ama_de_llaves', 'maintenance', 'responsable_area'])
      for (const path of ['/api/reports/payments', '/api/reports/billing', '/api/reports/occupancy', '/api/companies/other/commercial-summary'])
        assert.equal(profileAccess(req(role, 'GET', path), config), false, role + path);
    for (const path of ['/api/reports/commercial/package-sales/extra', '/api/reports/commercial/unknown', '/api/companies/id/commercial-summary/extra'])
      assert.equal(access(req('admin', 'GET', path), config), false, path);
    assert.equal(access(req('reception', 'GET', '/api/companies/id/commercial-summary'), config), true);
    setPermissions(rows.filter(r => r.role !== 'comercial' || r.resourceKey !== 'sidebar:/reports'));
    assert.equal(access(req('comercial', 'GET', '/api/reports/commercial/package-sales'), config), false);
    assert.equal(profileAccess(req('comercial', 'GET', '/api/reports/commercial/package-sales'), config), false);
    // A viewer can never inherit financial reporting through an accidental grant.
    setPermissions([{ role: 'xenia_viewer' as SystemUserRole, resourceKey: 'sidebar:/reports' }]);
    assert.equal(access(req('xenia_viewer', 'GET', '/api/reports/commercial/package-sales'), config), false);
  } finally { await pool.end(); }
});

test('shared SQL reads only the configured physical property, with isolated company identities', async () => {
  const a = await installation(true), b = await installation(true);
  try {
    await a.pool.query("INSERT INTO companies(id,razon_social,cuil_cuit) VALUES('company','Synthetic A','30123456781')");
    await b.pool.query("INSERT INTO companies(id,razon_social,cuil_cuit) VALUES('company','Synthetic B','30999999999'),('only-b','Synthetic B only','30777777777')");
    const sql = "INSERT INTO sales_invoices(id,tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_neto,monto_total,recipient_entity_type,recipient_entity_id,modo_ficticio,estado,fiscal_identity) VALUES(1,'FB',1,1,'2026-12-20','Synthetic','consumidor_final',$1,$1,'company','company',true,'emitida','{\"environment\":\"ficticio\"}')";
    await a.pool.query(sql,[100]); await b.pool.query(sql,[200]);
    const script = "const {getCompanyCommercialSummary}=await import('./server/commercialReports.ts');const {pool}=await import('./server/db.ts');try{console.log(JSON.stringify({own:await getCompanyCommercialSummary('company'),other:await getCompanyCommercialSummary('only-b')}));}finally{await pool.end();}";
    const read = (url: string) => {
      const result = spawnSync(process.execPath, ['--import','tsx','--input-type=module','-e',script], {env:{PATH:process.env.PATH,NODE_ENV:'test',DATABASE_URL:url},encoding:'utf8',timeout:30000});
      assert.equal(result.status,0,result.stderr); return JSON.parse(result.stdout);
    };
    const first=read(a.config.databaseUrl),second=read(b.config.databaseUrl);
    assert.equal(first.own.billing[0].net,100);assert.equal(first.other,null);
    assert.equal(second.own.billing[0].net,200);assert.equal(second.other.reservationCount,0);
  } finally {await a.pool.end();await b.pool.end();}
});
