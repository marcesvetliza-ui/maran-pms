import { readConfig, identity, encryptionKey, BackupError } from "./config";
import { capture, publishArchive, readArchive, unseal, restoreReview } from "./archive";
import { runOnce, downloadVerified } from "./offsite";
import { checkSecrets } from "./secret-check";
import { checkStorage } from "./storage-check";

async function main() {
  const [command = "once", ...args] = process.argv.slice(2);
  if (command === "check-storage") {
    if (args.length) throw new BackupError("BACKUP_COMMAND_INVALID");
    const report = await checkStorage(process.env);
    if (report.status !== "storage_read_access_verified") process.exitCode = 1;
    return report;
  }
  if (command === "check-secrets") {
    if (args.length) throw new BackupError("BACKUP_COMMAND_INVALID");
    const report = checkSecrets(process.env);
    if (report.status !== "secrets_format_valid") process.exitCode = 1;
    return report;
  }
  if (command === "once" || command === "manual") {
    if (command === "once" ? args.length : args.length!==1) throw new BackupError("BACKUP_COMMAND_INVALID");
    const config = readConfig();
    if (!config) return { status: "disabled" };
    try { return await runOnce(config,new Date(),command === "manual" ? args[0] : undefined); } finally { config.key.fill(0); }
  }
  const id = identity(process.env), key = encryptionKey(process.env), pgBin = process.env.XENIA_ASSISTANT_BACKUP_PG_BIN;
  try {
    if (command === "backup" && args.length === 1) {
      if (process.env.XENIA_ASSISTANT_BACKUP_ENABLED !== "true" || !process.env.ASSISTANT_DATABASE_URL)
        throw new BackupError("BACKUP_DISABLED");
      const snapshot = await capture({ databaseUrl: process.env.ASSISTANT_DATABASE_URL, identity: id, key, pgBin });
      await publishArchive(args[0], snapshot.encrypted);
      return { status: "encrypted_local", encryptedBytes: snapshot.encrypted.length, dumpBytes: snapshot.manifest.dumpBytes };
    }
    if (command === "verify" && args.length === 1) {
      const { manifest } = unseal(await readArchive(args[0]), key, id);
      return { status: "authenticated", dumpBytes: manifest.dumpBytes, tables: manifest.tables.length };
    }
    if (command === "download" && args.length === 2) {
      // Read-only disaster recovery does not require a running source or an enabled job.
      const config = readConfig({ ...process.env, XENIA_ASSISTANT_BACKUP_ENABLED: "true" })!;
      try { await publishArchive(args[1], await downloadVerified(config, args[0])); }
      finally { config.key.fill(0); }
      return { status: "downloaded_authenticated" };
    }
    if (command === "restore-review" && args.length === 1) {
      if (!process.env.XENIA_ASSISTANT_RECOVERY_TARGET_URL) throw new BackupError("RECOVERY_TARGET_REQUIRED");
      return await restoreReview({ encrypted: await readArchive(args[0]), key, identity: id,
        targetUrl: process.env.XENIA_ASSISTANT_RECOVERY_TARGET_URL,
        confirmation: process.env.XENIA_ASSISTANT_RECOVERY_CONFIRM || "", pgBin });
    }
    throw new BackupError("BACKUP_COMMAND_INVALID");
  } finally { key.fill(0); }
}
main().then(result => console.log(JSON.stringify(result))).catch(error => {
  console.error(JSON.stringify({ status: "failed", code: error instanceof BackupError ? error.code : "ASSISTANT_BACKUP_FAILED" }));
  process.exitCode = 1;
});
