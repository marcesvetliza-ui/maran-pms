import { writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { BUILD_REVISION } from "../buildRevision";
import {configuredRecoveryKey} from '../xenia-backup/io';
import { readXeniaPmsConfig } from "./config";
import { recoveryState } from "./recovery-state";
import {
  freezeAndBackup,
  sourceRecovery,
  restoreRecovery,
  activateRecovery,
  cancelSourceRecovery,
  backupOnline,freezeSourceFromBackup,
} from "./recovery";

async function main() {
  const command = process.argv[2],
    keyFile = process.env.XENIA_RECOVERY_KEY_FILE;
  if (command === "keygen") {
    if (!keyFile)
      throw Error(
        "Indicá XENIA_RECOVERY_KEY_FILE en una ubicación privada fuera del repositorio.",
      );
    await writeFile(keyFile, randomBytes(32), { flag: "wx", mode: 0o600 });
    return {
      ok: true,
      message:
        "Clave de recuperación creada; guardá una copia privada separada del respaldo.",
    };
  }
  if (
    ![
      "status",
      "freeze-backup",
      "backup","freeze-source",
      "register",
      "restore",
      "activate",
      "resume",
      "cancel-source",
    ].includes(command || "")
  )
    throw Error(
      "Elegí status, keygen, backup, freeze-source, freeze-backup, register, restore, activate, resume o cancel-source.",
    );
  const config = readXeniaPmsConfig();
  if (!config)
    throw Error("Se requiere la configuración propia del PMS de Xenia.");
  if (command === "status") {
    const pool = new pg.Pool({
      connectionString: config.databaseUrl,
      max: 1,
      connectionTimeoutMillis: 5000,
    });
    try {
      const s = await recoveryState(pool);
      return { state: s.state, pointId: s.point_id, runtimeId: s.runtime_id };
    } finally {
      await pool.end();
    }
  }
  if (command === "cancel-source")
    return cancelSourceRecovery(config, BUILD_REVISION);
  const archive = process.env.XENIA_RECOVERY_ARCHIVE,
    filesRoot = process.env.XENIA_RECOVERY_FILES_ROOT;
  if (!archive || !filesRoot)
    throw Error(
      "Faltan XENIA_RECOVERY_ARCHIVE, XENIA_RECOVERY_FILES_ROOT o XENIA_RECOVERY_KEY_FILE.",
    );
  const key=await configuredRecoveryKey();
  const options = {
    config,
    revision: BUILD_REVISION,
    archive,
    filesRoot,
    key,
    pgBin: process.env.XENIA_RECOVERY_PG_BIN,
  };
  try {
    if (command === "freeze-backup") return await freezeAndBackup(options);
    if (command === 'backup') return await backupOnline(options);
    if (command === 'freeze-source') return await freezeSourceFromBackup(options);
    if (command === "restore") return await restoreRecovery(options);
    if (command === "activate") return await activateRecovery(options);
    return await sourceRecovery(
      options,
      command === "register" ? "register" : "resume",
    );
  } finally {
    key.fill(0);
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main()
    .then((result) => console.log(JSON.stringify(result)))
    .catch((error) => {
      // Never emit connection URLs, raw SQL, rejected row values or stack traces.
      console.error(
        "[xenia-recovery] " +
          (error?.code || error?.severity
            ? "No se pudo completar la operación. Revisá acceso, estado, rutas y espacio; no se habilitó automáticamente ninguna copia."
            : error instanceof Error
              ? error.message
              : "La operación no pudo completarse."),
      );
      process.exitCode = 1;
    });
}
