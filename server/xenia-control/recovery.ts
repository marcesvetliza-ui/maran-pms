import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, writeFile, rm, readdir, lstat, realpath, open } from "node:fs/promises";
import { constants } from "node:fs";
import { resolve, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import pg from "pg";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { type ControlConfig, databaseIdentity } from "./config";
import { decryptControlSeed, readTwoFactorKey, twoFactorKeyId } from "./two-factor-crypto";
import {
  centralRecoveryState,
  requireReadyCentral,
  CENTRAL_RECOVERY_LOCK,
  CENTRAL_RECOVERY_DIGEST,
} from "./recovery-state";
import {
  BACKUP_LIMITS,
  sha,
  directory,
  collectFiles,
  safePath,
  regularRead,
  writeEncryptedArchive,
  readEncryptedArchive,
  postgres,
  postgresMajor,
  serverMajor,
  requireEmptyDatabase,
  requireRestoreVersion,
  restoreFiles,
} from "../xenia-backup/io";

const MAGIC = Buffer.from("XENIA-CONTROL-RECOVERY-1\n");
const digest = z.string().regex(/^[a-f0-9]{64}$/),
  uuid = z.string().uuid();
const bundleSchema = z
  .object({
    format: z.literal(1),
    backupId: uuid,
    centralId: uuid,
    sourceRuntimeId: uuid,
    revision: z.string().regex(/^[a-f0-9]{40}$/),
    createdAt: z.string().datetime(),
    origin: z.string().url(),
    propertyKeys: z.array(z.string()),
    recoveryDigest: digest,
    schemaSignature: digest,
    sessionFingerprint: digest,
    // This capsule exists only inside the authenticated, encrypted archive.
    twoFactor: z.object({ key: z.string().regex(/^[A-Za-z0-9+/]{43}=$/), keyId: digest }).strict().optional(),
    database: z
      .object({
        digest,
        data: z.string(),
        serverMajor: z.number().int().min(14).max(99),
        dumpMajor: z.number().int().min(14).max(99),
      })
      .strict(),
    files: z
      .array(
        z
          .object({
            path: z.string(),
            size: z.number().int().min(0).max(BACKUP_LIMITS.file),
            digest,
            data: z.string(),
          })
          .strict(),
      )
      .max(BACKUP_LIMITS.fileCount),
  })
  .strict();
export type CentralBundle = z.infer<typeof bundleSchema>;
export type CentralRecoveryOptions = {
  config: ControlConfig;
  archive: string;
  key: Buffer;
  revision: string;
  filesRoot: string;
  pgBin?: string;
};
const poolFor = (url: string) =>
  new pg.Pool({ connectionString: url, max: 2, connectionTimeoutMillis: 5000 });
async function schemaSignature(pool: pg.Pool) {
  return sha(
    JSON.stringify(
      (
        await pool.query(
          "SELECT version,digest FROM xenia_control.customer_schema_migrations ORDER BY version",
        )
      ).rows,
    ),
  );
}
function optionsValid(o: CentralRecoveryOptions) {
  if (o.key.length !== 32 || !/^[a-f0-9]{40}$/.test(o.revision))
    throw Error(
      "Se requiere una revisión compilada y una clave privada de 32 bytes.",
    );
  const root = resolve(o.filesRoot),
    archive = resolve(o.archive);
  if (archive === root || archive.startsWith(root + "/"))
    throw Error(
      "El archivo cifrado debe guardarse fuera de la carpeta de archivos del panel.",
    );
}
export async function readCentralArchive(o: CentralRecoveryOptions) {
  optionsValid(o);
  const { plain, archiveDigest } = await readEncryptedArchive(
    o.archive,
    o.key,
    MAGIC,
  );
  let b: CentralBundle;
  try {
    b = bundleSchema.parse(JSON.parse(plain.toString("utf8")));
    if (b.twoFactor && twoFactorKeyId(readTwoFactorKey(b.twoFactor.key)!) !== b.twoFactor.keyId) throw Error();
    const db = Buffer.from(b.database.data, "base64");
    if (db.length > BACKUP_LIMITS.database || sha(db) !== b.database.digest)
      throw Error();
    const paths = new Set<string>();
    let total = 0;
    for (const f of b.files) {
      safePath(f.path);
      const data = Buffer.from(f.data, "base64");
      total += data.length;
      if (
        paths.has(f.path) ||
        f.size !== data.length ||
        sha(data) !== f.digest ||
        total > BACKUP_LIMITS.filesTotal
      )
        throw Error();
      paths.add(f.path);
    }
  } catch {
    throw Error(
      "Respaldo central inválido o alterado. El destino no se modificó.",
    );
  }
  if (
    b.revision !== o.revision ||
    b.recoveryDigest !== CENTRAL_RECOVERY_DIGEST ||
    b.origin !== o.config.origin ||
    JSON.stringify(b.propertyKeys) !==
      JSON.stringify(Object.keys(o.config.propertyUrls).sort())
  )
    throw Error(
      "El respaldo central corresponde a otra revisión, origen o configuración de establecimientos.",
    );
  return { bundle: b, archiveDigest };
}

/** Recovery operators explicitly write a new private file, never stdout or a public/file-backup directory. */
export async function writeRecoveredTwoFactorKey(o: CentralRecoveryOptions, output: string) {
  const { bundle } = await readCentralArchive(o);
  if (!bundle.twoFactor) throw Error("Esta copia no contiene una clave de segundo factor.");
  const parent = await realpath(dirname(resolve(output))), parentState = await lstat(parent);
  const destination = join(parent, resolve(output).split("/").pop()!);
  const files = await realpath(o.filesRoot).catch(() => resolve(o.filesRoot));
  const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "public");
  const served = await realpath(webRoot).catch(() => webRoot);
  if ((parentState.mode & 0o077) !== 0 || !parentState.isDirectory() ||
      parent === files || parent.startsWith(files + "/") || parent === served || parent.startsWith(served + "/") || destination === resolve(o.archive))
    throw Error("Elegí una carpeta privada 0700, fuera del archivo y de los documentos del panel.");
  const handle = await open(destination, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try { await handle.writeFile(bundle.twoFactor.key, "utf8"); await handle.sync(); }
  finally { await handle.close(); }
  return { status: "two_factor_key_saved_privately", keyBytes: 32 };
}

/** pg_dump owns one consistent MVCC snapshot. No operational tables are
 * frozen for this backup; a shared lock only excludes a recovery handoff. */
export async function backupCentral(o: CentralRecoveryOptions) {
  optionsValid(o);
  await directory(o.filesRoot);
  try {
    await lstat(o.archive);
    throw Error("El archivo destino ya existe.");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  const pool = poolFor(o.config.controlUrl),
    c = await pool.connect();
  let scratch: string | undefined;
  try {
    await c.query("BEGIN");
    await c.query(
      `SELECT pg_advisory_xact_lock_shared(${CENTRAL_RECOVERY_LOCK})`,
    );
    const state = await requireReadyCentral(c),
      files = await collectFiles(o.filesRoot),
      signature = await schemaSignature(pool);
    const factors = (await c.query("SELECT id,totp_secret_encrypted AS encrypted FROM xenia_control.principals WHERE totp_enabled")).rows;
    if (factors.length && !o.config.twoFactorKey) throw Error("Falta incluir la clave del segundo factor en el respaldo.");
    try {
      for (const factor of factors) decryptControlSeed(factor.encrypted, o.config.twoFactorKey!, state.control_id, factor.id);
    } catch { throw Error("La clave del respaldo no corresponde a los factores guardados."); }
    const sourceMajor = await serverMajor(pool),
      dumpMajor = await postgresMajor("pg_dump", o.pgBin);
    scratch = await mkdtemp(join(tmpdir(), "xenia-central-backup-"));
    const dump = join(scratch, "database.dump");
    await postgres(
      "pg_dump",
      o.config.controlUrl,
      [
        "--format=custom",
        "--no-password",
        "--no-owner",
        "--no-acl",
        "--exclude-table-data=xenia_control.sessions",
        "--exclude-table-data=xenia_control.pms_leases",
        "--exclude-table-data=xenia_control.pms_grants",
        "--exclude-table-data=xenia_control.recovery_state",
        "--file=" + dump,
      ],
      o.pgBin,
    );
    if (
      JSON.stringify(files) !== JSON.stringify(await collectFiles(o.filesRoot))
    )
      throw Error(
        "Los archivos cambiaron durante el respaldo. Se requiere una copia estable.",
      );
    if (signature !== (await schemaSignature(pool)))
      throw Error("El esquema cambió durante el respaldo.");
    const db = await regularRead(dump, BACKUP_LIMITS.database);
    const bundle: CentralBundle = {
      format: 1,
      backupId: randomUUID(),
      centralId: state.control_id,
      sourceRuntimeId: state.runtime_id,
      revision: o.revision,
      createdAt: new Date().toISOString(),
      origin: o.config.origin,
      propertyKeys: Object.keys(o.config.propertyUrls).sort(),
      schemaSignature: signature,
      recoveryDigest: CENTRAL_RECOVERY_DIGEST,
      sessionFingerprint: sha(o.config.sessionSecret),
      ...(o.config.twoFactorKey ? { twoFactor: { key: o.config.twoFactorKey.toString("base64"), keyId: twoFactorKeyId(o.config.twoFactorKey) } } : {}),
      files,
      database: {
        digest: sha(db),
        data: db.toString("base64"),
        serverMajor: sourceMajor,
        dumpMajor,
      },
    };
    const archiveDigest = await writeEncryptedArchive(
      o.archive,
      o.key,
      MAGIC,
      Buffer.from(JSON.stringify(bundle)),
    );
    await c.query("COMMIT");
    return {
      backupId: bundle.backupId,
      archiveDigest,
      sourceState: "ready",
      files: files.length,
    };
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
    await pool.end();
    if (scratch) await rm(scratch, { recursive: true, force: true });
  }
}

export async function freezeCentralSource(o: CentralRecoveryOptions) {
  const { bundle, archiveDigest } = await readCentralArchive(o),
    pool = poolFor(o.config.controlUrl),
    c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query(`SELECT pg_advisory_xact_lock(${CENTRAL_RECOVERY_LOCK})`);
    const s = await centralRecoveryState(c);
    if (
      s.control_id !== bundle.centralId ||
      s.runtime_id !== bundle.sourceRuntimeId ||
      (s.state !== "ready" &&
        !(
          s.state === "frozen" &&
          s.point_id === bundle.backupId &&
          s.archive_digest === archiveDigest
        ))
    )
      throw Error(
        "Este respaldo no pertenece a la instancia activa del panel.",
      );
    await c.query(
      "UPDATE xenia_control.recovery_state SET state='frozen',point_id=$1,archive_digest=$2 WHERE singleton",
      [bundle.backupId, archiveDigest],
    );
    await c.query("COMMIT");
    return { state: "frozen", backupId: bundle.backupId };
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
    await pool.end();
  }
}
export async function cancelCentralFreeze(config: ControlConfig) {
  const pool = poolFor(config.controlUrl),
    c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query(`SELECT pg_advisory_xact_lock(${CENTRAL_RECOVERY_LOCK})`);
    const s = await centralRecoveryState(c);
    if (s.state !== "frozen" || s.retired_to)
      throw Error("El origen ya no puede cancelar este traspaso.");
    await c.query(
      "UPDATE xenia_control.recovery_state SET state='ready',point_id=NULL,archive_digest=NULL WHERE singleton",
    );
    await c.query("COMMIT");
    return { state: "ready" };
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
    await pool.end();
  }
}

export async function restoreCentralRecovery(
  o: CentralRecoveryOptions,
  owner: { username: string; name: string; password: string },
) {
  const { bundle, archiveDigest } = await readCentralArchive(o);
  if (bundle.twoFactor && (!o.config.twoFactorKey || twoFactorKeyId(o.config.twoFactorKey) !== bundle.twoFactor.keyId))
    throw Error("Configurá primero la clave de segundo factor recuperada del archivo privado. El destino no se modificó.");
  if (
    o.config.demo ||
    sha(o.config.sessionSecret) === bundle.sessionFingerprint
  )
    throw Error(
      "El destino requiere demo desactivada y un secreto de sesión nuevo.",
    );
  if (
    !/^[a-z0-9][a-z0-9._-]{2,59}$/.test(owner.username) ||
    owner.name.trim().length < 2 ||
    owner.name.length > 100 ||
    /[\r\n\0]/.test(owner.name) ||
    owner.password.length < 12 ||
    Buffer.byteLength(owner.password) > 72
  )
    throw Error(
      "La administración de recuperación requiere un usuario nuevo, nombre y contraseña privada válida.",
    );
  const pool = poolFor(o.config.controlUrl),
    c = await pool.connect();
  let scratch: string | undefined;
  try {
    await directory(o.filesRoot);
    if ((await readdir(o.filesRoot)).length)
      throw Error("La carpeta destino debe estar vacía.");
    await c.query("SELECT pg_advisory_lock(87934257)");
    await requireEmptyDatabase(pool);
    await requireRestoreVersion(pool, bundle.database, o.pgBin);
    scratch = await mkdtemp(join(tmpdir(), "xenia-central-restore-"));
    const dump = join(scratch, "database.dump");
    await writeFile(dump, Buffer.from(bundle.database.data, "base64"), {
      mode: 0o600,
      flag: "wx",
    });
    await postgres(
      "pg_restore",
      o.config.controlUrl,
      [
        "--no-password",
        "--no-owner",
        "--no-acl",
        "--exit-on-error",
        "--single-transaction",
        dump,
      ],
      o.pgBin,
    );
    if ((await schemaSignature(pool)) !== bundle.schemaSignature)
      throw Error(
        "El esquema restaurado no coincide. El destino sigue bloqueado.",
      );
    if (
      (await pool.query("SELECT 1 FROM xenia_control.recovery_state LIMIT 1"))
        .rows.length
    )
      throw Error("El respaldo incluye un estado de instancia inesperado.");
    if (
      (
        await pool.query(
          "SELECT 1 FROM xenia_control.sessions UNION ALL SELECT 1 FROM xenia_control.pms_leases UNION ALL SELECT 1 FROM xenia_control.pms_grants LIMIT 1",
        )
      ).rows.length
    )
      throw Error("El respaldo incluye accesos transitorios inesperados.");
    if (
      (
        await pool.query(
          "SELECT 1 FROM xenia_control.principals WHERE username=$1",
          [owner.username],
        )
      ).rows.length
    )
      throw Error(
        "Elegí un usuario nuevo para la administración de recuperación; se preservan las cuentas históricas desactivadas.",
      );
    await restoreFiles(o.filesRoot, bundle.files);
    const runtimeId = randomUUID(),
      ownerId = randomUUID(),
      passwordHash = await bcrypt.hash(owner.password, 12);
    await c.query("BEGIN");
    await c.query(
      `INSERT INTO xenia_control.recovery_state(singleton,control_id,runtime_id,state,point_id,archive_digest,source_runtime_id,maintenance_pid,review_required)
     VALUES(true,$1,$2,'restored',$3,$4,$5,pg_backend_pid(),true)`,
      [
        bundle.centralId,
        runtimeId,
        bundle.backupId,
        archiveDigest,
        bundle.sourceRuntimeId,
      ],
    );
    // The one maintenance backend may sanitize imported identities while every
    // web/process connection remains fenced. Clear its exception before COMMIT.
    const disabled = (
      await c.query(
        "UPDATE xenia_control.principals SET active=false,session_version=session_version+1 RETURNING id",
      )
    ).rowCount;
    await c.query("UPDATE xenia_control.organization_people SET active=false");
    await c.query(
      "UPDATE xenia_control.pms_installations SET enabled=false,secret_hash=$1,verified_revision=NULL,active_runtime_id=NULL",
      [sha(randomBytes(32))],
    );
    await c.query("UPDATE xenia_control.properties SET status='provisioning'");
    await c.query(
      "UPDATE xenia_control.pms_recovery_points SET cancelled_at=COALESCE(cancelled_at,now())",
    );
    await c.query(
      "INSERT INTO xenia_control.principals(id,username,name,password_hash,platform_admin,active) VALUES($1,$2,$3,$4,true,true)",
      [ownerId, owner.username, owner.name.trim(), passwordHash],
    );
    await c.query(
      `INSERT INTO xenia_control.audit(actor_id,action,details) VALUES($1,'central_recovery_prepared',$2)`,
      [
        ownerId,
        JSON.stringify({
          backupId: bundle.backupId,
          runtimeId,
          accountsDisabled: disabled,
        }),
      ],
    );
    await c.query(
      "UPDATE xenia_control.recovery_state SET maintenance_pid=NULL WHERE singleton",
    );
    await c.query("COMMIT");
    return {
      state: "restored",
      runtimeId,
      backupId: bundle.backupId,
      accountsDisabled: disabled,
      reviewRequired: true,
    };
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    await c.query("SELECT pg_advisory_unlock(87934257)");
    c.release();
    await pool.end();
    if (scratch) await rm(scratch, { recursive: true, force: true });
  }
}

/** Controlled recovery: the old database must still be reachable to verify
 * and retire its authority. Lost-source disaster activation needs a separately
 * verified infrastructure fence and is deliberately not inferred here. */
export async function activateCentralRecovery(
  o: CentralRecoveryOptions,
  sourceUrl: string,
) {
  const { bundle, archiveDigest } = await readCentralArchive(o);
  if (databaseIdentity(sourceUrl) === databaseIdentity(o.config.controlUrl))
    throw Error("El origen y el destino deben ser bases distintas.");
  if (
    JSON.stringify(await collectFiles(o.filesRoot)) !==
    JSON.stringify(bundle.files)
  )
    throw Error("Los archivos restaurados no coinciden.");
  const target = poolFor(o.config.controlUrl),
    source = poolFor(sourceUrl);
  let t: pg.PoolClient | undefined, s: pg.PoolClient | undefined;
  try {
    t = await target.connect();
    s = await source.connect();
    await t.query("BEGIN");
    await t.query(`SELECT pg_advisory_xact_lock(${CENTRAL_RECOVERY_LOCK})`);
    const restored = await centralRecoveryState(t);
    if (
      restored.control_id !== bundle.centralId ||
      restored.runtime_id === bundle.sourceRuntimeId ||
      restored.point_id !== bundle.backupId ||
      restored.archive_digest !== archiveDigest ||
      restored.source_runtime_id !== bundle.sourceRuntimeId ||
      !["restored", "ready"].includes(restored.state)
    )
      throw Error("El destino no es la copia restaurada de este panel.");
    await s.query("BEGIN");
    await s.query(`SELECT pg_advisory_xact_lock(${CENTRAL_RECOVERY_LOCK})`);
    const old = await centralRecoveryState(s);
    if (
      old.control_id !== bundle.centralId ||
      old.runtime_id !== bundle.sourceRuntimeId ||
      old.point_id !== bundle.backupId ||
      old.archive_digest !== archiveDigest ||
      (old.state !== "frozen" &&
        !(old.state === "retired" && old.retired_to === restored.runtime_id)) ||
      (old.retired_to && old.retired_to !== restored.runtime_id)
    )
      throw Error(
        "No se pudo verificar y retirar el panel de origen. El destino sigue bloqueado.",
      );
    await s.query(
      "UPDATE xenia_control.recovery_state SET state='retired',retired_to=$1 WHERE singleton",
      [restored.runtime_id],
    );
    await s.query("COMMIT");
    if (restored.state !== "ready") {
      await t.query(
        "UPDATE xenia_control.recovery_state SET state='ready' WHERE singleton",
      );
      await t.query(
        "INSERT INTO xenia_control.audit(action,details) VALUES('central_recovery_activated',$1)",
        [
          JSON.stringify({
            backupId: bundle.backupId,
            runtimeId: restored.runtime_id,
            reviewRequired: true,
          }),
        ],
      );
    }
    await t.query("COMMIT");
    return {
      state: "ready",
      reviewRequired: true,
      replayed: restored.state === "ready",
    };
  } catch (e) {
    await Promise.allSettled([
      ...(s ? [s.query("ROLLBACK")] : []),
      ...(t ? [t.query("ROLLBACK")] : []),
    ]);
    throw e;
  } finally {
    s?.release();
    t?.release();
    await Promise.all([source.end(), target.end()]);
  }
}
