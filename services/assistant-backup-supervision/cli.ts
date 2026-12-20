import { check, completionExitCode, ConfigurationError, readConfig, sendNotice, testId } from "./monitor";

async function run() {
  const config = readConfig(process.env);
  if (!config) return { status: "ensayo_assistant_backup_monitor_disabled", networkRequests: 0 };
  try {
    if (process.argv[2] === "check-once") {
      const result = await check(config); process.exitCode = completionExitCode(result); return result;
    }
    if (process.argv[2] === "notice-test") {
      const now = new Date(), id = testId(process.env, now);
      const current = await check(config, { now, notify: false });
      if (current.state !== "current" || !config.notice) throw Error("test_requires_healthy_monitor");
      const notice = await sendNotice(config, current.slot, fetch, id);
      process.exitCode = notice === "accepted" ? 0 : 1;
      return { status: "ensayo_assistant_backup_notice_test", testId: id, notice,
        realIncident: false, backupsChanged: false, sourceDatabaseConnected: false, modelCalls: 0 };
    }
    throw Error("explicit_command_required");
  } finally { config.key.fill(0); }
}
run().then(result => console.log(JSON.stringify(result))).catch(error => {
  console.log(JSON.stringify({ status: "ensayo_assistant_backup_monitor_failed", check: error instanceof ConfigurationError ? error.check : "execution" }));
  process.exitCode = 1;
});
