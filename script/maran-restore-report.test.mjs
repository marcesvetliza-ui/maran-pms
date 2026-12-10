import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publicReport } from './maran-restore-report.mjs';
const run = '05b557d2-ec40-4c8a-a689-2ab656cec8c3';
const download = { kind:'maran-restore-preparation',run,success:true,phase:'complete',requests:4,writesToR2:0,
  masterKeyMatchesManifest:true,allComponentsAuthenticated:true,recoveryKeysValidated:true,tableCount:281,fileCount:52,encryptedBytes:14721036 };
const restore = { kind:'maran-isolated-restore',mode:'real',run,phase:'complete',success:true,technicalRestoreVerified:true,
  productionModified:false,applicationVerified:false,providerKeysProvidedToSql:false,originalOwnershipAclsRestored:false,
  localDatabaseOwnerUsed:true,ownedClusterVerified:true,postgresTcpDisabled:true,tableCountsMatched:true,fileHashesMatched:true,
  tablesChecked:281,filesChecked:52,constraintsLoaded:300,unvalidatedConstraints:1,elapsedMs:2500 };
const inputs = (r = restore, d = download) => ({ downloadText:JSON.stringify(d),stdout:JSON.stringify(r),exitText:'0\n',cleanupText:'complete\n' });
test('public evidence requires all restore checks, exact copy and confirmed cleanup',() => {
  const result = publicReport(inputs());assert.equal(result.success,true);assert.equal(result.tablesChecked,281);
  assert.equal(result.applicationVerified,false);assert.equal(result.originalOwnershipAclsRestored,false);
  for (const change of [{fileHashesMatched:false},{tablesChecked:280},{providerKeysProvidedToSql:true},{run:'other'},{cleanupError:'LOCAL_POSTGRES_STOP_UNCONFIRMED'}]) {
    assert.equal(publicReport(inputs({...restore,...change})).success,false);
  }
  assert.equal(publicReport({...inputs(),cleanupText:'failed'}).success,false);
  assert.equal(publicReport({...inputs(),exitText:'1'}).success,false);
});
test('untrusted result fields and raw logs cannot enter a public report',() => {
  const marker='PRIVATE-INVENTED-KEY-AND-GUEST-DATA';
  const result=publicReport(inputs({...restore,sql:marker,keys:marker,files:[marker]}));
  assert.equal(JSON.stringify(result).includes(marker),false);
  for (const stdout of [marker,JSON.stringify({...restore,success:false,error:marker}),JSON.stringify({...restore,success:false,error:'UNKNOWN_PRIVATE_VALUE'}),'x'.repeat(8193)]) {
    const bad=publicReport({...inputs(),stdout});assert.equal(bad.success,false);
    assert.equal(JSON.stringify(bad).includes(marker),false);assert.equal(JSON.stringify(bad).includes('UNKNOWN_PRIVATE_VALUE'),false);
  }
});
test('failed or absent downloads, foreign/synthetic copy and altered row counts never report success',() => {
  assert.equal(publicReport(inputs({...restore,mode:'synthetic'})).success,false);
  assert.equal(publicReport(inputs(restore,{...download,masterKeyMatchesManifest:false})).success,false);
  const mismatch=publicReport(inputs({...restore,success:false,error:'ROW_COUNT_MISMATCH'}));
  assert.equal(mismatch.success,false);assert.equal(mismatch.error,'ROW_COUNT_MISMATCH');
  assert.equal(publicReport().success,false);assert.equal(publicReport().restoreAttempted,false);
});
