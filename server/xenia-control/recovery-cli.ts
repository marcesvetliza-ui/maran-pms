import { open, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { readControlConfig } from "./config";
import { BUILD_REVISION } from "../buildRevision";
import { generatePrivateKey, configuredRecoveryKey } from "../xenia-backup/io";
import {
  backupCentral,
  freezeCentralSource,
  cancelCentralFreeze,
  restoreCentralRecovery,
  activateCentralRecovery,
  writeRecoveredTwoFactorKey,
} from "./recovery";
import { centralRecoveryState } from "./recovery-state";

async function main() {
  const command = process.argv[2],
    keyFile = process.env.XENIA_RECOVERY_KEY_FILE;
  if (command === "keygen") {
    if (!keyFile) throw Error("Falta XENIA_RECOVERY_KEY_FILE.");
    await generatePrivateKey(keyFile);
    return { ok: true };
  }
  if (command === "owner-password") {
    const file = process.env.XENIA_RECOVERY_OWNER_PASSWORD_FILE;
    if (!file) throw Error("Falta XENIA_RECOVERY_OWNER_PASSWORD_FILE.");
    await writeFile(file, randomBytes(24).toString("base64url"), {
      flag: "wx",
      mode: 0o600,
    });
    return { ok: true };
  }
  if (
    ![
      "backup",
      "freeze-source",
      "cancel-source",
      "restore",
      "activate",
      "status",
      "two-factor-key",
    ].includes(command || "")
  )
    throw Error(
      "Elegí backup, freeze-source, cancel-source, restore, activate, status, keygen, owner-password o two-factor-key.",
    );
  const config = readControlConfig();
  if (command === "status") {
    const p = new pg.Pool({
      connectionString: config.controlUrl,
      max: 1,
      connectionTimeoutMillis: 5000,
    });
    try {
      const s = await centralRecoveryState(p);
      return {
        state: s.state,
        reviewRequired: s.review_required,
        pointId: s.point_id,
      };
    } finally {
      await p.end();
    }
  }
  if (command === "cancel-source") return cancelCentralFreeze(config);
  const archive = process.env.XENIA_RECOVERY_ARCHIVE,
    filesRoot = process.env.XENIA_RECOVERY_FILES_ROOT;
  if (!archive || !filesRoot)
    throw Error(
      "Faltan XENIA_RECOVERY_KEY_FILE, XENIA_RECOVERY_ARCHIVE o XENIA_RECOVERY_FILES_ROOT.",
    );
  const key = await configuredRecoveryKey(),
    options = {
      config,
      archive,
      filesRoot,
      key,
      revision: BUILD_REVISION,
      pgBin: process.env.XENIA_RECOVERY_PG_BIN,
    };
  try {
    if (command === "two-factor-key") {
      const output = process.env.XENIA_RECOVERY_TWO_FACTOR_KEY_OUTPUT;
      if (!output) throw Error("Falta XENIA_RECOVERY_TWO_FACTOR_KEY_OUTPUT para el archivo privado nuevo.");
      return await writeRecoveredTwoFactorKey(options, output);
    }
    if (command === "backup") return await backupCentral(options);
    if (command === "freeze-source") return await freezeCentralSource(options);
    if (command === "activate") {
      const source = process.env.XENIA_RECOVERY_SOURCE_DATABASE_URL;
      if (!source)
        throw Error(
          "Falta XENIA_RECOVERY_SOURCE_DATABASE_URL para verificar el retiro del origen.",
        );
      return await activateCentralRecovery(options, source);
    }
    const username = process.env.XENIA_RECOVERY_OWNER_USERNAME,
      name = process.env.XENIA_RECOVERY_OWNER_NAME,
      file = process.env.XENIA_RECOVERY_OWNER_PASSWORD_FILE;
    if (!username || !name || !file)
      throw Error(
        "Faltan los datos de la nueva administración de recuperación y su archivo privado de contraseña.",
      );
    const h = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    let password: string;
    try {
      const s = await h.stat();
      if (!s.isFile() || s.size > 72 || (s.mode & 0o077) !== 0)
        throw Error(
          "La contraseña debe estar en un archivo privado 0600 de hasta 72 bytes.",
        );
      password = (await h.readFile()).toString("utf8");
    } finally {
      await h.close();
    }
    return await restoreCentralRecovery(options, { username, name, password });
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
        "[xenia-central-recovery] " +
          (error?.code || error?.severity
            ? "No se completó la operación; revisá acceso, estado, rutas y espacio. No se habilitó ninguna copia automáticamente."
            : error instanceof Error
              ? error.message
              : "La operación no se completó."),
      );
      process.exitCode = 1;
    });
}
