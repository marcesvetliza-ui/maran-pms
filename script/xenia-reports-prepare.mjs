import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import pg from 'pg';

const PROJECT = '04d6392e-514a-4a35-963e-1322c0671eb7';
const ENVIRONMENT = '4d702160-f43b-4fb4-b47d-d5531cfae523';
const PROPERTY = 'd779ecbf-b470-45e3-999f-102b1e3d7c98';
const REVISION = 'f40a5578ad9718b291219df115a5cbad1a9dd3e3';
const NAME = 'xenia-ensayo-reports-prepare-20261220';
const AUTHORIZATION = 'PREPARE_COMMERCIAL_REPORTS_' + PROPERTY;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const TABLES = ['room_types','rooms','rate_plans','guests','reservations','reservation_companions',
  'reservation_changelog','reservation_relocations','reservation_waitlist','charges','payments',
  'companies','agencies','groups','group_room_blocks','group_reservation_links','group_charges',
  'group_payments','group_invoices','packages','presupuestos','presupuesto_items',
  'cash_register_configs','cash_shifts','cash_movements','cash_closing_summaries','sales_invoices','system_settings'];

export function scope(env, now = Date.now()) {
  assert.equal(env.RAILWAY_PROJECT_ID, PROJECT);
  assert.equal(env.RAILWAY_ENVIRONMENT_ID, ENVIRONMENT);
  assert.equal(env.RAILWAY_SERVICE_NAME, NAME);
  assert.match(env.RAILWAY_SERVICE_ID || '', UUID);
  assert.equal(env.RAILWAY_SERVICE_ID, env.XENIA_REPORTS_PREPARE_SERVICE_ID);
  assert.equal(env.XENIA_PMS_PROPERTY_ID, PROPERTY);
  assert.equal(env.XENIA_REPORTS_PREPARE_AUTHORIZATION, AUTHORIZATION);
  assert.equal(env.XENIA_REPORTS_EXPECTED_REVISION, REVISION);
  assert.equal(env.XENIA_PMS_COMMERCIAL_REPORTS_ENABLED, 'true');
  assert.match(env.XENIA_REPORTS_PREPARE_REQUEST_ID || '', UUID);
  const until = Date.parse(env.XENIA_REPORTS_PREPARE_VALID_UNTIL || '');
  assert.ok(until > now && until - now <= 3600000);
  assert.ok(['preview','apply','verify'].includes(env.XENIA_REPORTS_PREPARE_PHASE));
  assert.ok(!Object.entries(env).some(([key,value]) => value && /^(OPENAI_|AI_INTEGRATIONS_|AFIP_|ARCA_|RESEND_|STRIPE_|RAILWAY_TOKEN$|XENIA_INITIAL_ADMIN_)/.test(key)));
  const target = new URL(env.XENIA_REPORTS_PMS_PRIVATE_URL);
  assert.equal(target.protocol, 'http:');
  assert.ok(target.hostname.endsWith('.railway.internal'));
  assert.ok(!target.username && !target.password && target.pathname === '/' && !target.search && !target.hash);
  return { phase: env.XENIA_REPORTS_PREPARE_PHASE, target: target.origin, requestId: env.XENIA_REPORTS_PREPARE_REQUEST_ID };
}

async function fingerprint(pool) {
  const c = await pool.connect(), hash = createHash('sha256'), counts = {};
  try {
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await c.query("SET LOCAL statement_timeout='10s'; SET LOCAL lock_timeout='1s'");
    for (const table of [...TABLES,'role_permissions','resource_permission_seeds']) {
      const filter = ['role_permissions','resource_permission_seeds'].includes(table) ? " WHERE resource_key <> 'sidebar:/reports'" : '';
      const rows = (await c.query(`SELECT row_to_json(t)::text AS value FROM public."${table}" t${filter} ORDER BY value`)).rows;
      counts[table] = rows.length; hash.update(table + '\n');
      for (const row of rows) hash.update(row.value + '\n');
    }
    await c.query('COMMIT');
    return { digest: hash.digest('hex'), counts };
  } catch (error) { await c.query('ROLLBACK'); throw error; }
  finally { c.release(); }
}

export async function run(env = process.env) {
  if (env.XENIA_REPORTS_PREPARE_ENABLED !== 'true') {
    console.log(JSON.stringify({ status: 'reports_preparation_disabled', databaseConnected: false })); return;
  }
  const checked = scope(env);
  const response = await fetch(checked.target + '/healthz', { signal: AbortSignal.timeout(10000) });
  assert.equal(response.status, 200);
  const health = await response.json();
  assert.equal(health.revision, REVISION); assert.equal(health.propertyId, PROPERTY);
  assert.equal(health.mode, 'commercial_validation'); assert.equal(health.readyForProduction, false);
  assert.equal(health.capabilities.commercialReports, checked.phase === 'verify');
  const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 1, connectionTimeoutMillis: 5000 });
  try {
    const before = await fingerprint(pool);
    if (checked.phase === 'verify') assert.equal(before.digest, env.XENIA_REPORTS_EXPECTED_DATA_FINGERPRINT);
    const args = ['dist/xenia-pms/commercial-reports.js'];
    if (checked.phase === 'apply') args.push('--apply','--confirm-property',PROPERTY);
    const result = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 90000, env });
    assert.equal(result.status, 0);
    const prepared = JSON.parse(result.stdout.trim());
    assert.deepEqual(prepared.roles, ['admin','comercial','jefe_recepcion','manager','resp_administracion']);
    assert.equal(prepared.providersCalled, false); assert.equal(prepared.existingSettingsChanged, false);
    assert.equal(prepared.operationalDataImported, false);
    assert.equal(prepared.status, checked.phase === 'preview' ? 'commercial_reports_preview' : 'commercial_reports_verified');
    assert.equal(prepared.applied, checked.phase === 'apply');
    assert.equal(prepared.alreadyApplied, checked.phase === 'verify');
    const after = await fingerprint(pool);
    assert.equal(after.digest, before.digest);
    console.log(JSON.stringify({ status: 'reports_preparation_checked', phase: checked.phase,
      requestId: checked.requestId, revision: health.revision, propertyMatches: true,
      applied: prepared.applied, businessDataUnchanged: true, existingPermissionsUnchanged: true,
      checkedTables: Object.keys(after.counts).length, rowCounts: after.counts, dataFingerprint: after.digest,
      modelCalls: 0, financialWrites: 0, personalAccountChanges: 0 }));
  } finally { await pool.end(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch(() => { console.log(JSON.stringify({ status: 'reports_preparation_needs_attention', code: 'check_failed' })); process.exitCode = 1; });
}
