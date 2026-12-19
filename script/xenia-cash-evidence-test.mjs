import {spawnSync} from 'node:child_process';
import {createDisposableXeniaPostgres} from './xenia-control-postgres.mjs';

// Run the shared regression on a cluster owned by this process. No supplied
// operational DATABASE_URL or provider credential is forwarded to the test.
const fixture=createDisposableXeniaPostgres();
try{
 const result=spawnSync(process.execPath,['node_modules/vitest/vitest.mjs','run','--config','vitest.server.pg.config.ts','server/tests/cash-document-evidence.pg.test.ts'],{
  env:{PATH:process.env.PATH,LANG:'C.UTF-8',NODE_ENV:'test',LD_LIBRARY_PATH:process.env.LD_LIBRARY_PATH,
   CASH_DOCUMENT_TEST_DATABASE_URL:fixture.env.XENIA_CONTROL_DATABASE_URL},
  stdio:'inherit',timeout:60000,
 });
 if(result.error)throw result.error;
 process.exitCode=result.status??1;
}finally{fixture.close();}
