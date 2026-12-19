// Reviewed wrapper for the existing immutable assistant backup image.
// Railway's start command uses these exact bytes; it does not download code at runtime.
function runScheduled(env, now, runChild) {
  if (env.XENIA_ASSISTANT_AUTOMATIC_ENABLED !== "true")
    return { exitCode: 0, report: { status: "automatic_backup_disabled" } };
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()))
    return { exitCode: 1, report: { status: "scheduled_clock_invalid" } };
  if (![6,18].includes(now.getUTCHours()) || now.getUTCMinutes() >= 10)
    return { exitCode: 0, report: { status: "outside_backup_window" } };
  const slot = now.toISOString().slice(0,13);
  if (env.RAILWAY_PROJECT_ID !== "04d6392e-514a-4a35-963e-1322c0671eb7" ||
      env.RAILWAY_ENVIRONMENT_ID !== "4d702160-f43b-4fb4-b47d-d5531cfae523" ||
      env.RAILWAY_SERVICE_ID !== "5b78210b-f29b-42bd-8b8f-f6318eeeec1a" ||
      env.XENIA_ASSISTANT_BACKUP_ENABLED !== "false" || env.NODE_ENV !== "production" ||
      env.SUPPORT_APP_VERSION !== "cbacfc175c7a751edf4a63a4a3201909ca32f887" ||
      env.XENIA_ASSISTANT_BACKUP_IDENTITY_MODE !== "live" ||
      env.XENIA_ASSISTANT_BACKUP_FILES_MODE !== "database-only-v1" ||
      env.SUPPORT_INSTALLATION_ID !== "xenia-demo" ||
      env.XENIA_ASSISTANT_BACKUP_BUCKET !== "xenia-assistant-demo-backups")
    return { exitCode: 1, report: { status: "scheduled_configuration_needs_attention" } };
  let result;
  try { result = runChild({ ...env, XENIA_ASSISTANT_BACKUP_ENABLED: "true" }); }
  catch { return { exitCode: 1, report: { status: "scheduled_execution_failed" } }; }
  if (result.error || result.signal || result.status !== 0) {
    let code = "UNCLASSIFIED_FAILURE";
    try {
      const failure = JSON.parse(Buffer.from(result.stderr || "").toString("utf8"));
      if (typeof failure.code === "string" && /^(BACKUP|ASSISTANT|ARCHIVE|REMOTE|POSTGRES|RESTORE|RECOVERY|ISOLATED)_[A-Z0-9_]{1,55}$/.test(failure.code)) code=failure.code;
    } catch {}
    return {exitCode:1,report:{status:"scheduled_execution_failed",code}};
  }
  let report;
  try {
    const raw=Buffer.from(result.stdout || "");
    if(!raw.length || raw.length>8192)throw Error();
    report=JSON.parse(raw.toString("utf8"));
  } catch {return {exitCode:1,report:{status:"scheduled_result_invalid"}};}
  if (["already_attempted","busy"].includes(report.status))
    return {exitCode:0,report:{status:report.status,slot}};
  if (report.status !== "stored_verified") return {exitCode:1,report:{status:"scheduled_not_stored"}};
  const prefix="assistant/xenia-demo/archives/"+slot+"-";
  const validKey=typeof report.objectKey==="string" && report.objectKey.startsWith(prefix) &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.xab$/.test(report.objectKey.slice(prefix.length));
  if(!validKey || !Number.isSafeInteger(report.dumpBytes) || report.dumpBytes<=0 || report.dumpBytes>16777216 ||
    !Number.isSafeInteger(report.encryptedBytes) || report.encryptedBytes<=0 || report.encryptedBytes>16842880 ||
    !Number.isSafeInteger(report.remoteBytes) || report.remoteBytes<report.encryptedBytes || report.remoteBytes>1073741824)
    return {exitCode:1,report:{status:"scheduled_result_invalid"}};
  return {exitCode:0,report:{status:"stored_verified",objectKey:report.objectKey,dumpBytes:report.dumpBytes,
    encryptedBytes:report.encryptedBytes,remoteBytes:report.remoteBytes,scheduled:true,slot}};
}
if (require.main === module || !require.main) {
  const {spawnSync}=require("node:child_process");
  const result=runScheduled(process.env,new Date(),childEnv=>spawnSync(process.execPath,["backup.mjs","once"],{
    env:childEnv,stdio:["ignore","pipe","pipe"],timeout:120000,killSignal:"SIGTERM",maxBuffer:8192}));
  console.log(JSON.stringify(result.report));process.exitCode=result.exitCode;
}
module.exports={runScheduled};
