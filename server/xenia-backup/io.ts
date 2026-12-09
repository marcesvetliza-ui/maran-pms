import { constants } from "node:fs";
import {
  open,
  writeFile,
  readdir,
  mkdir,
  mkdtemp,
  rm,
  lstat,
  link,
} from "node:fs/promises";
import { dirname, resolve, join, relative, isAbsolute } from "node:path";
import {
  randomBytes,
  createHash,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
import { execFile } from "node:child_process";
import type pg from "pg";
export const BACKUP_LIMITS = {
  database: 128 * 1024 * 1024,
  file: 8 * 1024 * 1024,
  filesTotal: 32 * 1024 * 1024,
  fileCount: 1000,
  archive: 230 * 1024 * 1024,
};
const RECOVERY_LIMITS = BACKUP_LIMITS;
export type BackupFile = {
  path: string;
  size: number;
  digest: string;
  data: string;
};
export const sha = (value: Buffer | string) =>
  createHash("sha256").update(value).digest("hex");
export async function readPrivateKey(path: string) {
  const h = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await h.stat();
    if (!stat.isFile() || stat.size !== 32 || (stat.mode & 0o077) !== 0)
      throw Error("La clave debe ser un archivo privado de 32 bytes (0600).");
    return await h.readFile();
  } finally {
    await h.close();
  }
}
export async function configuredRecoveryKey(
  env: NodeJS.ProcessEnv = process.env,
) {
  if (env.XENIA_RECOVERY_KEY_FILE)
    return readPrivateKey(env.XENIA_RECOVERY_KEY_FILE);
  const raw = (env.XENIA_BACKUP_ENCRYPTION_KEY || "").trim(),
    key = Buffer.from(raw, "base64");
  if (key.length !== 32 || key.toString("base64") !== raw)
    throw Error(
      "Falta una clave privada de recuperación válida: archivo de 32 bytes o XENIA_BACKUP_ENCRYPTION_KEY en base64.",
    );
  return key;
}
export async function generatePrivateKey(path: string) {
  await writeFile(path, randomBytes(32), { flag: "wx", mode: 0o600 });
}
export async function readEncryptedArchive(
  path: string,
  key: Buffer,
  magic: Buffer,
) {
  if (key.length !== 32)
    throw Error("La clave de recuperación requiere 32 bytes.");
  const encrypted = await regularRead(path, BACKUP_LIMITS.archive);
  try {
    if (
      encrypted.length < magic.length + 28 ||
      !encrypted.subarray(0, magic.length).equals(magic)
    )
      throw Error();
    const d = createDecipheriv(
      "aes-256-gcm",
      key,
      encrypted.subarray(magic.length, magic.length + 12),
    );
    d.setAAD(magic);
    d.setAuthTag(encrypted.subarray(-16));
    const plain = Buffer.concat([
      d.update(encrypted.subarray(magic.length + 12, -16)),
      d.final(),
    ]);
    return { plain, archiveDigest: sha(encrypted) };
  } catch {
    throw Error("Respaldo inválido, alterado o clave incorrecta.");
  }
}
export async function requireEmptyDatabase(pool: pg.Pool) {
  const objects =
    await pool.query(`SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'
   UNION ALL SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' LIMIT 1`);
  if (objects.rows.length)
    throw Error(
      "Se requiere una base nueva y vacía; se conservaron los datos existentes.",
    );
}
export async function requireRestoreVersion(
  pool: pg.Pool,
  bundle: { serverMajor: number; dumpMajor: number },
  bin?: string,
) {
  const restoreMajor = await postgresMajor("pg_restore", bin),
    targetMajor = await serverMajor(pool);
  if (
    restoreMajor < bundle.dumpMajor ||
    targetMajor < Math.max(bundle.serverMajor, bundle.dumpMajor, restoreMajor)
  )
    throw Error(
      "La versión de PostgreSQL destino o pg_restore es demasiado antigua para este respaldo.",
    );
}
export async function restoreFiles(root: string, files: BackupFile[]) {
  await directory(root);
  if ((await readdir(root)).length)
    throw Error("La carpeta destino debe estar vacía.");
  const dirs = new Set<string>([resolve(root)]);
  for (const file of files) {
    const target = join(resolve(root), safePath(file.path));
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    const h = await open(target, "wx", 0o600);
    try {
      await h.writeFile(Buffer.from(file.data, "base64"));
      await h.sync();
    } finally {
      await h.close();
    }
    let parent = dirname(target);
    while (parent.startsWith(resolve(root) + "/")) {
      dirs.add(parent);
      parent = dirname(parent);
    }
  }
  for (const path of [...dirs].sort((a, b) => b.length - a.length)) {
    const h = await open(path, "r");
    try {
      await h.sync();
    } finally {
      await h.close();
    }
  }
}
export async function regularRead(path: string, limit: number) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > limit)
      throw Error(
        "Archivo no regular o demasiado grande para este formato de respaldo.",
      );
    const data = await handle.readFile();
    if (data.length > limit)
      throw Error("El archivo supera el límite del respaldo.");
    return data;
  } finally {
    await handle.close();
  }
}
export async function directory(path: string) {
  const stat = await lstat(path);
  if (!stat.isDirectory() || stat.isSymbolicLink())
    throw Error("Se requiere una carpeta exclusiva, sin enlaces simbólicos.");
}
export function safePath(value: string) {
  if (
    isAbsolute(value) ||
    value.includes("\\") ||
    value.includes("\0") ||
    value.split("/").some((p) => !p || p === "." || p === "..") ||
    value.length > 512
  )
    throw Error("Ruta de archivo inválida en el respaldo.");
  return value;
}
export async function collectFiles(root: string) {
  await directory(root);
  const files: BackupFile[] = [];
  let total = 0,
    directories = 0;
  async function visit(folder: string, depth: number) {
    if (depth > 16 || ++directories > 2048)
      throw Error("La carpeta de archivos supera la profundidad admitida.");
    for (const entry of (await readdir(folder, { withFileTypes: true })).sort(
      (a, b) => a.name.localeCompare(b.name),
    )) {
      const path = join(folder, entry.name);
      if (entry.isSymbolicLink())
        throw Error(
          "Los archivos del PMS no pueden contener enlaces simbólicos.",
        );
      if (entry.isDirectory()) {
        await visit(path, depth + 1);
        continue;
      }
      if (!entry.isFile())
        throw Error("La carpeta del PMS contiene archivos especiales.");
      const data = await regularRead(path, RECOVERY_LIMITS.file);
      total += data.length;
      if (
        total > RECOVERY_LIMITS.filesTotal ||
        files.length >= RECOVERY_LIMITS.fileCount
      )
        throw Error(
          "Los archivos superan el límite de este formato de respaldo.",
        );
      files.push({
        path: safePath(relative(root, path)),
        size: data.length,
        digest: sha(data),
        data: data.toString("base64"),
      });
    }
  }
  await visit(root, 0);
  return files;
}
function postgresEnv(url: string) {
  const parsed = new URL(url);
  const allowed = new Set(["host", "port", "sslmode", "application_name"]);
  if (
    !/^[a-zA-Z0-9_][a-zA-Z0-9_-]*$/.test(
      decodeURIComponent(parsed.pathname.slice(1)),
    )
  )
    throw Error(
      "El cliente de recuperación requiere un nombre simple de base PostgreSQL.",
    );
  for (const key of parsed.searchParams.keys())
    if (!allowed.has(key))
      throw Error(
        "La conexión contiene una opción que requiere configurar el cliente PostgreSQL explícitamente.",
      );
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("PG")) delete env[key];
  Object.assign(env, {
    PGHOST: parsed.searchParams.get("host") || parsed.hostname,
    PGPORT: parsed.searchParams.get("port") || parsed.port || "5432",
    PGUSER: decodeURIComponent(parsed.username),
    PGPASSWORD: decodeURIComponent(parsed.password),
    PGDATABASE: decodeURIComponent(parsed.pathname.slice(1)),
    PGSSLMODE: parsed.searchParams.get("sslmode") || "prefer",
    PGCONNECT_TIMEOUT: "5",
    PGAPPNAME: "xenia-controlled-recovery",
  });
  return env;
}
export async function postgres(
  command: "pg_dump" | "pg_restore",
  url: string,
  args: string[],
  bin?: string,
) {
  // Never print argv/environment or raw libpq errors: they may contain secrets
  // or row values. A tool failure leaves both instances fenced.
  const env = postgresEnv(url);
  await new Promise<void>((ok, fail) =>
    execFile(
      bin ? join(bin, command) : command,
      [
        ...(command === "pg_restore" ? ["--dbname=" + env.PGDATABASE] : []),
        ...args,
      ],
      { env, timeout: 120000, maxBuffer: 64 * 1024 },
      (error) =>
        error
          ? fail(
              Error(
                `${command} no pudo completar la operación. La instalación sigue bloqueada; revisá versión, acceso y espacio del cliente PostgreSQL.`,
              ),
            )
          : ok(),
    ),
  );
}
export async function postgresMajor(
  command: "pg_dump" | "pg_restore",
  bin?: string,
) {
  return new Promise<number>((ok, fail) =>
    execFile(
      bin ? join(bin, command) : command,
      ["--version"],
      { timeout: 5000, maxBuffer: 4096 },
      (error, stdout) => {
        const major = Number(stdout?.match(/\(PostgreSQL\) (\d+)\./)?.[1]);
        if (error || !Number.isInteger(major) || major < 14)
          fail(
            Error(
              `${command}: no se pudo comprobar una versión PostgreSQL compatible.`,
            ),
          );
        else ok(major);
      },
    ),
  );
}
export async function serverMajor(pool: pg.Pool) {
  const row = (
    await pool.query(
      "SELECT current_setting('server_version_num')::int AS version",
    )
  ).rows[0];
  const major = Math.floor(Number(row.version) / 10000);
  if (major < 14)
    throw Error("Los respaldos de Xenia requieren PostgreSQL 14 o posterior.");
  return major;
}
export async function writeEncryptedArchive(
  path: string,
  key: Buffer,
  magic: Buffer,
  plaintext: Buffer,
) {
  if (plaintext.length > RECOVERY_LIMITS.archive - 64)
    throw Error("El respaldo supera el límite del formato.");
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(magic);
  const encrypted = Buffer.concat([
    magic,
    iv,
    cipher.update(plaintext),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const scratch = await mkdtemp(
    join(dirname(resolve(path)), ".xenia-encrypted-"),
  );
  try {
    const partial = join(scratch, "archive");
    await writeFile(partial, encrypted, { mode: 0o600, flag: "wx" });
    const handle = await open(partial, "r");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
    // Hard-link atomically publishes without overwriting any existing archive.
    await link(partial, resolve(path));
    const parent = await open(dirname(resolve(path)), "r");
    try {
      await parent.sync();
    } finally {
      await parent.close();
    }
    return sha(encrypted);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
