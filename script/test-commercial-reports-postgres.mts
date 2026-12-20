import { spawn } from 'node:child_process';
import pg from 'pg';
// @ts-expect-error This helper owns and removes its Unix-socket-only cluster.
import { createDisposableXeniaPostgres } from './xenia-control-postgres.mjs';
// @ts-expect-error Pure schema exporter; no operational connection.
import { exportXeniaPmsSchema } from './xenia-pms-schema.mjs';
import { setupXeniaPms } from '../server/xenia-pms/setup';
import { randomUUID, randomBytes } from 'node:crypto';

// Always make our own database; never accept DATABASE_URL as a target.
const fixture = createDisposableXeniaPostgres();
const root = new pg.Pool({ connectionString: fixture.env.XENIA_CONTROL_DATABASE_URL });
try {
  await root.query('CREATE DATABASE commercial_reports_test');
  const target = new URL(fixture.env.XENIA_CONTROL_DATABASE_URL); target.pathname = '/commercial_reports_test';
  await setupXeniaPms({ mode: 'commercial_validation', databaseUrl: target.href, sessionSecret: randomBytes(40).toString('hex'),
    origin: 'http://127.0.0.1:5191', controlOrigin: 'http://127.0.0.1:4186', propertyId: randomUUID(), clientId: randomUUID(),
    clientSecret: randomBytes(40).toString('hex'), template: 'custom', propertyName: 'Datos ficticios de informes', production: false,
    operationsEnabled: true, commercialModulesEnabled: true, commercialReportsEnabled: true }, exportXeniaPmsSchema());
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^(OPENAI_|AI_INTEGRATIONS_|AFIP_|ARCA_|CHANNEX_|RESEND_|STRIPE_|SUPPORT_|RAILWAY_|XENIA_)/.test(key) || /DATABASE_URL$|PASSWORD|TOKEN|SECRET|ENCRYPTION_KEY/.test(key)) delete env[key];
  Object.assign(env, { DATABASE_URL: target.href, NODE_ENV: 'test', ALLOW_DESTRUCTIVE_PG_TESTS: 'true' });
  const child = spawn(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', '--config', 'vitest.server.pg.config.ts', 'server/tests/commercial-reports.pg.test.ts'], { env, stdio: 'inherit' });
  const code = await new Promise<number>((resolve, reject) => { child.on('error', reject); child.on('exit', value => resolve(value ?? 1)); });
  if (code !== 0) throw Error('Fallaron las pruebas PostgreSQL de los informes comerciales.');
} finally { await root.end(); fixture.close(); }
