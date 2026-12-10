import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile, readFile, cp } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import { TARGET, hash } from '../server/maran-offsite/policy.mjs';
import { readManifest } from '../server/maran-offsite/crypto.mjs';
import { capture } from '../server/maran-offsite/runner.mjs';
import { prepareCopy } from './maran-restore-prepare.mjs';

test('owned PG18 capture is authenticated, restored elsewhere and checked without provider secrets or source writes',
  {skip:process.env.MARAN_RESTORE_FIXTURE!=='owned-socket-only'},async()=>{
    const root=process.env.MARAN_RESTORE_FIXTURE_ROOT;
    assert.ok(root?.startsWith('/tmp/maran-restore-lab-'));
    assert.equal(await readFile(path.join(root,'classification'),'utf8'),'invented-data-only');
    const client=new pg.Client({host:process.env.PGHOST,port:Number(process.env.PGPORT),user:'postgres',database:'offsite_fixture_source'});
    await client.connect();
    try{
      const before=(await client.query('SELECT md5(jsonb_agg(to_jsonb(t) ORDER BY id)::text) AS digest FROM public.reservations t')).rows[0].digest;
      const files=path.join(root,'source-files');await mkdir(files);await mkdir(path.join(files,'empty'));await mkdir(path.join(files,'private'));
      await writeFile(path.join(files,'historical.hrbackup'),'Invented encrypted historical snapshot',{mode:0o600});
      await writeFile(path.join(files,'private','fixture.hrblob'),Buffer.from([0,255,17,99]),{mode:0o600});
      const key=randomBytes(32),objects=new Map(),methods=[];
      const fake=async(url,options)=>{
        assert.equal(url.origin,TARGET.endpoint);assert.equal(options.redirect,'error');methods.push(options.method);
        if(url.searchParams.get('list-type')==='2')return new Response(`<ListBucketResult><IsTruncated>false</IsTruncated>${[108,...[...objects.values()].map(b=>b.length)].map(n=>`<Contents><Size>${n}</Size></Contents>`).join('')}</ListBucketResult>`);
        const name=url.pathname.slice(('/'+TARGET.bucket+'/').length);
        if(options.method==='PUT'){
          const parts=[];if(Buffer.isBuffer(options.body))parts.push(options.body);else for await(const part of options.body)parts.push(part);
          const body=Buffer.concat(parts);assert.equal(body.length,Number(options.headers['content-length']));assert.equal(hash(body),options.headers['x-amz-content-sha256']);objects.set(name,body);return new Response('');
        }
        assert.equal(options.method,'GET');const body=objects.get(name);assert.ok(body);return new Response(body,{headers:{'content-length':String(body.length)}});
      };
      const sourceUrl=`postgresql://postgres@127.0.0.1/offsite_fixture_source?host=${encodeURIComponent(process.env.PGHOST)}&port=${process.env.PGPORT}`;
      const env={MARAN_OFFSITE_BACKUP_ENABLED:'true',RAILWAY_PROJECT_ID:TARGET.project,RAILWAY_ENVIRONMENT_ID:TARGET.environment,RAILWAY_SERVICE_ID:TARGET.service,
        HR_BACKUP_DIRECTORY:TARGET.files,HR_BACKUP_STORAGE_DURABLE:'true',DATABASE_URL:sourceUrl,RAILWAY_GIT_COMMIT_SHA:'1'.repeat(40),
        MARAN_R2_ACCESS_KEY_ID:'a'.repeat(32),MARAN_R2_SECRET_ACCESS_KEY:'b'.repeat(64),MARAN_BACKUP_ENCRYPTION_KEY:key.toString('base64'),
        HR_BACKUP_KEY:randomBytes(32).toString('base64'),TOTP_ENCRYPTION_KEY:'invented-totp-key-'.repeat(3),CHANNEX_CREDENTIALS_ENCRYPTION_KEY:'invented-channex-key-'.repeat(3)};
      const produced=await capture(env,{tools:{...TARGET,files,pgBin:'/usr/lib/postgresql/18/bin',pgLib:''},fetchImpl:fake,temporaryRoot:root});
      assert.equal(produced.state,'stored_verified',produced.error);
      const manifest=readManifest(objects.get(produced.manifestKey),key),prefix=produced.manifestKey.slice(0,-'manifest.json'.length);
      assert.ok(manifest.encryptedBytes>1024**2);
      const job=path.join(root,'job');await mkdir(job);const workdir=path.join(job,'maran-restore-check-20261210');
      const download=await prepareCopy({MARAN_RESTORE_SYNTHETIC:'invented-data-only',MARAN_BACKUP_ENCRYPTION_KEY:env.MARAN_BACKUP_ENCRYPTION_KEY,
        MARAN_R2_ACCESS_KEY_ID:env.MARAN_R2_ACCESS_KEY_ID,MARAN_R2_SECRET_ACCESS_KEY:env.MARAN_R2_SECRET_ACCESS_KEY},
        {workdir,fetchImpl:fake,spec:{...manifest,prefix},synthetic:true});
      assert.equal(download.success,true,download.error);assert.equal(download.requests,4);
      const validated=path.join(workdir,'validated');
      const childEnv={PATH:'/usr/local/bin:/usr/bin:/bin',LANG:'C.UTF-8',MARAN_RESTORE_MODE:'synthetic',MARAN_RESTORE_INPUT:validated,
        MARAN_RESTORE_FIXTURE:'owned-socket-only',MARAN_RESTORE_FIXTURE_ROOT:root};
      const run=(extra={})=>{
        const child=spawnSync('python3',['/restore/maran-restore-check.py'],{env:{...childEnv,...extra},encoding:'utf8',timeout:120000});
        const report=JSON.parse(child.stdout);return {status:child.status,report};
      };
      const good=run();assert.equal(good.status,0,JSON.stringify(good.report));assert.equal(good.report.success,true);
      assert.equal(good.report.tablesChecked,manifest.tableCount);assert.equal(good.report.filesChecked,2);
      assert.equal(good.report.postgresTcpDisabled,true);assert.equal(good.report.providerKeysProvidedToSql,false);
      assert.equal(good.report.applicationVerified,false);assert.equal(good.report.originalOwnershipAclsRestored,false);
      const encoded=JSON.stringify(good.report);assert.equal(encoded.includes('invented-totp-key'),false);assert.equal(encoded.includes(env.MARAN_BACKUP_ENCRYPTION_KEY),false);
      const guarded=run({DATABASE_URL:'postgresql://invented.invalid/never'});assert.equal(guarded.status,1);assert.equal(guarded.report.error,'PRODUCTION_ENVIRONMENT_REJECTED');
      const controls=JSON.parse(await readFile(path.join(validated,'controls.json'),'utf8'));controls.tables[0].rows='999999';
      await writeFile(path.join(validated,'controls.json'),JSON.stringify(controls));
      const mismatch=run();assert.equal(mismatch.status,1);assert.equal(mismatch.report.error,'ROW_COUNT_MISMATCH');
      const after=(await client.query('SELECT md5(jsonb_agg(to_jsonb(t) ORDER BY id)::text) AS digest FROM public.reservations t')).rows[0].digest;
      assert.equal(after,before);assert.equal(methods.includes('DELETE'),false);key.fill(0);
    }finally{await client.end();}
});
