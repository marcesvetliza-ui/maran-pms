import { spawn } from 'node:child_process';
import pg from 'pg';
// @ts-expect-error This factory owns a fresh Unix-socket-only database cluster.
import { createDisposableXeniaPostgres } from './xenia-control-postgres.mjs';

// Ignore caller database targets. These financial/module tests use only our
// new xenia_followup_test database; each suite also owns its private namespace.
const fixture = createDisposableXeniaPostgres();
const root = new pg.Pool({ connectionString: fixture.env.XENIA_CONTROL_DATABASE_URL });
try {
  await root.query('CREATE DATABASE xenia_followup_test');
  const target = new URL(fixture.env.XENIA_CONTROL_DATABASE_URL);
  target.pathname = '/xenia_followup_test';
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(OPENAI_|AI_INTEGRATIONS_|AFIP_|ARCA_|CHANNEX_|RESEND_|STRIPE_|SMTP_|SUPPORT_|RAILWAY_|XENIA_)/.test(key) ||
        /DATABASE_URL$|PASSWORD|TOKEN|SECRET|ENCRYPTION_KEY/.test(key)) delete env[key];
  }
  Object.assign(env, { DATABASE_URL: target.href, NODE_ENV: 'test', ALLOW_DESTRUCTIVE_PG_TESTS: 'true', NPM_CONFIG_UPDATE_NOTIFIER: 'false' });
  async function run(args: string[]) {
    const child = spawn(process.execPath, args, { env, stdio: 'inherit' });
    const code = await new Promise<number>((resolve, reject) => {
      child.on('error', reject); child.on('exit', value => resolve(value ?? 1));
    });
    if (code !== 0) throw new Error('Fallaron las pruebas de seguimiento en la base descartable.');
  }
  await run(['--import', 'tsx', 'script/ci-migrate.ts']);
  await run(['node_modules/vitest/vitest.mjs', 'run', '--config', 'vitest.server.pg.config.ts',
    'server/tests/xenia-commercial-followup.pg.test.ts']);
} finally { await root.end(); fixture.close(); }
