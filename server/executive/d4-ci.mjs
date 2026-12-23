/** Preparation on GitHub's disposable runner. No Railway client or network relay. */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const base = 'a7a635aa01f52470645fa959d5848c2976f425eb';
export const branch = 'refs/heads/executive/etapa-2d4';
export function validateJob(env) {
  if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_REPOSITORY !== 'marcesvetliza-ui/maran-pms' ||
      env.GITHUB_REF !== branch || !['push', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME))
    throw Error('This preparation runs only on the authorized Executive branch.');
  for (const key of ['DATABASE_URL', 'PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE',
    'RAILWAY_TOKEN', 'RAILWAY_API_TOKEN', 'RAILWAY_PROJECT_ID', 'XENIA_PROPERTY_DATABASES',
    'XENIA_CONTROL_DATABASE_URL']) {
    if (env[key]) throw Error('Unexpected external configuration: ' + key);
  }
}
export function redact(text) {
  return text
    .replace(/postgres(?:ql)?:\/\/[^\s'"<>]+/gi, '<postgres-connection-redacted>')
    .replace(/\bPASSWORD\s+'(?:[^']|'')*'/gi, "PASSWORD '<redacted>'")
    .replace(/\b(access_token|refresh_token|authorization)\b\s*[:=]\s*[^\s,}]+/gi, '$1=<redacted>')
    .replace(/user_code=[A-Z0-9-]+/g, 'user_code=<redacted>');
}
export function summary(sha, checks, versions) {
  return { stage: '2D.4', purpose: 'preparation-only', base, sha,
    preparationPassed: checks.length === 9 && checks.every(c => c.exit === 0),
    railwayExecuted: false, railwaySpendUSD: 0, firstBillableResource: null,
    pilotAuthorized: false, profiles: [66, 150, 300].map(rooms => ({ rooms, status: 'NO ENSAYADO' })),
    versions, checks };
}

function command(executable, args, options = {}) {
  const result = spawnSync(executable, args, { encoding: 'utf8', timeout: 240_000,
    maxBuffer: 8 * 1024 * 1024, ...options });
  return { result, output: redact((result.stdout ?? '') + (result.stderr ?? '') +
    (result.error ? '\n' + result.error.message : '')) };
}

async function main() {
  validateJob(process.env);
  const out = resolve('.evidence/executive-2d4');
  mkdirSync(out, { recursive: true });
  const git = args => {
    const { result, output } = command('git', args, { timeout: 30_000 });
    if (result.status !== 0) throw Error('Git precondition failed: ' + output);
    return output.trim();
  };
  const sha = git(['rev-parse', 'HEAD']);
  if (!/^[a-f0-9]{40}$/.test(sha) || sha !== process.env.GITHUB_SHA)
    throw Error('Unexpected checkout revision.');
  git(['merge-base', '--is-ancestor', base, sha]);
  const bin = process.env.XENIA_PG_BIN;
  if (!bin || !bin.startsWith('/usr/lib/postgresql/18/')) throw Error('PostgreSQL 18 toolset required.');
  const versions = { node: process.version, postgres: {} };
  for (const name of ['postgres', 'initdb', 'pg_ctl', 'createdb', 'pg_dump', 'pg_restore']) {
    const path = join(bin, name);
    if (!existsSync(path)) throw Error('Missing PostgreSQL tool: ' + name);
    const { result, output } = command(path, ['--version']);
    if (result.status !== 0 || !/\b18\./.test(output)) throw Error('Unexpected PostgreSQL version: ' + name);
    versions.postgres[name] = output.trim();
  }
  const checks = [];
  const run = (name, executable, args, additions = {}) => {
    const start = performance.now();
    const { result, output } = command(executable, args, { env: { ...process.env, ...additions } });
    writeFileSync(join(out, name + '.log'), output);
    const check = { name, command: [executable, ...args], exit: result.status,
      signal: result.signal, durationMs: performance.now() - start };
    checks.push(check);
    writeFileSync(join(out, 'summary.json'), JSON.stringify(summary(sha, checks, versions), null, 2) + '\n');
    console.log(name + ': ' + (result.status === 0 ? 'PASS' : 'FAIL'));
    if (result.status !== 0) throw Error('Preparation check failed: ' + name + '; see sanitized artifact.');
  };
  try {
    run('ci-guards', 'node', ['--test', 'server/executive/d4-ci.test.mjs','server/executive/d4-export.test.mjs']);
    run('statistics-unit','python3',['server/executive/d4-report.test.py'],{PYTHONDONTWRITEBYTECODE:'1'});
    run('schema-only', 'node', ['script/build-xenia-pms.mjs', '--schema-only']);
    run('types', 'node', ['node_modules/typescript/bin/tsc', '--noEmit', '--incremental', 'false']);
    run('types-expanded', 'node', ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.executive-2d4-lab.json']);
    run('authorization-guards', 'node', ['--import', 'tsx', '--test', 'server/executive/d4-authority.test.ts']);
    run('remote-core', 'node', ['--import', 'tsx', '--test', '--test-concurrency=1',
      'server/executive/d4-runtime.test.ts', 'server/executive/d4-watchdog.test.ts',
      'server/executive/d4-bootstrap.test.ts','server/executive/d4-worker.test.ts',
      'server/executive/d4-probes.test.ts','server/executive/d4-experiment.test.ts',
      'server/executive/d4-service.test.ts','server/executive/d4-evidence.test.ts'],
      { NODE_ENV: 'test', EXECUTIVE_D4_RUNTIME_TEST: '1' });
    run('regressions', 'node', ['--import', 'tsx', '--test', '--test-concurrency=1',
      'server/executive/base.test.ts', 'server/executive/capture.test.ts',
      'server/executive/recovery-access.test.ts', 'server/xenia-pms/core-model-upgrade.test.ts',
      'server/xenia-pms/commercial-followup.test.ts', 'server/xenia-pms/recovery.test.ts'], { NODE_ENV: 'test' });
    run('input-compatibility', 'node', ['--import', 'tsx', '--test', '--test-concurrency=1',
      '--test-reporter=spec', 'server/executive/d1.test.ts'],
      { NODE_ENV: 'test', EXECUTIVE_D1_TEST: '1', D1_FUNCTIONAL: '1' });
  } finally {
    writeFileSync(join(out, 'summary.json'), JSON.stringify(summary(sha, checks, versions), null, 2) + '\n');
    const manifest = readdirSync(out).filter(n => n !== 'SHA256SUMS').sort().map(name =>
      createHash('sha256').update(readFileSync(join(out, name))).digest('hex') + '  ' + name);
    writeFileSync(join(out, 'SHA256SUMS'), manifest.join('\n') + '\n');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(redact(error.message)); process.exitCode = 1; });
}
