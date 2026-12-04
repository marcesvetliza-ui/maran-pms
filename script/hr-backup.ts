// Recovery is an operator command, never an HTTP endpoint. No key or personnel data is printed.
import path from "node:path";
import { readFile } from "node:fs/promises";
import { pool } from "../server/db";
import {
  verifyHrBackup,
  restoreHrBackupIntoEmptySchema,
} from "../server/hr/backup";
async function main() {
  const [action, file, confirmation] = process.argv.slice(2);
  if (
    !["verify", "restore"].includes(action) ||
    !file ||
    (action === "restore" && confirmation !== "--confirm-empty-hr")
  ) {
    throw new Error(
      "Uso: tsx script/hr-backup.ts verify ARCHIVO | restore ARCHIVO --confirm-empty-hr",
    );
  }
  const encoded = process.env.HR_BACKUP_KEY ?? "";
  if (!/^[A-Za-z0-9+/]{43}=$/.test(encoded))
    throw new Error("Falta la clave privada HR_BACKUP_KEY");
  const key = Buffer.from(encoded, "base64");
  const content = await readFile(file);
  const verified = await verifyHrBackup(content, key, path.dirname(path.resolve(file)));
  if (action === "restore") await restoreHrBackupIntoEmptySchema(content, key, path.dirname(path.resolve(file)));
  console.log(
    JSON.stringify({
      action,
      status: "ok",
      tables: verified.tables,
      rows: verified.rows,
      createdAt: verified.createdAt,
    }),
  );
}
main()
  .catch(() => {
    console.error(
      "La verificación o recuperación de RRHH no se completó. Revisá archivo, clave, versión y cuentas restauradas; el destino debe tener RRHH vacío.",
    );
    process.exitCode = 1;
  })
  .finally(() => pool.end());
