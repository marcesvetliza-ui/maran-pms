const {test}=require("node:test"),assert=require("node:assert/strict");
const {runScheduled}=require("./assistant-schedule.cjs");
const env={XENIA_ASSISTANT_AUTOMATIC_ENABLED:"true",RAILWAY_PROJECT_ID:"04d6392e-514a-4a35-963e-1322c0671eb7",
  RAILWAY_ENVIRONMENT_ID:"4d702160-f43b-4fb4-b47d-d5531cfae523",RAILWAY_SERVICE_ID:"5b78210b-f29b-42bd-8b8f-f6318eeeec1a",
  XENIA_ASSISTANT_BACKUP_ENABLED:"false",NODE_ENV:"production",SUPPORT_APP_VERSION:"cbacfc175c7a751edf4a63a4a3201909ca32f887",
  XENIA_ASSISTANT_BACKUP_IDENTITY_MODE:"live",XENIA_ASSISTANT_BACKUP_FILES_MODE:"database-only-v1",SUPPORT_INSTALLATION_ID:"xenia-demo",
  XENIA_ASSISTANT_BACKUP_BUCKET:"xenia-assistant-demo-backups"};
const report={status:"stored_verified",objectKey:"assistant/xenia-demo/archives/2026-12-16T06-00000000-0000-4000-8000-000000000000.xab",dumpBytes:100,encryptedBytes:300,remoteBytes:1000};
function run(at,changes={},child={status:0,stdout:JSON.stringify(report)}){
  let calls=0;
  const result=runScheduled({...env,...changes},new Date(at),actual=>{calls++;assert.equal(actual.XENIA_ASSISTANT_BACKUP_ENABLED,"true");assert.equal(env.XENIA_ASSISTANT_BACKUP_ENABLED,"false");return child;});
  return {result,calls};
}
test("disabled, invalid clocks and out-of-window schedules never start a child",()=>{
  assert.equal(run("2026-12-16T06:00:00Z",{XENIA_ASSISTANT_AUTOMATIC_ENABLED:"false"}).calls,0);
  assert.equal(run("invalid").calls,0);
  for(const at of ["2026-12-16T05:59:59Z","2026-12-16T06:10:00Z","2026-12-16T12:00:00Z","2026-12-16T18:10:00Z"])
    assert.equal(run(at).calls,0);
});
test("wrong environment, source, mode, bucket, revision and enabled flag are blocked",()=>{
  for(const changes of [{RAILWAY_PROJECT_ID:"wrong"},{RAILWAY_ENVIRONMENT_ID:"wrong"},{RAILWAY_SERVICE_ID:"wrong"},
    {SUPPORT_INSTALLATION_ID:"other"},{SUPPORT_APP_VERSION:"a".repeat(40)},{NODE_ENV:"test"},
    {XENIA_ASSISTANT_BACKUP_IDENTITY_MODE:"fixture"},{XENIA_ASSISTANT_BACKUP_FILES_MODE:"other"},
    {XENIA_ASSISTANT_BACKUP_BUCKET:"other"},{XENIA_ASSISTANT_BACKUP_ENABLED:"true"}]){
    const {result,calls}=run("2026-12-16T06:00:00Z",changes);assert.equal(calls,0);assert.equal(result.exitCode,1);
  }
});
test("both daily windows and later calendar days are supported without spoofing the job clock",()=>{
  for(const at of ["2026-12-16T06:00:00Z","2026-12-16T06:09:59Z","2026-12-17T18:00:00Z","2027-01-01T18:09:59Z"]){
    const slot=at.slice(0,13),body={...report,objectKey:report.objectKey.replace("2026-12-16T06",slot)};
    const {result,calls}=run(at,{}, {status:0,stdout:JSON.stringify(body)});
    assert.equal(calls,1);assert.equal(result.exitCode,0);assert.equal(result.report.status,"stored_verified");assert.equal(result.report.slot,slot);
  }
});
test("duplicate attempts and an occupied lock are explicit skips and never claim verification",()=>{
  for(const status of ["already_attempted","busy"]){const {result,calls}=run("2026-12-16T06:00:00Z",{},{status:0,stdout:JSON.stringify({status})});
    assert.equal(calls,1);assert.equal(result.exitCode,0);assert.equal(result.report.status,status);}
});
test("a failed child, malformed output or another slot cannot expose secrets or become verified",()=>{
  for(const child of [{status:1,stderr:JSON.stringify({code:"ASSISTANT_HEALTH_MISMATCH",message:"private-data"})},
    {status:null,signal:"SIGTERM",stderr:"private-data"},{status:0,stdout:"private-data"},
    {status:0,stdout:JSON.stringify({...report,objectKey:report.objectKey.replace("T06","T18")})},
    {status:0,stdout:JSON.stringify({...report,encryptedBytes:999999999})}]){
    const {result,calls}=run("2026-12-16T06:00:00Z",{},child);assert.equal(calls,1);assert.equal(result.exitCode,1);assert.equal(JSON.stringify(result).includes("private-data"),false);
  }
});
