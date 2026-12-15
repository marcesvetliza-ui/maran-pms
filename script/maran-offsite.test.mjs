import { test } from 'node:test';
import pg from 'pg';
import { userInfo } from 'node:os';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { mkdtemp, writeFile, readFile, rm, mkdir, symlink, readdir } from 'node:fs/promises';
import path from 'node:path';
import { TARGET, LIMITS, readConfig, masterKey, dayInArgentina, canUseOffsite, hash } from '../server/maran-offsite/policy.mjs';
import { encryptFile, verifyFile, sealManifest, readManifest } from '../server/maran-offsite/crypto.mjs';
import { sign, createR2, parseList } from '../server/maran-offsite/r2.mjs';
import { command, inventory, compareInventory, archiveFiles, compareTar, verifyDatabaseCatalog } from '../server/maran-offsite/source.mjs';
import { startAttempt, finishAttempt, readState } from '../server/maran-offsite/state.mjs';
import { checkReady, capture } from '../server/maran-offsite/runner.mjs';

const credentials = { accessKeyId: 'a'.repeat(32), secretAccessKey: 'b'.repeat(64) };
const fixtureEnv = () => ({
  MARAN_OFFSITE_BACKUP_ENABLED: 'true', RAILWAY_PROJECT_ID: TARGET.project,
  RAILWAY_ENVIRONMENT_ID: TARGET.environment, RAILWAY_SERVICE_ID: TARGET.service,
  HR_BACKUP_DIRECTORY: TARGET.files, HR_BACKUP_STORAGE_DURABLE: 'true', DATABASE_URL: 'postgresql://fixture:invented@localhost/fixture',
  RAILWAY_GIT_COMMIT_SHA: '1'.repeat(40), MARAN_R2_ACCESS_KEY_ID: credentials.accessKeyId,
  MARAN_R2_SECRET_ACCESS_KEY: credentials.secretAccessKey, MARAN_BACKUP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  HR_BACKUP_KEY: randomBytes(32).toString('base64'), TOTP_ENCRYPTION_KEY: 'invented-totp-key-'.repeat(3),
  CHANNEX_CREDENTIALS_ENCRYPTION_KEY: 'invented-channex-key-'.repeat(3),
  ONLINE_PAYMENTS_ENCRYPTION_KEY: 'invented-payment-data-key-'.repeat(3),
  GOOGLE_BUSINESS_ENCRYPTION_KEY: 'invented-google-data-key-'.repeat(3),
});
const meta = () => ({ system: 'maran', project: TARGET.project, bucket: TARGET.bucket, run: randomUUID(), keyVersion: 'fixture-v1', component: 'database' });
async function directory(fn) {
  const root = await mkdtemp('/tmp/maran-offsite-test-');
  try { return await fn(root); } finally { await rm(root, { recursive: true, force: true }); }
}
export function mockR2({ corruptComponent = null, failManifestRead = false, initialBytes = 108 } = {}) {
  const objects = new Map(), methods = [];
  const fetchImpl = async (url, options) => {
    methods.push(options.method);
    assert.equal(url.origin, TARGET.endpoint);
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.host, new URL(TARGET.endpoint).host);
    assert.equal(options.headers.authorization.includes(credentials.secretAccessKey), false);
    if (url.searchParams.get('list-type') === '2') {
      const sizes = [initialBytes, ...[...objects.values()].map(b => b.length)];
      return new Response(`<ListBucketResult><IsTruncated>false</IsTruncated>${sizes.map(n => `<Contents><Size>${n}</Size></Contents>`).join('')}</ListBucketResult>`);
    }
    const key = url.pathname.slice(('/' + TARGET.bucket + '/').length);
    if (options.method === 'PUT') {
      if (objects.has(key)) return new Response('', { status: 412 });
      assert.equal(options.headers['if-none-match'], '*');
      const chunks = [];
      if (Buffer.isBuffer(options.body)) chunks.push(options.body);
      else for await (const part of options.body) chunks.push(part);
      const buffer = Buffer.concat(chunks);
      assert.equal(String(buffer.length), options.headers['content-length']);
      assert.equal(hash(buffer), options.headers['x-amz-content-sha256']);
      objects.set(key, buffer);
      return new Response('');
    }
    assert.equal(options.method, 'GET');
    let buffer = objects.get(key);
    if (!buffer) return new Response('', { status: 404 });
    buffer = Buffer.from(buffer);
    if (corruptComponent && key.includes(corruptComponent)) buffer[buffer.length - 20] ^= 1;
    if (failManifestRead && key.endsWith('manifest.json')) buffer[buffer.length - 3] ^= 1;
    return new Response(buffer, { headers: { 'content-length': String(buffer.length) } });
  };
  return { fetchImpl, objects, methods };
}

test('short child output survives process exit before its consumer opens the encrypted destination', async () => {
  const task=command(process.execPath,['-e','process.stdout.write("invented-short-output")'],AbortSignal.timeout(5000));
  task.child.stdin.end();await task.done;
  const chunks=[];for await(const part of task.stream)chunks.push(part);
  await task.finish();assert.equal(Buffer.concat(chunks).toString(),'invented-short-output');
});

test('disabled and wrong installation fail before any SQL, files or HTTP request', async () => {
  let accessed = false;
  const dependencies = { clientFactory: () => { accessed = true; throw Error('must not connect'); }, fetchImpl: () => { accessed = true; } };
  assert.equal((await checkReady({}, dependencies)).error, 'MANUAL_BACKUP_DISABLED');
  const env = fixtureEnv(); env.RAILWAY_PROJECT_ID = 'another-project';
  assert.equal((await capture(env, dependencies)).error, 'SOURCE_INSTALLATION_REJECTED');
  assert.equal(accessed, false);
});
test('canonical key, destination and recovery-key guards fail closed', () => {
  const env = fixtureEnv(), config = readConfig(env); config.key.fill(0);
  for (const value of ['', 'a'.repeat(43) + '=', randomBytes(16).toString('base64'), 'copied-name=value']) assert.throws(() => masterKey(value));
  for (const changes of [{ MARAN_R2_ENDPOINT: 'https://unreviewed.invalid' }, { MARAN_R2_BUCKET: 'xenia' },
    { AWS_ENDPOINT_URL: 'https://unreviewed.invalid' }, { HR_BACKUP_STORAGE_DURABLE: 'false' },
    { HR_BACKUP_KEY: '' }, { TOTP_ENCRYPTION_KEY: '' }, { CHANNEX_CREDENTIALS_ENCRYPTION_KEY: '' }, { RAILWAY_GIT_COMMIT_SHA: '' }]) {
    assert.throws(() => readConfig({ ...env, ...changes }));
  }
});
test('the capsule preserves provider data keys, including their legacy fallback, without copying API credentials', () => {
  const env=fixtureEnv(), session='invented-session-fallback-'.repeat(3);
  const config=readConfig({...env,SESSION_SECRET:session,OPENAI_API_KEY:'invented-runtime-provider',GOOGLE_BUSINESS_CLIENT_SECRET:'invented-oauth-client'});
  try {
    assert.equal(config.recoveryKeys.ONLINE_PAYMENTS_ENCRYPTION_KEY === env.ONLINE_PAYMENTS_ENCRYPTION_KEY,true);
    assert.equal(config.recoveryKeys.GOOGLE_BUSINESS_ENCRYPTION_KEY === env.GOOGLE_BUSINESS_ENCRYPTION_KEY,true);
    for(const name of ['SESSION_SECRET','OPENAI_API_KEY','GOOGLE_BUSINESS_CLIENT_SECRET']) assert.equal(Object.hasOwn(config.recoveryKeys,name),false);
  } finally {config.key.fill(0);}
  const legacy={...env,SESSION_SECRET:session}; delete legacy.ONLINE_PAYMENTS_ENCRYPTION_KEY;legacy.GOOGLE_BUSINESS_ENCRYPTION_KEY='';
  const fallback=readConfig(legacy);
  try {
    assert.equal(fallback.recoveryKeys.ONLINE_PAYMENTS_ENCRYPTION_KEY === session,true);
    assert.equal(fallback.recoveryKeys.GOOGLE_BUSINESS_ENCRYPTION_KEY === session,true);
    assert.equal(Object.hasOwn(fallback.recoveryKeys,'SESSION_SECRET'),false);
  } finally {fallback.key.fill(0);}
});
test('unconfigured optional providers keep the old capsule profile; malformed effective keys fail before I/O',async()=>{
  const old=fixtureEnv();delete old.ONLINE_PAYMENTS_ENCRYPTION_KEY;delete old.GOOGLE_BUSINESS_ENCRYPTION_KEY;
  const config=readConfig(old);
  try {assert.equal(Object.keys(config.recoveryKeys).length,3);}finally{config.key.fill(0);}
  for(const changes of [{ONLINE_PAYMENTS_ENCRYPTION_KEY:'short'},{GOOGLE_BUSINESS_ENCRYPTION_KEY:'short'},
    {ONLINE_PAYMENTS_ENCRYPTION_KEY:'x'.repeat(4097)},{GOOGLE_BUSINESS_ENCRYPTION_KEY:'',ONLINE_PAYMENTS_ENCRYPTION_KEY:'',SESSION_SECRET:'short'}]){
    let calls=0;const result=await capture({...fixtureEnv(),...changes},{clientFactory:()=>{calls++;throw Error('no SQL');},fetchImpl:()=>{calls++;throw Error('no HTTP');}});
    assert.equal(result.error,'RECOVERY_KEYS_MISSING');assert.equal(calls,0);
    assert.equal(JSON.stringify(result).includes('short'),false);
  }
});
test('daily counter uses Argentina boundary and interrupted attempts survive restart', async () => directory(async root => {
  const before = new Date('2026-12-10T02:59:59Z'), after = new Date('2026-12-10T03:00:00Z');
  assert.equal(dayInArgentina(before), '2026-12-09'); assert.equal(dayInArgentina(after), '2026-12-10');
  for (let i = 0; i < 3; i++) await startAttempt(randomUUID(), before, root);
  await assert.rejects(startAttempt(randomUUID(), before, root), /DAILY_ATTEMPT_LIMIT/);
  const id = randomUUID(); await startAttempt(id, after, root);
  await finishAttempt({ id, state: 'failed', error: 'R2_NETWORK_FAILED' }, root);
  assert.equal((await readState(root)).length, 4);
  assert.equal((await readState(root)).at(-1).state, 'failed');
}));
test('only administrator JSON requests from the exact Maran origin can create copies', () => {
  const headers = { origin: 'https://maranpms.com.ar', 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
  assert.equal(canUseOffsite({ role: 'admin' }, headers, headers.origin), true);
  for (const role of ['reception', 'manager', undefined]) assert.equal(canUseOffsite({ role }, headers, headers.origin), false);
  for (const changes of [{ origin: 'https://demo.maranpms.com.ar' }, { 'sec-fetch-site': 'cross-site' }, { 'content-type': 'text/plain' }]) {
    assert.equal(canUseOffsite({ role: 'admin' }, { ...headers, ...changes }, headers.origin), false);
  }
});
test('stream encryption, readback, truncation, tampering and identity mismatch', async () => directory(async root => {
  const key = randomBytes(32), identity = meta(), file = path.join(root, 'copy.enc');
  const source = Buffer.from('Invented confidential fixture.\n'.repeat(400));
  const proof = await encryptFile(Readable.from([source.subarray(0, 91), source.subarray(91)]), file, key, identity, 65536);
  const expected = { ...proof, ...identity }; const parts = [];
  await verifyFile(file, key, expected, 65536, undefined, part => parts.push(Buffer.from(part)));
  assert.equal(Buffer.concat(parts).equals(source), true);
  await assert.rejects(verifyFile(file, randomBytes(32), expected, 65536), /AUTHENTICATION_FAILED/);
  await assert.rejects(verifyFile(file, key, { ...expected, run: randomUUID() }, 65536), /IDENTITY_MISMATCH/);
  const original = await readFile(file), altered = Buffer.from(original); altered[altered.length - 20] ^= 1;
  await writeFile(file, altered);
  await assert.rejects(verifyFile(file, key, expected, 65536), /AUTHENTICATION_FAILED/);
  await writeFile(file, original.subarray(0, -1));
  await assert.rejects(verifyFile(file, key, expected, 65536), /SIZE_INVALID/);
  key.fill(0);
}));
test('component limits stop the stream and completion marker is authenticated', async () => directory(async root => {
  const key = randomBytes(32), identity = meta();
  await assert.rejects(encryptFile(Readable.from([Buffer.alloc(4096)]), path.join(root, 'too-large.enc'), key, identity, 2048), /LIMIT_EXCEEDED/);
  const payload = { system: 'maran', project: TARGET.project, bucket: TARGET.bucket, run: identity.run, restorationVerified: false };
  const encoded = sealManifest(payload, key); assert.deepEqual(readManifest(encoded, key), payload);
  const changed = JSON.parse(encoded); changed.payload = Buffer.from('altered').toString('base64');
  assert.throws(() => readManifest(Buffer.from(JSON.stringify(changed)), key), /AUTHENTICATION_FAILED/);
  assert.throws(() => readManifest(encoded, randomBytes(32)), /AUTHENTICATION_FAILED/);
  key.fill(0);
}));
test('file capture includes private objects and empty directories; excludes only own state and known atomic files', async () => directory(async root => {
  const files = path.join(root, 'files'); await mkdir(files); await mkdir(path.join(files, 'empty'));
  await mkdir(path.join(files, '.maran-offsite-state')); await writeFile(path.join(files, '.maran-offsite-state', 'journal.json'), 'private state');
  await writeFile(path.join(files, 'original.hrbackup'), 'Invented encrypted RRHH snapshot');
  await writeFile(path.join(files, '.rrhh-fake.hrbackup.tmp'), 'in progress');
  await writeFile(path.join(files, 'keep.tmp'), 'not an excluded atomic path');
  const signal = AbortSignal.timeout(10000), key = randomBytes(32), identity = { ...meta(), component: 'files' };
  const catalog = await inventory(files, signal);
  assert.equal(catalog.fileCount, 2); assert.equal(catalog.excludedTemporary, 1);
  const task = archiveFiles(files, catalog, signal), encrypted = path.join(root, 'files.enc');
  const proof = await encryptFile(task.stream, encrypted, key, identity, 65536, signal); await task.finish();
  await compareTar(encrypted, (file, onChunk) => verifyFile(file, key, { ...proof, ...identity }, 65536, signal, onChunk), files, signal);
  compareInventory(catalog, await inventory(files, signal, false));
  await writeFile(path.join(files, 'keep.tmp'), 'changed');
  await assert.rejects((async () => compareInventory(catalog, await inventory(files, signal, false)))(), /FILES_CHANGED/);
}));
test('file changes and symlinks prevent publishing misleading file coverage', async () => directory(async root => {
  await writeFile(path.join(root, 'existing'), 'before');
  const before = await inventory(root);
  await writeFile(path.join(root, 'existing'), 'after');
  await assert.rejects((async () => compareInventory(before, await inventory(root, undefined, false)))(), /FILES_CHANGED/);
  await symlink('/etc', path.join(root, 'outside'));
  await assert.rejects(inventory(root), /FILE_TYPE_REJECTED/);
}));
test('catalog early exit still authenticates the entire archive; corrupt tails and failed tools are rejected', async () => directory(async root => {
  const bin = path.join(root, 'bin'); await mkdir(bin);
  const tool = path.join(bin, 'pg_restore');
  // The isolated fixture intentionally mounts /tmp noexec. Use installed
  // executables through symlinks rather than weakening that protection.
  await symlink('/bin/true', tool);
  const key = randomBytes(32), identity = meta(), file = path.join(root, 'large.enc');
  const payload = randomBytes(4 * 1024 ** 2), limit = payload.length + 4096;
  const proof = await encryptFile(Readable.from([payload]), file, key, identity, limit);
  let fullyVerified = false;
  const verify = async (filename, onChunk) => {
    const result = await verifyFile(filename, key, { ...proof, ...identity }, limit, undefined, onChunk);
    fullyVerified = result.plaintextBytes === payload.length;
  };
  await verifyDatabaseCatalog(file, verify, { pgBin: bin, pgLib: '' });
  assert.equal(fullyVerified, true);
  const original = await readFile(file), altered = Buffer.from(original); altered[altered.length - 20] ^= 1;
  await writeFile(file, altered); fullyVerified = false;
  await assert.rejects(verifyDatabaseCatalog(file, verify, { pgBin: bin, pgLib: '' }), /AUTHENTICATION_FAILED/);
  assert.equal(fullyVerified, false);
  await writeFile(file, original);
  await rm(tool); await symlink('/bin/false', tool);
  await assert.rejects(verifyDatabaseCatalog(file, verify, { pgBin: bin, pgLib: '' }), /SOURCE_COMMAND_FAILED/);
  key.fill(0);
}));
test('S3 list parser counts all objects and rejects malformed or unsafe XML', () => {
  assert.deepEqual(parseList('<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>a&amp;b</NextContinuationToken><Contents><Size>108</Size></Contents><Contents><Size>42</Size></Contents></ListBucketResult>'), { bytes: 150, count: 2, truncated: true, token: 'a&b' });
  for (const xml of ['<ListBucketResult/>', '<ListBucketResult><IsTruncated>true</IsTruncated></ListBucketResult>',
    '<!DOCTYPE test [<!ENTITY x SYSTEM "file:///etc/passwd">]><ListBucketResult/>',
    '<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Size>-1</Size></Contents></ListBucketResult>']) assert.throws(() => parseList(xml));
});
test('signing includes canonical continuation query and confines every object operation', async () => {
  const signed = sign(credentials, 'GET', null, hash(Buffer.alloc(0)), {}, { 'list-type': '2', 'continuation-token': 'a+b/&=' }, new Date('2026-12-09T20:00:00Z'));
  assert.equal(signed.url.search, '?continuation-token=a%2Bb%2F%26%3D&list-type=2');
  const mock = mockR2(), r2 = createR2(credentials, AbortSignal.timeout(10000), mock.fetchImpl);
  assert.deepEqual(await r2.usage(), { bytes: 108, objects: 1 });
  await assert.rejects(r2.getManifest('another-bucket/manifest.json'), /OPERATION_REJECTED/);
  assert.equal(mock.methods.length, 1);
});
test('bucket and pagination limits stop before file uploads; no automatic retries', async () => {
  const huge = createR2(credentials, undefined, async () => new Response(`<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Size>${LIMITS.bucket}</Size></Contents></ListBucketResult>`));
  await assert.rejects(huge.usage(), /BUCKET_LIMIT_EXCEEDED/);
  let calls = 0;
  const loop = createR2(credentials, undefined, async () => { calls++; return new Response('<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>same</NextContinuationToken></ListBucketResult>'); });
  await assert.rejects(loop.usage(), /R2_LIST_INVALID/); assert.equal(calls, 2);
  const offline = createR2(credentials, undefined, async () => { throw Error('untrusted provider exception'); });
  await assert.rejects(offline.usage(), /R2_NETWORK_FAILED/); assert.equal(offline.requests, 1);
});

test('empty file archives compare after authentication; corrupt and invalid archives leave no plaintext staging',async()=>directory(async root=>{
  const files=path.join(root,'empty-files');await mkdir(files);await mkdir(path.join(files,'.maran-offsite-state'));
  const key=randomBytes(32),identity={...meta(),component:'files'};
  try{
    for(let i=0;i<24;i++){
      const encrypted=path.join(root,'empty-'+i+'.enc'),task=archiveFiles(files,await inventory(files));
      const proof=await encryptFile(task.stream,encrypted,key,identity,1024**2);await task.finish();
      const verify=(f,onChunk)=>verifyFile(f,key,{...identity,...proof},1024**2,undefined,onChunk);
      await compareTar(encrypted,verify,files);
      assert.equal((await readdir(root)).some(name=>name.startsWith('.maran-tar-')),false);
      if(i===0){const bad=await readFile(encrypted);bad[bad.length-1]^=1;await writeFile(encrypted,bad);
        await assert.rejects(compareTar(encrypted,verify,files),/AUTHENTICATION_FAILED/);
        assert.equal((await readdir(root)).some(name=>name.startsWith('.maran-tar-')),false);
      }
    }
    const badArchive=path.join(root,'invalid.enc'),proof=await encryptFile(Readable.from([Buffer.from('invented invalid gzip')]),badArchive,key,identity,1024**2);
    await assert.rejects(compareTar(badArchive,(f,onChunk)=>verifyFile(f,key,{...identity,...proof},1024**2,undefined,onChunk),files),/SOURCE_COMMAND_FAILED/);
    assert.equal((await readdir(root)).some(name=>name.startsWith('.maran-tar-')),false);
  }finally{key.fill(0);}
}));

test('complete PG18 capture, private schemas, files and recovery capsule restore in a socket-only fixture',
  { skip: process.env.MARAN_OFFSITE_SYNTHETIC_FIXTURE !== 'owned-socket-only' }, async () => {
    // The launcher owns this newly initialized directory. No ambient DATABASE_URL
    // is accepted; every DB connection below uses this exact Unix socket.
    const root = process.env.MARAN_OFFSITE_FIXTURE_ROOT;
    assert.equal(/^\/tmp\/maran-offsite-lab-[A-Za-z0-9_-]+$/.test(root || ''), true);
    assert.equal(await readFile(path.join(root, 'classification'), 'utf8'), 'invented-data-only');
    const socket = path.join(root, 'socket'), port = '55489', user = userInfo().username;
    const connection = (database) => `postgresql://${encodeURIComponent(user)}@127.0.0.1/${database}?host=${encodeURIComponent(socket)}&port=${port}`;
    const client = new pg.Client({ host: socket, port: Number(port), user, database: 'offsite_fixture_source' });
    await client.connect();
    try {
      assert.equal((await client.query('SHOW listen_addresses')).rows[0].listen_addresses, '');
      const before = (await client.query('SELECT md5(jsonb_agg(to_jsonb(t) ORDER BY id)::text) AS digest FROM public.reservations t')).rows[0].digest;
      const files = path.join(root, 'files'); await mkdir(files);
      await mkdir(path.join(files, '.rrhh-files')); await mkdir(path.join(files, 'empty'));
      await writeFile(path.join(files, 'rrhh-fixture.hrbackup'), 'Invented historical encrypted HR snapshot');
      await writeFile(path.join(files, '.rrhh-files', 'fixture.hrblob'), 'Invented shared attachment object');
      const tools = { ...TARGET, files, pgBin: process.env.MARAN_OFFSITE_FIXTURE_PG_BIN, pgLib: process.env.MARAN_OFFSITE_FIXTURE_PG_LIB };
      const env = fixtureEnv(); env.DATABASE_URL = connection('offsite_fixture_source');
      const mock = mockR2(); const deps = { tools, fetchImpl: mock.fetchImpl, temporaryRoot: root };
      const readiness = await checkReady(env, deps);
      assert.equal(readiness.ok, true, readiness.error); assert.equal(readiness.automatic, false); assert.equal(mock.objects.size, 0);
      const result = await capture(env, deps);
      assert.equal(result.state, 'stored_verified', result.error); assert.equal(result.componentsVerified, 3);
      assert.equal(result.phase, 'complete');
      assert.equal(result.restorationVerified, false); assert.equal(result.requests, 9);
      assert.equal(mock.methods.includes('DELETE'), false); assert.equal(mock.objects.size, 4);
      assert.equal(JSON.stringify(result).includes('invented-totp-key'), false);
      const key = masterKey(env.MARAN_BACKUP_ENCRYPTION_KEY);
      const manifest = readManifest(mock.objects.get(result.manifestKey), key);
      assert.ok(manifest.components.find(component => component.component === 'database').bytes > 1024 ** 2,
        'Invented database archive must exceed pipe buffering to cover early pg_restore exit');
      assert.equal(manifest.atomicDatabaseAndFiles, false);
      assert.equal(manifest.project, TARGET.project); assert.equal(manifest.restorationVerified, false);
      const recovered = {};
      for (const component of manifest.components) {
        const local = path.join(root, component.component + '.enc');
        await writeFile(local, mock.objects.get(component.objectKey), { mode: 0o600 });
        const chunks = [];
        // Accumulate only this small invented fixture. Do not execute or extract
        // any plaintext until the AEAD authentication and digest both pass.
        await verifyFile(local, key, { ...component, run: manifest.run, keyVersion: manifest.keyVersion }, LIMITS.total, undefined,
          chunk => chunks.push(Buffer.from(chunk)));
        recovered[component.component] = Buffer.concat(chunks);
      }
      const capsule = JSON.parse(recovered.recovery);
      assert.equal(capsule.keys.HR_BACKUP_KEY === env.HR_BACKUP_KEY, true);
      assert.equal(capsule.keys.TOTP_ENCRYPTION_KEY === env.TOTP_ENCRYPTION_KEY, true);
      assert.equal(capsule.keys.CHANNEX_CREDENTIALS_ENCRYPTION_KEY === env.CHANNEX_CREDENTIALS_ENCRYPTION_KEY, true);
      assert.equal(capsule.keys.ONLINE_PAYMENTS_ENCRYPTION_KEY === env.ONLINE_PAYMENTS_ENCRYPTION_KEY, true);
      assert.equal(capsule.keys.GOOGLE_BUSINESS_ENCRYPTION_KEY === env.GOOGLE_BUSINESS_ENCRYPTION_KEY, true);
      assert.equal(capsule.tables.some(t => t.schema === 'hr_private'), true);
      assert.equal(capsule.tables.some(t => t.schema === 'payment_funding'), true);
      const dump = path.join(root, 'authenticated-fixture.dump'); await writeFile(dump, recovered.database, { mode: 0o600 });
      const restore = command(path.join(tools.pgBin, 'pg_restore'),
        ['--exit-on-error', '--no-owner', '--no-acl', '--dbname=offsite_fixture_restore', dump], AbortSignal.timeout(20000),
        { PGHOST: socket, PGPORT: port, PGUSER: user, LD_LIBRARY_PATH: tools.pgLib, PGPASSFILE: '/dev/null', PGSERVICEFILE: '/dev/null' });
      restore.child.stdin.end(); restore.stream.resume(); await restore.finish();
      const restored = new pg.Client({ host: socket, port: Number(port), user, database: 'offsite_fixture_restore' });
      await restored.connect();
      try {
        for (const table of capsule.tables) {
          const quote = value => '"' + value.replaceAll('"', '""') + '"';
          const count = (await restored.query(`SELECT count(*)::text AS count FROM ${quote(table.schema)}.${quote(table.name)}`)).rows[0].count;
          assert.equal(count === table.rows, true);
        }
        const after = (await restored.query('SELECT md5(jsonb_agg(to_jsonb(t) ORDER BY id)::text) AS digest FROM public.reservations t')).rows[0].digest;
        assert.equal(after, before);
        assert.equal((await restored.query("SELECT encode(contents,'hex') AS bytes FROM hr_private.documents WHERE id=1")).rows[0].bytes, '00ff1020');
        assert.equal((await restored.query("INSERT INTO public.hotels(label) VALUES ('invented after restore') RETURNING id")).rows[0].id, '3');
        await assert.rejects(restored.query('INSERT INTO payment_funding.entries(reservation_id,amount) VALUES (9999,1)'), error => error.code === '23503');
      } finally { await restored.end(); }
      const recoveredFiles = path.join(root, 'files-restored'); await mkdir(recoveredFiles);
      const tar = path.join(root, 'authenticated-files.tar.gz'); await writeFile(tar, recovered.files, { mode: 0o600 });
      const extract = command('/bin/tar', ['--extract', '--gzip', '--no-same-owner', '--file', tar, '--directory', recoveredFiles], AbortSignal.timeout(10000));
      extract.child.stdin.end(); extract.stream.resume(); await extract.finish();
      const fileCatalog = await inventory(recoveredFiles);
      for (const original of capsule.catalog.entries.filter(e => e.kind === 'file')) {
        assert.equal(fileCatalog.entries.find(e => e.name === original.name)?.sha256 === original.sha256, true);
      }
      assert.equal((await readState(files)).at(-1).state, 'stored_verified');
      key.fill(0);
      // A corrupted download must leave no completion marker, even after a PUT.
      const corrupted = mockR2({ corruptComponent: 'database.dump.enc' });
      const failed = await capture(env, { ...deps, fetchImpl: corrupted.fetchImpl });
      assert.equal(failed.state, 'failed'); assert.equal(failed.componentsVerified, 0);
      assert.equal(failed.phase, 'upload_components');
      assert.equal([...corrupted.objects.keys()].some(k => k.endsWith('manifest.json')), false);
      assert.equal(corrupted.methods.includes('DELETE'), false);
      const full = mockR2({ initialBytes: LIMITS.bucket });
      const fullResult = await capture(env, { ...deps, fetchImpl: full.fetchImpl });
      assert.equal(fullResult.error, 'BUCKET_LIMIT_EXCEEDED'); assert.equal(full.objects.size, 0);
      const fourth = await capture(env, deps);
      assert.equal(fourth.error, 'DAILY_ATTEMPT_LIMIT');
      // The unattended path uses the same PG18 capture/verifier, but tags the
      // authenticated manifest and shares the normal daily counter.
      const autoFiles=path.join(root,'automatic-files');await mkdir(autoFiles);
      const autoEnv={...env,MARAN_OFFSITE_AUTOMATIC_ENABLED:'true',MARAN_BACKUP_ALERT_ENABLED:'true',
        MARAN_BACKUP_ALERT_TO:'owner@example.invalid',MARAN_BACKUP_ALERT_FROM:'backups@example.invalid',
        MARAN_BACKUP_ALERT_RESEND_API_KEY:'re_'+'invented'.repeat(5)};
      const autoMock=mockR2(),autoDeps={...deps,tools:{...tools,files:autoFiles},fetchImpl:autoMock.fetchImpl,
        now:()=>new Date('2026-12-10T06:00:00Z')};
      const auto=await capture(autoEnv,autoDeps,'2026-12-10@03');assert.equal(auto.state,'stored_verified',JSON.stringify({error:auto.error,phase:auto.phase,requests:auto.requests}));
      const autoKey=masterKey(autoEnv.MARAN_BACKUP_ENCRYPTION_KEY);
      const autoManifest=readManifest(autoMock.objects.get(auto.manifestKey),autoKey);autoKey.fill(0);
      assert.equal(autoManifest.automatic,true);assert.equal(autoManifest.scheduledSlot,'2026-12-10@03');
      const beforeDuplicate=autoMock.methods.length;
      assert.equal((await capture(autoEnv,autoDeps,'2026-12-10@03')).error,'SCHEDULE_SLOT_ALREADY_STARTED');
      assert.equal(autoMock.methods.length,beforeDuplicate);
      assert.equal((await readState(autoFiles)).length,1);
      assert.equal((await client.query('SELECT md5(jsonb_agg(to_jsonb(t) ORDER BY id)::text) AS digest FROM public.reservations t')).rows[0].digest, before);
    } finally { await client.end(); }
  });
