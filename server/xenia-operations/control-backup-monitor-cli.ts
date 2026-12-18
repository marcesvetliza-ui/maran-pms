import { checkCentralBackup, centralNoticePreview, monitorConfig, MonitorConfigurationError } from "./control-backup-monitor";

async function main() {
  const command = process.argv[2];
  if (!["check-once", "notice-preview"].includes(command)) throw Error();
  const config = monitorConfig(process.env);
  if (!config) { console.log(JSON.stringify({ status: "central_backup_monitor_disabled" })); return; }
  if (process.env.RAILWAY_SERVICE_NAME !== "xenia-control-backup-supervision") throw Error();
  const result = command === "notice-preview" ? centralNoticePreview(config) : await checkCentralBackup(config);
  console.log(JSON.stringify(result));
  if ("needsNotice" in result && result.needsNotice) process.exitCode = 1;
}
main().catch(error => {
  console.log(JSON.stringify({ status: "central_backup_monitor_needs_attention", code: "configuration_or_execution",
    ...(error instanceof MonitorConfigurationError ? { check: error.check,
      ...(error.recipientHash ? { recipientHash: error.recipientHash } : {}) } : {}) }));
  process.exitCode = 1;
});
