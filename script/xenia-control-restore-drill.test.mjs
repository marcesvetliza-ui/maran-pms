// Requires tsx and local PostgreSQL 18 server/client tools. Never reads an
// operational DATABASE_URL. Every connection below belongs to these fixtures.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import pg from 'pg';
import { createDisposableXeniaPostgres } from './xenia-control-postgres.mjs';
import { setupControl } from '../server/xenia-control/setup.ts';
import { readControlConfig } from '../server/xenia-control/config.ts';

const script = join(dirname(fileURLToPath(import.meta.url)), 'xenia-control-restore-drill.sh');
const original = readFileSync(script, 'utf8');
const nativeClient = process.env.XENIA_PG_BIN;
assert(nativeClient, 'Use an owned directory with PostgreSQL 18 server/client tools.');
const source = createDisposableXeniaPostgres();
const target = createDisposableXeniaPostgres();
const sourceUrl = new URL(source.env.XENIA_CONTROL_DATABASE_URL);
const targetUrl = new URL(target.env.XENIA_CONTROL_DATABASE_URL);
const sourceSocket = sourceUrl.searchParams.get('host');
const targetSocket = targetUrl.searchParams.get('host');
const sourcePool = new pg.Pool({ connectionString: sourceUrl.toString() });
const targetPool = new pg.Pool({ connectionString: targetUrl.toString() });
const directory = join(target.base, 'drill-test');
mkdirSync(directory, { mode: 0o700 });
const claim = join(directory, 'attempt');
const service = 'xenia-control-recovery-test-20991231';
const baseEnv = {
  ...process.env,
  RAILWAY_SERVICE_NAME: service,
  PGUSER: decodeURIComponent(targetUrl.username),
  PGDATABASE: targetUrl.pathname.slice(1),
  XENIA_RECOVERY_TEST_SOURCE_HOST: 'fixture.railway.internal',
  XENIA_RECOVERY_TEST_SOURCE_USER: decodeURIComponent(sourceUrl.username),
  XENIA_RECOVERY_TEST_SOURCE_DATABASE: sourceUrl.pathname.slice(1),
  XENIA_RECOVERY_TEST_SOURCE_PASSWORD: 'synthetic-fixture-password',
};
function fixtureScript(socket = targetSocket) {
  return original
    .replace('PGHOST="$XENIA_RECOVERY_TEST_SOURCE_HOST" PGHOSTADDR=\'\' PGPORT=5432', `PGHOST="${sourceSocket}" PGHOSTADDR='' PGPORT=55487`)
    .replace('PGHOST=127.0.0.1 PGHOSTADDR=127.0.0.1 PGPORT=5432', `PGHOST="${socket}" PGHOSTADDR='' PGPORT=55487`)
    .replace('claim=/tmp/xenia-central-drill-attempt-${expected_service}', `claim="${claim}"`);
}
async function run(text, overrides = {}) {
  const path = join(directory, 'fixture.sh');
  writeFileSync(path, text, { mode: 0o600 });
  const child = spawn('timeout', ['-k','20s','240s','bash',path,'--target-service',service,'--confirm','ISOLATED_REVIEW_ONLY'], {
    env: { ...baseEnv, ...overrides }, stdio: ['ignore','pipe','pipe'],
  });
  let output='', error='';
  child.stdout.on('data', c => output += c);
  child.stderr.on('data', c => error += c);
  const code = await new Promise((resolve, reject) => {
    child.once('error', reject); child.once('close', resolve);
  });
  const line = output.trim().split('\n').filter(Boolean).at(-1);
  let report;
  try { report = JSON.parse(line); }
  catch { throw Error(`No fixed report (exit ${code}, stdout ${output.slice(-300)}, stderr ${error.slice(-2400)}).`); }
  return { code, report };
}
async function noReviewDatabase() {
  assert.equal((await targetPool.query("SELECT count(*)::int AS n FROM pg_database WHERE datname LIKE 'xenia_review_%'")).rows[0].n, 0);
}
const cases=[];
try {
  await setupControl(readControlConfig(source.env));
  await sourcePool.query("INSERT INTO xenia_control.sessions(sid,sess,expire) VALUES('fixture-old-session','{\"fixture\":true}',now()+interval '1 hour')");
  const before = (await sourcePool.query('SELECT count(*)::int AS n FROM xenia_control.principals WHERE active')).rows[0].n;
  assert(before>0);

  const result = await run(fixtureScript());
  assert.equal(result.code,0,JSON.stringify(result.report));
  assert.equal(result.report.status,'central_logical_restore_verified');
  for (const key of ['sameSnapshot','tableDataHashesMatch','catalogMatches','constraintsValid','restoredAccessDisabled','recoveryFenceVerified','reviewDatabaseRemoved','temporaryFilesRemoved']) assert.equal(result.report[key],true,key);
  assert.equal(result.report.applicationVerified,false);
  assert.equal(result.report.nativeSnapshotRestored,false);
  assert.equal(result.report.transientTablesEmpty,4);
  assert.equal(result.report.sourceWrites,0);
  await noReviewDatabase();
  assert.equal((await sourcePool.query('SELECT count(*)::int AS n FROM xenia_control.principals WHERE active')).rows[0].n,before);
  assert.equal((await sourcePool.query('SELECT count(*)::int AS n FROM xenia_control.sessions')).rows[0].n,1);
  cases.push('real-schema restoration, hashes, fencing and cleanup; original users/sessions retained');

  const retry = await run(fixtureScript());
  assert.equal(retry.report.check,'attempt_already_started');
  cases.push('repeat attempt refused on the same replica');
  rmSync(claim,{recursive:true});

  const same = await run(fixtureScript(sourceSocket));
  assert.equal(same.report.check,'distinct_physical_target');
  cases.push('same physical source and target refused');
  assert.equal(existsSync(claim),false);

  await targetPool.query('CREATE TABLE public.preserve_me(id int); INSERT INTO public.preserve_me VALUES(42)');
  const occupied = await run(fixtureScript());
  assert.equal(occupied.report.check,'target_not_empty');
  assert.equal((await targetPool.query('SELECT id FROM public.preserve_me')).rows[0].id,42);
  await targetPool.query('DROP TABLE public.preserve_me');
  cases.push('occupied destination preserved');

  await sourcePool.query('CREATE TABLE public.unexpected_table(id int)');
  const unrecognized = await run(fixtureScript());
  assert.equal(unrecognized.report.check,'source_profile');
  await sourcePool.query('DROP TABLE public.unexpected_table');
  await noReviewDatabase();
  rmSync(claim,{recursive:true});
  cases.push('unrecognized source profile refused');

  const tools = join(directory,'tools'); mkdirSync(tools);
  const wrapper = `#!/usr/bin/env node
const {spawnSync,execFileSync}=require('node:child_process');
const r=spawnSync(${JSON.stringify(join(nativeClient,'pg_dump'))},process.argv.slice(2),{stdio:'inherit'});
if(r.status===0 && !process.argv.includes('--version')) execFileSync(${JSON.stringify(join(nativeClient,'psql'))},['-X','-qAt','-v','ON_ERROR_STOP=1','-h',${JSON.stringify(sourceSocket)},'-p','55487','-U',${JSON.stringify(decodeURIComponent(sourceUrl.username))},'-d',${JSON.stringify(sourceUrl.pathname.slice(1))},'-c',"INSERT INTO xenia_control.audit(action) VALUES('concurrent-fixture-write')"],{env:{...process.env,PGOPTIONS:'',PGHOSTADDR:''},stdio:'ignore'});
process.exit(r.status===null?1:r.status);
`;
  writeFileSync(join(tools,'pg_dump'),wrapper,{mode:0o700});
  const concurrent = await run(fixtureScript(),{PATH:tools+':'+process.env.PATH});
  assert.equal(concurrent.code,0,JSON.stringify(concurrent.report));
  assert.equal((await sourcePool.query("SELECT count(*)::int AS n FROM xenia_control.audit WHERE action='concurrent-fixture-write'")).rows[0].n,1);
  await noReviewDatabase(); rmSync(claim,{recursive:true});
  cases.push('concurrent source write permitted while snapshot comparison remains exact');

  writeFileSync(join(tools,'pg_restore'),`#!/usr/bin/env node
const fs=require('node:fs'),{spawnSync}=require('node:child_process');
if(!process.argv.includes('--version'))fs.writeFileSync(process.argv.at(-1),'invalid-fixture-archive');
const r=spawnSync(${JSON.stringify(join(nativeClient,'pg_restore'))},process.argv.slice(2),{stdio:'inherit'});process.exit(r.status===null?1:r.status);
`,{mode:0o700});
  rmSync(join(tools,'pg_dump'));
  const corrupt = await run(fixtureScript(),{PATH:tools+':'+process.env.PATH});
  assert.notEqual(corrupt.code,0);
  assert.equal(corrupt.report.check,'restore');
  assert.equal(corrupt.report.reviewDatabaseRemoved,true);
  assert.equal(corrupt.report.temporaryFilesRemoved,true);
  await noReviewDatabase();
  cases.push('invalid archive rejected and newly created review database removed');
  console.log(JSON.stringify({status:'central_restore_drill_local_tests_passed',cases,productionConnections:0,network:'Unix sockets only',sourceSchema:'actual ControlStore setup with fictitious data'}));
} finally {
  await sourcePool.end(); await targetPool.end();
  target.close(); source.close();
}
