/** Full synthetic schema and application only. Never reads ambient database or provider variables. */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { openLab, cleanEnv, command, hash, check } from './lab';
import { runRestored, PRODUCT_REVISION } from './runner';

const lab=await openLab(process.env.RECOVERY_LAB_PG_BIN || '/usr/lib/postgresql/18/bin');
let pool:pg.Pool|undefined;
try{
  const url=await lab.database('fixture_source');
  await command(process.execPath,[fileURLToPath(new URL('./prepare-fixture.mjs',import.meta.url))],{...cleanEnv(),NODE_ENV:'test',DATABASE_URL:url} as any,120000);
  pool=new pg.Pool({connectionString:url,max:2});
  await pool.query("INSERT INTO room_types(id,code,name) VALUES('recovery_type','REC','Tipo ficticio') ON CONFLICT DO NOTHING");
  await pool.query("INSERT INTO rooms(id,room_number,room_type_id,floor,status) VALUES('recovery_room','9999','recovery_type',1,'available') ON CONFLICT DO NOTHING");
  await pool.query("INSERT INTO guests(id,first_name,last_name) VALUES('recovery_guest','Ficticio','Histórico de laboratorio')");
  const tables=(await pool.query("SELECT n.nspname AS schema,c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p','m') AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_%' ORDER BY n.nspname,c.relname")).rows;
  for(const t of tables){check(/^[a-z_][a-z0-9_]*$/.test(t.schema+t.name),'unsafe_fixture_identifier');t.rows=(await pool.query(`SELECT count(*)::text AS n FROM "${t.schema}"."${t.name}"`)).rows[0].n;}
  const files=join(lab.root,'fixture_files');await mkdir(files,{mode:0o700});const data=Buffer.from('Archivo ficticio de recuperación.');await writeFile(join(files,'fixture.txt'),data,{mode:0o600});
  const paths={database:join(lab.root,'fixture.dump'),files:join(lab.root,'fixture.tar.gz'),recovery:join(lab.root,'fixture.json')};
  const env={...cleanEnv(),PGHOST:lab.socket,PGPORT:'56499',PGUSER:'recovery_lab',PGDATABASE:'fixture_source',PGPASSFILE:'/dev/null',PGSERVICEFILE:'/dev/null'};
  await command(join(lab.bin,'pg_dump'),['--format=custom','--no-owner','--no-privileges','--no-subscriptions','--file='+paths.database],env);
  await command('/bin/tar',['--create','--gzip','--file='+paths.files,'--directory='+files,'--','fixture.txt']);
  const capsule={tables,keys:{HR_BACKUP_KEY:randomBytes(32).toString('base64'),TOTP_ENCRYPTION_KEY:randomBytes(32).toString('hex'),CHANNEX_CREDENTIALS_ENCRYPTION_KEY:randomBytes(32).toString('hex'),ONLINE_PAYMENTS_ENCRYPTION_KEY:randomBytes(32).toString('hex'),GOOGLE_BUSINESS_ENCRYPTION_KEY:randomBytes(32).toString('hex')},catalog:{fileCount:1,entries:[{name:'fixture.txt',kind:'file',bytes:data.length,sha256:hash(data)}]}};
  await writeFile(paths.recovery,JSON.stringify(capsule),{mode:0o600});
  const result=await runRestored({paths,capsule,manifest:{run:randomUUID(),revision:PRODUCT_REVISION,consistentAt:new Date().toISOString()},bin:lab.bin,
    progress:stage=>console.log(JSON.stringify({status:'maran_synthetic_recovery_progress',stage}))});
  check(result.applicationVerified===true&&result.browserVerified===true&&result.retainedBusinessRowsMatch===true&&result.retainedFilesMatch===true,'fixture_incomplete');
  check((await pool.query("SELECT first_name FROM guests WHERE id='recovery_guest'")).rows[0].first_name==='Ficticio','fixture_source_changed');
  console.log(JSON.stringify({...result,status:'maran_synthetic_functional_recovery_verified',applicationVerified:true,browserVerified:true,sourceUnchanged:true,realDataUsed:false}));
}finally{await pool?.end();await lab.close();}
