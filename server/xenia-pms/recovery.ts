import {regularRead,directory,safePath,collectFiles,postgres,postgresMajor,serverMajor,sha,writeEncryptedArchive} from '../xenia-backup/io';
import {
  open,
  writeFile,
  readdir,
  mkdir,
  mkdtemp,
  rm,
  lstat,
} from "node:fs/promises";
import { dirname, resolve, join } from "node:path";
import { tmpdir } from "node:os";
import {
  randomUUID,
  createDecipheriv,
} from "node:crypto";
import pg from "pg";
import { z } from "zod";
import { assertXeniaPmsBinding } from "./binding";
import { assertCommercialFollowupSnapshot } from './commercial-followup-contract';
import { pmsInstallationMode, type XeniaPmsConfig } from "./config";
import {
  recoveryState,
  RECOVERY_LOCK,
  RECOVERY_SCHEMA_DIGEST,
} from "./recovery-state";
import { pmsControlRequest } from "./control-channel";

const MiB = 1024 * 1024;
// A bounded first recovery format for the configurable pilot. Refuse rather
// than silently omit an oversized database/file; streaming is a later version.
export const RECOVERY_LIMITS = {
  database: 128 * MiB,
  file: 8 * MiB,
  filesTotal: 32 * MiB,
  fileCount: 1000,
  archive: 230 * MiB,
};
const MAGIC = Buffer.from("XENIA-RECOVERY-1\n");
const uuid = z.string().uuid(),
  digest = z.string().regex(/^[a-f0-9]{64}$/),
  revisionSchema = z.string().regex(/^[a-f0-9]{40}$/);
const fileSchema = z
  .object({
    path: z.string().min(1).max(512),
    size: z.number().int().min(0).max(RECOVERY_LIMITS.file),
    digest,
    data: z.string(),
  })
  .strict();
const bundleSchema = z
  .object({
    format: z.literal(1),
    kind:z.enum(['frozen','online']).default('frozen'),
    pointId: uuid,
    runtimeId: uuid,
    revision: revisionSchema,
    createdAt: z.string().datetime(),
    identity: z
      .object({
        propertyId: uuid,
        clientId: uuid,
        databaseId: uuid,
        template: z.literal("custom"),
        mode: z.enum(["qa", "commercial_setup", "commercial_validation"]),
        propertyName: z.string(),
        origin: z.string(),
        controlOrigin: z.string(),
        operationsEnabled: z.boolean(),
        commercialModulesEnabled: z.boolean().default(false),
        commercialReportsEnabled: z.boolean().default(false),
        dailyReportEnabled: z.boolean().default(false),
        housekeepingEnabled:z.boolean().default(false),
        maintenanceEnabled:z.boolean().default(false),
        operationalProfilesEnabled:z.boolean().default(false),
        schemaDigest: digest,
        recoveryDigest: digest,
      })
      .strict(),
    sessionFingerprint: digest,
    database: z
      .object({
        digest,
        data: z.string(),
        serverMajor: z.number().int().min(14).max(99),
        dumpMajor: z.number().int().min(14).max(99),
      })
      .strict(),
    files: z.array(fileSchema).max(RECOVERY_LIMITS.fileCount),
  })
  .strict();
export type RecoveryBundle = z.infer<typeof bundleSchema>;
type Options = {
  config: XeniaPmsConfig;
  revision: string;
  archive: string;
  key: Buffer;
  filesRoot: string;
  pgBin?: string;
};

function ownPool(config: XeniaPmsConfig) {
  return new pg.Pool({
    connectionString: config.databaseUrl,
    max: 2,
    connectionTimeoutMillis: 5000,
  });
}
function assertOptions(options: Options) {
  if (
    options.config.template !== "custom" ||
    options.key.length !== 32 ||
    !revisionSchema.safeParse(options.revision).success
  )
    throw Error(
      "La recuperación requiere una instalación custom, revisión compilada y clave privada de 32 bytes.",
    );
  const root = resolve(options.filesRoot),
    archive = resolve(options.archive);
  if (archive === root || archive.startsWith(root + "/"))
    throw Error(
      "El respaldo debe guardarse fuera de la carpeta de archivos del PMS.",
    );
}
async function identity(pool: pg.Pool, config: XeniaPmsConfig) {
  await assertXeniaPmsBinding(pool, config);
  const row = (
    await pool.query("SELECT * FROM xenia_pms.installation WHERE singleton")
  ).rows[0];
  return {
    propertyId: config.propertyId,
    clientId: config.clientId,
    databaseId: row.database_instance_id as string,
    template: "custom" as const,
    mode: pmsInstallationMode(config),
    propertyName: config.propertyName,
    origin: config.origin,
    controlOrigin: config.controlOrigin,
    operationsEnabled: config.operationsEnabled,
    commercialModulesEnabled: !!config.commercialModulesEnabled,
    commercialReportsEnabled: !!config.commercialReportsEnabled,
    dailyReportEnabled: !!config.dailyReportEnabled,
    housekeepingEnabled:!!config.housekeepingEnabled,
    maintenanceEnabled:!!config.maintenanceEnabled,
    operationalProfilesEnabled:!!config.operationalProfilesEnabled,
    schemaDigest: row.schema_digest as string,
    recoveryDigest: RECOVERY_SCHEMA_DIGEST,
  };
}
function compatible(bundle: RecoveryBundle, options: Options) {
  const c = options.config,
    i = bundle.identity;
  if (
    bundle.revision !== options.revision ||
    i.recoveryDigest !== RECOVERY_SCHEMA_DIGEST ||
    i.propertyId !== c.propertyId ||
    i.clientId !== c.clientId ||
    i.mode !== pmsInstallationMode(c) ||
    i.origin !== c.origin ||
    i.controlOrigin !== c.controlOrigin ||
    i.operationsEnabled !== c.operationsEnabled ||
    i.commercialModulesEnabled !== !!c.commercialModulesEnabled ||
    i.commercialReportsEnabled !== !!c.commercialReportsEnabled ||
    i.dailyReportEnabled !== !!c.dailyReportEnabled ||
    i.housekeepingEnabled !== !!c.housekeepingEnabled ||
    i.maintenanceEnabled !== !!c.maintenanceEnabled ||
    i.operationalProfilesEnabled !== !!c.operationalProfilesEnabled ||
    i.propertyName !== c.propertyName
  )
    throw Error(
      "El respaldo corresponde a otro establecimiento, configuración o revisión. Se requiere su versión exacta; no se convierte ni repara la base.",
    );
}
async function writeArchive(path:string,key:Buffer,bundle:RecoveryBundle){
 return writeEncryptedArchive(path,key,MAGIC,Buffer.from(JSON.stringify(bundle)));
}
export async function readRecoveryArchive(options: Options) {
  assertOptions(options);
  const encrypted = await regularRead(options.archive, RECOVERY_LIMITS.archive);
  let bundle: RecoveryBundle;
  try {
    if (
      !encrypted.subarray(0, MAGIC.length).equals(MAGIC) ||
      encrypted.length < MAGIC.length + 28
    )
      throw Error();
    const decipher = createDecipheriv(
      "aes-256-gcm",
      options.key,
      encrypted.subarray(MAGIC.length, MAGIC.length + 12),
    );
    decipher.setAAD(MAGIC);
    decipher.setAuthTag(encrypted.subarray(-16));
    const plain = Buffer.concat([
      decipher.update(encrypted.subarray(MAGIC.length + 12, -16)),
      decipher.final(),
    ]);
    bundle = bundleSchema.parse(JSON.parse(plain.toString("utf8")));
    const database = Buffer.from(bundle.database.data, "base64");
    if (
      database.length > RECOVERY_LIMITS.database ||
      sha(database) !== bundle.database.digest
    )
      throw Error();
    const paths = new Set<string>();
    let total = 0;
    for (const file of bundle.files) {
      safePath(file.path);
      const data = Buffer.from(file.data, "base64");
      total += data.length;
      if (
        paths.has(file.path) ||
        data.length !== file.size ||
        sha(data) !== file.digest ||
        total > RECOVERY_LIMITS.filesTotal
      )
        throw Error();
      paths.add(file.path);
    }
  } catch {
    throw Error(
      "Respaldo inválido, alterado o clave incorrecta; no se modificó el destino.",
    );
  }
  compatible(bundle, options);
  return { bundle, archiveDigest: sha(encrypted) };
}

/** Online snapshot for the isolated profiles: declared files must stay stable
 * during pg_dump. Activation still requires an explicit, registered handoff. */
export async function backupOnline(options:Options){
 assertOptions(options);await directory(options.filesRoot);
 try{await lstat(options.archive);throw Error('Ya existe el respaldo de destino.');}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
 const pool=ownPool(options.config),c=await pool.connect();let scratch:string|undefined;
 try{
   await c.query('BEGIN');await c.query(`SELECT pg_advisory_xact_lock_shared(${RECOVERY_LOCK})`);
   const state=await recoveryState(c);if(state.state!=='ready')throw Error('La instalación está en recuperación; no se inicia un respaldo automático.');
   const ownIdentity=await identity(pool,options.config),files=await collectFiles(options.filesRoot);
   const sourceMajor=await serverMajor(pool),dumpMajor=await postgresMajor('pg_dump',options.pgBin);
   scratch=await mkdtemp(join(tmpdir(),'xenia-online-backup-'));const dump=join(scratch,'database.dump');
   await postgres('pg_dump',options.config.databaseUrl,['--format=custom','--no-owner','--no-acl','--no-password',
     '--exclude-table-data=public.sessions','--exclude-table-data=xenia_pms.login_requests',
     '--exclude-table-data=xenia_pms.recovery_state','--file='+dump],options.pgBin);
   if(JSON.stringify(files)!==JSON.stringify(await collectFiles(options.filesRoot)))throw Error('Los archivos cambiaron durante el respaldo; no se publicó una copia inconsistente.');
   const db=await regularRead(dump,RECOVERY_LIMITS.database);
   const bundle:RecoveryBundle={format:1,kind:'online',pointId:randomUUID(),runtimeId:state.runtime_id,revision:options.revision,
     createdAt:new Date().toISOString(),identity:ownIdentity,sessionFingerprint:sha(options.config.sessionSecret),files,
     database:{digest:sha(db),data:db.toString('base64'),serverMajor:sourceMajor,dumpMajor}};
   const archiveDigest=await writeArchive(options.archive,options.key,bundle);await c.query('COMMIT');
   return{pointId:bundle.pointId,archiveDigest,state:'ready' as const,kind:'online' as const,files:files.length};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();await pool.end();if(scratch)await rm(scratch,{recursive:true,force:true});}
}
export async function freezeSourceFromBackup(options:Options){
 const{bundle,archiveDigest}=await readRecoveryArchive(options),pool=ownPool(options.config),c=await pool.connect();
 try{
   await assertXeniaPmsBinding(c,options.config);await c.query('BEGIN');await c.query(`SELECT pg_advisory_xact_lock(${RECOVERY_LOCK})`);
   const s=await recoveryState(c);
   if(s.runtime_id!==bundle.runtimeId||s.state!=='ready'&&!(s.state==='frozen'&&s.point_id===bundle.pointId&&s.archive_digest===archiveDigest))
     throw Error('El respaldo no pertenece a la instancia activa de este PMS.');
   await c.query("UPDATE xenia_pms.recovery_state SET state='frozen',point_id=$1,archive_digest=$2,source_runtime_id=runtime_id,frozen_at=now() WHERE singleton",[bundle.pointId,archiveDigest]);
   await c.query('COMMIT');return{state:'frozen',pointId:bundle.pointId};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();await pool.end();}
}

/** Stops all SQL writers. The operator must also stop the process for external
 * file writers; this first profile has no writable uploads/integrations. */
export async function freezeAndBackup(options: Options) {
  assertOptions(options);
  await directory(options.filesRoot);
  // Fail on an existing output before freezing; never overwrite a prior backup.
  try {
    await lstat(options.archive);
    throw Error("Ya existe el respaldo de destino.");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const pool = ownPool(options.config),
    connection = await pool.connect();
  let scratch: string | undefined;
  try {
    const ownIdentity = await identity(pool, options.config);
    await connection.query("BEGIN");
    await connection.query(`SELECT pg_advisory_xact_lock(${RECOVERY_LOCK})`);
    const state = await recoveryState(connection);
    if (state.state !== "ready")
      throw Error(
        "La instalación ya está bloqueada. Usá su respaldo existente o cancelá el mantenimiento.",
      );
    const pointId = randomUUID();
    await connection.query(
      "UPDATE xenia_pms.recovery_state SET state='frozen',point_id=$1,frozen_at=now(),archive_digest=NULL,source_runtime_id=runtime_id WHERE singleton",
      [pointId],
    );
    await connection.query("COMMIT");
    const dumpMajor = await postgresMajor("pg_dump", options.pgBin),
      sourceMajor = await serverMajor(pool);
    scratch = await mkdtemp(join(tmpdir(), "xenia-recovery-"));
    const dump = join(scratch, "database.dump");
    await postgres(
      "pg_dump",
      options.config.databaseUrl,
      [
        "--format=custom",
        "--no-owner",
        "--no-acl",
        "--no-password",
        "--exclude-table-data=public.sessions",
        "--exclude-table-data=xenia_pms.login_requests",
        "--file=" + dump,
      ],
      options.pgBin,
    );
    const database = await regularRead(dump, RECOVERY_LIMITS.database);
    const bundle: RecoveryBundle = {
      format: 1,
      kind:'frozen',
      pointId,
      runtimeId: state.runtime_id,
      revision: options.revision,
      createdAt: new Date().toISOString(),
      identity: ownIdentity,
      sessionFingerprint: sha(options.config.sessionSecret),
      database: {
        digest: sha(database),
        data: database.toString("base64"),
        serverMajor: sourceMajor,
        dumpMajor,
      },
      files: await collectFiles(options.filesRoot),
    };
    const archiveDigest = await writeArchive(
      options.archive,
      options.key,
      bundle,
    );
    await connection.query(
      "UPDATE xenia_pms.recovery_state SET archive_digest=$1 WHERE singleton",
      [archiveDigest],
    );
    return {
      pointId,
      archiveDigest,
      state: "frozen" as const,
      files: bundle.files.length,
    };
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally {
    connection.release();
    await pool.end();
    if (scratch) await rm(scratch, { recursive: true, force: true });
  }
}

/** Register or cancel only from the still-fenced source and its old credential. */
export async function sourceRecovery(
  options: Options,
  action: "register" | "resume",
) {
  const { bundle, archiveDigest } = await readRecoveryArchive(options);
  const pool = ownPool(options.config),
    connection = await pool.connect();
  try {
    await assertXeniaPmsBinding(connection, options.config);
    await connection.query("BEGIN");
    await connection.query(`SELECT pg_advisory_xact_lock(${RECOVERY_LOCK})`);
    const state = await recoveryState(connection);
    if (
      state.state !== "frozen" ||
      state.runtime_id !== bundle.runtimeId ||
      state.point_id !== bundle.pointId ||
      (state.archive_digest && state.archive_digest !== archiveDigest)
    )
      throw Error(
        "El respaldo no corresponde al mantenimiento actual de esta base.",
      );
    await pmsControlRequest(
      options.config,
      options.revision,
      state.runtime_id,
      "/api/pms/recovery-point",
      {
        pointId: bundle.pointId,
        databaseId: bundle.identity.databaseId,
        sourceRuntimeId: bundle.runtimeId,
        archiveDigest,
        revision: bundle.revision,
        ...(action === "resume" ? { cancel: true } : {}),
      },
    );
    if (action === "resume")
      await connection.query(
        "UPDATE xenia_pms.recovery_state SET state='ready',point_id=NULL,archive_digest=NULL,source_runtime_id=NULL,frozen_at=NULL WHERE singleton",
      );
    else
      await connection.query(
        "UPDATE xenia_pms.recovery_state SET archive_digest=$1 WHERE singleton",
        [archiveDigest],
      );
    await connection.query("COMMIT");
    return { ok: true, state: action === "resume" ? "ready" : "frozen" };
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally {
    connection.release();
    await pool.end();
  }
}

/** Also works if the archive/key was lost. Only the active frozen source with
 * its original credential can cancel; a delayed register remains invalid. */
export async function cancelSourceRecovery(
  config: XeniaPmsConfig,
  revision: string,
) {
  revisionSchema.parse(revision);
  if (config.template !== "custom")
    throw Error("Esta recuperación requiere una instalación custom.");
  const pool = ownPool(config),
    connection = await pool.connect();
  try {
    await assertXeniaPmsBinding(connection, config);
    await connection.query("BEGIN");
    await connection.query(`SELECT pg_advisory_xact_lock(${RECOVERY_LOCK})`);
    const state = await recoveryState(connection);
    if (state.state !== "frozen" || !state.point_id)
      throw Error(
        "Esta base no es el origen de un mantenimiento pendiente de cancelación.",
      );
    const ownIdentity = await identity(pool, config);
    await pmsControlRequest(
      config,
      revision,
      state.runtime_id,
      "/api/pms/recovery-point",
      {
        pointId: state.point_id,
        databaseId: ownIdentity.databaseId,
        sourceRuntimeId: state.runtime_id,
        archiveDigest: state.archive_digest || "0".repeat(64),
        revision,
        cancel: true,
      },
    );
    await connection.query(
      "UPDATE xenia_pms.recovery_state SET state='ready',point_id=NULL,archive_digest=NULL,source_runtime_id=NULL,frozen_at=NULL WHERE singleton",
    );
    await connection.query("COMMIT");
    return { ok: true, state: "ready" };
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally {
    connection.release();
    await pool.end();
  }
}

export async function restoreRecovery(options: Options) {
  const { bundle, archiveDigest } = await readRecoveryArchive(options);
  if (sha(options.config.sessionSecret) === bundle.sessionFingerprint)
    throw Error("La recuperación requiere un SESSION_SECRET nuevo.");
  const pool = ownPool(options.config);
  let scratch: string | undefined;
  const lock = await pool.connect();
  try {
    await directory(options.filesRoot);
    if ((await readdir(options.filesRoot)).length)
      throw Error("La carpeta destino debe estar vacía y ser exclusiva.");
    // Hold an operator lock through restore; all tools of this version honor it.
    await lock.query("SELECT pg_advisory_lock(87934255)");
    const existing = (
      await pool.query(`SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' LIMIT 1`)
    ).rows;
    if (existing.length)
      throw Error(
        "La restauración requiere una base nueva y vacía; no se borró ni sobrescribió ningún dato.",
      );
    const restoreMajor = await postgresMajor("pg_restore", options.pgBin),
      targetMajor = await serverMajor(pool);
    if (
      restoreMajor < bundle.database.dumpMajor ||
      targetMajor <
        Math.max(
          bundle.database.serverMajor,
          bundle.database.dumpMajor,
          restoreMajor,
        )
    )
      throw Error(
        "La versión de PostgreSQL destino o pg_restore es demasiado antigua para este respaldo. El destino sigue vacío.",
      );
    scratch = await mkdtemp(join(tmpdir(), "xenia-recovery-"));
    const dump = join(scratch, "database.dump");
    await writeFile(dump, Buffer.from(bundle.database.data, "base64"), {
      mode: 0o600,
      flag: "wx",
    });
    await postgres(
      "pg_restore",
      options.config.databaseUrl,
      [
        "--no-password",
        "--no-owner",
        "--no-acl",
        "--exit-on-error",
        "--single-transaction",
        dump,
      ],
      options.pgBin,
    );
    const runtimeId = randomUUID();
    if(bundle.kind==='online'){
      if((await pool.query('SELECT 1 FROM xenia_pms.recovery_state LIMIT 1')).rows.length)throw Error('El respaldo online contiene una instancia inesperada.');
      await pool.query(`INSERT INTO xenia_pms.recovery_state(singleton,runtime_id,state,point_id,archive_digest,source_runtime_id,frozen_at)
        VALUES(true,$1,'restored',$2,$3,$4,now())`,[runtimeId,bundle.pointId,archiveDigest,bundle.runtimeId]);
    }
    const ownIdentity = await identity(pool, options.config),state = await recoveryState(pool);
    if (
      JSON.stringify(ownIdentity) !== JSON.stringify(bundle.identity) ||
      state.state !== (bundle.kind==='online'?'restored':'frozen') ||
      state.point_id !== bundle.pointId ||
      (bundle.kind==='online'?state.source_runtime_id!==bundle.runtimeId:state.runtime_id !== bundle.runtimeId)
    )
      throw Error(
        "La base restaurada no conserva la identidad y el bloqueo esperados. Sigue sin habilitarse.",
      );
    if (
      (
        await pool.query(
          "SELECT 1 FROM public.sessions UNION ALL SELECT 1 FROM xenia_pms.login_requests LIMIT 1",
        )
      ).rows.length
    )
      throw Error(
        "La copia incluye accesos transitorios inesperados. Sigue bloqueada.",
      );
    const directories = new Set<string>([resolve(options.filesRoot)]);
    for (const file of bundle.files) {
      const target = join(resolve(options.filesRoot), file.path);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      const handle = await open(target, "wx", 0o600);
      try {
        await handle.writeFile(Buffer.from(file.data, "base64"));
        await handle.sync();
      } finally {
        await handle.close();
      }
      let parent = dirname(target);
      while (parent.startsWith(resolve(options.filesRoot) + "/")) {
        directories.add(parent);
        parent = dirname(parent);
      }
    }
    // Persist file data and directory entries before declaring the restore
    // complete. A crash cannot leave an activated DB with unwritten files.
    for (const path of [...directories].sort((a, b) => b.length - a.length)) {
      const handle = await open(path, "r");
      try {
        await handle.sync();
      } finally {
        await handle.close();
      }
    }
    await pool.query(
      "UPDATE xenia_pms.recovery_state SET state='restored',runtime_id=$1,archive_digest=$2 WHERE singleton",
      [runtimeId, archiveDigest],
    );
    return {
      state: "restored" as const,
      pointId: bundle.pointId,
      runtimeId,
      files: bundle.files.length,
    };
  } finally {
    await lock.query("SELECT pg_advisory_unlock(87934255)");
    lock.release();
    await pool.end();
    if (scratch) await rm(scratch, { recursive: true, force: true });
  }
}

export async function activateRecovery(options: Options) {
  const { bundle, archiveDigest } = await readRecoveryArchive(options);
  const pool = ownPool(options.config),
    connection = await pool.connect();
  try {
    await assertXeniaPmsBinding(connection, options.config);
    await assertCommercialFollowupSnapshot(connection, options.config);
    const actualFiles = await collectFiles(options.filesRoot);
    if (JSON.stringify(actualFiles) !== JSON.stringify(bundle.files))
      throw Error(
        "Los archivos restaurados no coinciden con el respaldo. La copia sigue bloqueada.",
      );
    await connection.query("BEGIN");
    await connection.query(`SELECT pg_advisory_xact_lock(${RECOVERY_LOCK})`);
    const state = await recoveryState(connection);
    if (
      state.state !== "restored" ||
      state.point_id !== bundle.pointId ||
      state.archive_digest !== archiveDigest ||
      state.source_runtime_id !== bundle.runtimeId ||
      state.runtime_id === bundle.runtimeId
    )
      throw Error(
        "Esta base no corresponde a la copia restaurada pendiente de habilitación.",
      );
    await pmsControlRequest(
      options.config,
      options.revision,
      state.runtime_id,
      "/api/pms/ready",
      {
        databaseId: bundle.identity.databaseId,
        propertyId: options.config.propertyId,
        revision: options.revision,
        template: "custom",
        mode: pmsInstallationMode(options.config),
        operationsEnabled: options.config.operationsEnabled,
        runtimeId: state.runtime_id,
        recoveryPointId: bundle.pointId,
        archiveDigest,
      },
    );
    await connection.query(
      "UPDATE xenia_pms.recovery_state SET state='ready' WHERE singleton",
    );
    await connection.query("COMMIT");
    return { ok: true, state: "ready" };
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally {
    connection.release();
    await pool.end();
  }
}
