const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const path=require('node:path');
const helper=require('./xenia-primary-demo.cjs');

test('diagnostics discard request headers and URL query values',()=>{
 assert.equal(helper.safeError(new Error('Request context disposed.\nCookie: fixture-value\nAuthorization: fixture-value')),'Request context disposed.');
 assert.equal(helper.safeError(new Error('Cookie: fixture-value')),'[detalle omitido]');
 assert.equal(helper.safeError(new Error('Failed https://ensayo.qa.xeniapms.com/planning?value=fixture-value')),'Failed https://ensayo.qa.xeniapms.com/planning');
});

test('browser allowlist refuses external origins, operational and assistant writes',()=>{
 assert.equal(helper.permitted('GET','https://ensayo.qa.xeniapms.com/planning'),true);
 for(const url of ['https://example.org/','https://ensayo.qa.xeniapms.com.example.org/','http://ensayo.qa.xeniapms.com/'])assert.equal(helper.permitted('GET',url),false);
 for(const route of ['/api/payments','/api/xenia/assistant/chat','/api/charges'])assert.equal(helper.permitted('POST','https://ensayo.qa.xeniapms.com'+route),false);
 assert.equal(helper.permitted('POST','https://app.xeniapms.com/api/logout'),true);
});

test('authorization expires within one hour and refuses inherited database targets',()=>{
 const now=Date.parse('2026-12-21T01:00:00Z');
 const env={RAILWAY_PROJECT_ID:'04d6392e-514a-4a35-963e-1322c0671eb7',RAILWAY_ENVIRONMENT_ID:'4d702160-f43b-4fb4-b47d-d5531cfae523',RAILWAY_SERVICE_ID:'4b8d9bf7-b1f3-42e6-87ab-ed53d1fd6c62',ENSAYO_AUTHORIZATION:'ACCEPT_XENIA_SHARED_CORE_FIX_20261221',ENSAYO_EXPECTED_PMS_REVISION:'cf9c31a23d9fc15b8f882cb576470965fcabbe04',ENSAYO_ACCESS_VALID_UNTIL:'2026-12-21T01:30:00Z'};
 assert.doesNotThrow(()=>helper.scope(env,now));
 assert.throws(()=>helper.scope({...env,ENSAYO_ACCESS_VALID_UNTIL:'2026-12-21T00:59:00Z'},now));
 assert.throws(()=>helper.scope({...env,ENSAYO_ACCESS_VALID_UNTIL:'2026-12-21T02:01:00Z'},now));
 assert.throws(()=>helper.scope({...env,DATABASE_URL:'fixture-only'},now));
});

function invoke(enabled){
 const result=spawnSync(process.execPath,[path.join(__dirname,'xenia-primary-demo.cjs')],{env:{NODE_PATH:process.env.NODE_PATH||'',DEMO_PROFILE_ACCEPTANCE_ENABLED:enabled},encoding:'utf8',timeout:10000});
 assert.equal(result.status,0);assert.equal(result.stderr,'');
 return result.stdout.trim().split('\n').filter(Boolean).map(line=>JSON.parse(line));
}

test('completed failed checks never emit positive acceptance proof',()=>{
 const events=invoke('true');
 assert.ok(events.some(event=>event.status==='xenia_shared_core_ui_failed'));
 assert.ok(!events.some(event=>event.status==='xenia_shared_core_ui_verified'));
 assert.deepEqual(events.at(-1),{status:'xenia_demo_execution_completed',outcome:'failed',validationPassed:false,modelCalls:0});
});

test('disabled checks finish with no credentials or positive proof',()=>{
 const events=invoke('false');
 assert.deepEqual(events[0],{status:'xenia_demo_profile_acceptance_disabled',modelCalls:0,credentialsReady:false});
 assert.deepEqual(events.at(-1),{status:'xenia_demo_execution_completed',outcome:'disabled',validationPassed:false,modelCalls:0});
});
