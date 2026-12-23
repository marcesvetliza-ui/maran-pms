/** Disposable PostgreSQL fixture. Never reads the application's DATABASE_URL. */
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

const root = await mkdtemp('/tmp/ota-vat-isolated.');
const socket = path.join(root, 'socket');
await mkdir(socket);
const binary = (name: string) => process.env.PG_BIN ? path.join(process.env.PG_BIN, name) : name;
const safeEnv = { ...process.env, DATABASE_URL: '', INVENTORY_WORKBOOK_IMPORT: '' };
const env = { ...safeEnv, DATABASE_URL: `postgresql://runner@localhost:55463/ota_vat_synthetic?host=${socket}`,
  OTA_VAT_ISOLATED_SOCKET: socket, OTA_VAT_ISOLATED_TEST: '1', CI: 'true' };
let started = false;
try {
  execFileSync(binary('initdb'), ['-D', path.join(root, 'data'), '-U', 'runner', '--no-locale', '--encoding=UTF8', '--auth=trust'], { env: safeEnv, stdio: 'pipe' });
  execFileSync(binary('pg_ctl'), ['-D', path.join(root, 'data'), '-l', path.join(root, 'postgres.log'), '-o', `-h '' -k ${socket} -p 55463`, '-w', 'start'], { env: safeEnv, stdio: 'pipe' });
  started = true;
  const admin = new pg.Client({ host: socket, port: 55463, user: 'runner', database: 'postgres' });
  await admin.connect();
  await admin.query('CREATE DATABASE ota_vat_synthetic');
  await admin.end();
  const client = new pg.Client({ connectionString: env.DATABASE_URL });
  await client.connect();
  const schema = execFileSync('node_modules/.bin/drizzle-kit', ['export', '--dialect', 'postgresql', '--schema', './shared/schema.ts'], { env: safeEnv, encoding: 'utf8', maxBuffer: 5_000_000 });
  await client.query('CREATE SEQUENCE group_payments_receipt_number_seq');
  await client.query(schema);
  // The export includes this table; CREATE TABLE IF NOT EXISTS in the legacy
  // migration cannot add its constraint afterwards. Reproduce that same
  // required constraint in this fresh fixture, without weakening readiness.
  await client.query('ALTER TABLE purchase_invoice_lines ADD CONSTRAINT purchase_invoice_lines_invoice_position_unique UNIQUE (invoice_id,line_number)');
  await client.end();
  const migrations = execFileSync('node_modules/.bin/tsx', ['script/ci-migrate.ts'], { env, encoding: 'utf8', maxBuffer: 5_000_000 });
  await writeFile(path.join(root, 'migrations.log'), migrations);
  const config = { test: { environment: 'node', globals: true, testTimeout: 20_000, hookTimeout: 60_000, fileParallelism: false,
    include: ['server/tests/tourism-vat-folio.isolated.pg.test.ts', 'server/tests/factura-t-reintegro-folio.pg.test.ts', 'server/tests/factura-t-emission.pg.test.ts'] },
    resolve: { alias: { '@shared': path.resolve('shared') } } };
  const configFile = path.join(root, 'vitest.config.mjs');
  await writeFile(configFile, `export default ${JSON.stringify(config)};\n`);
  execFileSync('node_modules/.bin/vitest', ['run', '--config', configFile], { env, stdio: 'inherit' });
  console.log(`Ensayo de IVA terminado en base sintética: ${root}`);
} finally {
  if (started) execFileSync(binary('pg_ctl'), ['-D', path.join(root, 'data'), '-m', 'immediate', '-w', 'stop'], { env: safeEnv, stdio: 'pipe' });
}
