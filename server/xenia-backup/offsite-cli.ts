import { writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { BUILD_REVISION } from "../buildRevision";
import { configuredRecoveryKey } from "./io";
import {
  readOffsiteConfig,
  readBackupProfile,
  runOffsiteBackup,
  downloadOffsiteArchive,
  OffsiteError,
} from "./offsite";

async function main() {
  const command = process.argv[2] || "once";
  if (command === "keygen-env") {
    const file = process.env.XENIA_BACKUP_PRIVATE_CONFIG_FILE;
    if (!file) throw new OffsiteError("private_config_path_required");
    await writeFile(
      file,
      "XENIA_BACKUP_ENCRYPTION_KEY=" +
        randomBytes(32).toString("base64") +
        "\n",
      { flag: "wx", mode: 0o600 },
    );
    return { status: "private_key_created" };
  }
  if (!["once", "download"].includes(command))
    throw new OffsiteError("invalid_command");
  const storage = readOffsiteConfig();
  if (!storage) return { status: "disabled" };
  const profile = readBackupProfile(),
    filesRoot = process.env.XENIA_RECOVERY_FILES_ROOT;
  if (!filesRoot) throw new OffsiteError("files_root_required");
  const key = await configuredRecoveryKey();
  try {
    const opts = {
      profile,
      storage,
      key,
      filesRoot,
      revision: BUILD_REVISION,
      pgBin: process.env.XENIA_BACKUP_PG_BIN,
    };
    if (command === "once") return await runOffsiteBackup(opts);
    const installationId = process.env.XENIA_BACKUP_INSTALLATION_ID,
      objectKey = process.env.XENIA_BACKUP_OBJECT_KEY,
      expectedDigest = process.env.XENIA_BACKUP_EXPECTED_SHA256,
      output = process.env.XENIA_BACKUP_DOWNLOAD_PATH;
    if (!installationId || !objectKey || !output)
      throw new OffsiteError("download_reference_required");
    return await downloadOffsiteArchive({
      ...opts,
      installationId,
      objectKey,
      expectedDigest,
      output,
    });
  } finally {
    key.fill(0);
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main()
    .then((r) => console.log(JSON.stringify(r)))
    .catch((error) => {
      console.error(
        JSON.stringify({
          status: "failed",
          code:
            error instanceof OffsiteError
              ? error.code
              : "configuration_or_runtime_error",
        }),
      );
      process.exitCode = 1;
    });
}
