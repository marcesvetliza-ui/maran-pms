import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import {
  chmod,
  mkdir,
  open,
  readFile,
  realpath,
  rename,
  unlink,
} from "node:fs/promises";
import path from "node:path";
import type { PoolClient } from "pg";
import { z } from "zod";
import { pool } from "../db";
import {
  readAttachmentObject,
  writeAttachmentObject,
} from "./attachment-backup";
import { attachmentHash } from "./attachment-content";
import {
  quoteBackupIdentifier as quote,
  renderBackupSql,
  type BackupSnapshot,
} from "../backupSql";

const columns = {
  employees: [
    "id",
    "file_number",
    "identity_number",
    "cuil",
    "sector",
    "data",
    "private_data",
    "effective_on",
    "ended_on",
    "version",
    "updated_at",
  ],
  requirements: ["id", "data", "confidential", "active"],
  scopes: ["user_id", "sectors", "employee_ids"],
  links: ["employee_id", "kind", "target_id"],
  notes: [
    "id",
    "employee_id",
    "data",
    "confidential",
    "state",
    "review_on",
    "created_at",
  ],
  submissions: [
    "id",
    "employee_id",
    "requirement_id",
    "data",
    "presented_on",
    "expires_on",
    "created_at",
  ],
  events: [
    "id",
    "employee_id",
    "actor_id",
    "action",
    "subject_id",
    "effective_on",
    "confidential",
    "data",
    "created_at",
  ],
  contracts: ["id", "employee_id", "data", "version", "active", "created_at"],
  shifts: [
    "id",
    "employee_id",
    "starts_at",
    "ends_at",
    "note",
    "cancelled",
    "created_at",
  ],
  clock_sources: [
    "id",
    "name",
    "token_hash",
    "active",
    "last_received_at",
    "created_at",
  ],
  clock_identities: ["source_id", "external_code", "employee_id"],
  clock_events: [
    "id",
    "source_id",
    "employee_id",
    "external_id",
    "external_code",
    "occurred_at",
    "direction",
    "received_at",
  ],
  clock_adjustments: [
    "id",
    "employee_id",
    "target_id",
    "occurred_at",
    "direction",
    "reason",
    "state",
    "actor_id",
    "decided_by",
    "created_at",
  ],
  vacation_accounts: ["id", "employee_id", "period", "data", "version"],
  pay_scales: ["id", "effective_on", "data", "version"],
  employee_compensation: [
    "id",
    "employee_id",
    "effective_on",
    "data",
    "version",
  ],
  monthly_checks: [
    "id",
    "employee_id",
    "period",
    "source_hash",
    "data",
    "version",
    "reviewed_by",
    "updated_at",
  ],
  monthly_reports: [
    "id",
    "period",
    "revision",
    "request_id",
    "payload_hash",
    "fingerprint",
    "data",
    "created_by",
    "created_at",
  ],
  monthly_dispatches: ["report_id", "actor_id", "sent_at", "note"],
  attachments: [
    "id",
    "employee_id",
    "submission_id",
    "note_id",
    "name",
    "content_type",
    "byte_size",
    "sha256",
    "confidential",
    "created_by",
    "created_at",
    "request_id",
    "request_hash",
    "retired_at",
    "retired_by",
    "retire_reason",
  ],
  attachment_contents: ["attachment_id", "content"],
} as const;
const names = Object.keys(columns) as Array<keyof typeof columns>;
const legacyNames = names.slice(0, 7);
const versionTwoNames = names.slice(0, 13);
const versionThreeNames = names.slice(0, 16);
const versionFourNames = names.slice(0, 19);
const relations = [
  ["vacation_accounts", "employee_id", "employees"],
  ["employee_compensation", "employee_id", "employees"],
  ["contracts", "employee_id", "employees"],
  ["shifts", "employee_id", "employees"],
  ["clock_identities", "source_id", "clock_sources"],
  ["clock_identities", "employee_id", "employees"],
  ["clock_events", "source_id", "clock_sources"],
  ["clock_events", "employee_id", "employees"],
  ["clock_adjustments", "employee_id", "employees"],
  ["clock_adjustments", "target_id", "clock_events"],
  ["links", "employee_id", "employees"],
  ["notes", "employee_id", "employees"],
  ["submissions", "employee_id", "employees"],
  ["submissions", "requirement_id", "requirements"],
  ["events", "employee_id", "employees"],
  ["monthly_checks", "employee_id", "employees"],
  ["monthly_dispatches", "report_id", "monthly_reports"],
  ["attachments", "employee_id", "employees"],
  ["attachments", "submission_id", "submissions"],
  ["attachments", "note_id", "notes"],
  ["attachment_contents", "attachment_id", "attachments"],
] as const;
const rowSchema = z.record(z.string().nullable());
const payloadSchema = z
  .object({
    format: z.literal("maran-hr"),
    version: z.union([
      z.literal(1),
      z.literal(2),
      z.literal(3),
      z.literal(4),
      z.literal(5),
    ]),
    createdAt: z.string().datetime(),
    users: z.array(
      z.object({ id: z.string(), username: z.string().nullable() }).strict(),
    ),
    snapshot: z
      .object({
        tables: z.array(
          z
            .object({
              name: z.enum(
                names as [keyof typeof columns, ...Array<keyof typeof columns>],
              ),
              columns: z.array(z.string()),
              rows: z.array(rowSchema),
            })
            .strict(),
        ),
        sequences: z
          .array(
            z
              .object({
                name: z.literal("events_id_seq"),
                value: z.string().regex(/^\d+$/),
                called: z.boolean(),
              })
              .strict(),
          )
          .length(1),
        foreignKeys: z.array(
          z
            .object({
              table: z.string(),
              parent: z.string(),
              name: z.string(),
              definition: z.string(),
            })
            .strict(),
        ),
      })
      .strict(),
  })
  .strict();
type Payload = z.infer<typeof payloadSchema>;
const envelopeSchema = z
  .object({
    format: z.literal("maran-hr-encrypted"),
    version: z.literal(1),
    iv: z.string(),
    tag: z.string(),
    data: z.string(),
  })
  .strict();
const aad = Buffer.from("maran-hr-encrypted:v1");
const maxFileSize = 32 * 1024 * 1024;
const maxAge = 36 * 60 * 60 * 1000;
export type HrBackupStatus = {
  configured: boolean;
  ready: boolean;
  running: boolean;
  lastVerifiedAt: string | null;
  message: string;
};
let lastSuccess: number | null = null;
let lastError = false;
let activeConfig = "";
let running: Promise<HrBackupStatus> | null = null;
let scheduler: ReturnType<typeof setInterval> | undefined;
const publicRoots = ["dist/public", "client/public", "public"].map((folder) =>
  path.resolve(folder),
);
function isPublicDirectory(directory: string, roots = publicRoots) {
  return roots.some((root) => {
    const relative = path.relative(root, directory);
    return (
      relative === "" ||
      (relative !== ".." &&
        !relative.startsWith(".." + path.sep) &&
        !path.isAbsolute(relative))
    );
  });
}

function configuration() {
  const directory = process.env.HR_BACKUP_DIRECTORY ?? "";
  const encoded = process.env.HR_BACKUP_KEY ?? "";
  const key = Buffer.from(encoded, "base64");
  if (
    !path.isAbsolute(directory) ||
    directory === "/" ||
    isPublicDirectory(directory) ||
    process.env.HR_BACKUP_STORAGE_DURABLE !== "true" ||
    !/^[A-Za-z0-9+/]{43}=$/.test(encoded) ||
    key.length !== 32
  )
    return null;
  return {
    directory,
    key,
    identity: createHash("sha256").update(directory).update(key).digest("hex"),
  };
}

export function hrBackupStatus(): HrBackupStatus {
  const config = configuration();
  const current = !!config && activeConfig === config.identity;
  const verified = current ? lastSuccess : null;
  const ready = !!verified && Date.now() - verified <= maxAge && !lastError;
  return {
    configured: !!config,
    ready,
    running: !!running,
    lastVerifiedAt: verified ? new Date(verified).toISOString() : null,
    message: ready
      ? "Respaldo privado cifrado y restauración verificados."
      : !config
        ? "RRHH está en modo consulta hasta configurar su respaldo privado en almacenamiento persistente."
        : "RRHH está en modo consulta hasta completar o actualizar la verificación de su respaldo privado.",
  };
}

function validatePayload(raw: unknown): Payload {
  const payload = payloadSchema.parse(raw);
  const snapshot = payload.snapshot;
  const expectedNames =
    payload.version === 1
      ? legacyNames
      : payload.version === 2
        ? versionTwoNames
        : payload.version === 3
          ? versionThreeNames
          : payload.version === 4
            ? versionFourNames
            : names;
  if (
    new Set(snapshot.tables.map((t) => t.name)).size !== expectedNames.length ||
    snapshot.tables.length !== expectedNames.length
  )
    throw new Error("Respaldo de RRHH incompleto");
  for (const table of snapshot.tables) {
    if (!expectedNames.includes(table.name))
      throw new Error("Versión de respaldo incompatible");
    if (
      JSON.stringify(table.columns) !== JSON.stringify(columns[table.name]) ||
      table.rows.some(
        (row) =>
          Object.keys(row).length !== table.columns.length ||
          table.columns.some((column) => !(column in row)),
      )
    )
      throw new Error("Estructura de respaldo incompatible");
  }
  const contents = snapshot.tables.find(
    (t) => t.name === "attachment_contents",
  );
  const metadata = snapshot.tables.find((t) => t.name === "attachments");
  if (contents && metadata) {
    const byId = new Map(metadata.rows.map((r) => [r.id, r]));
    if (
      contents.rows.length !== metadata.rows.length ||
      new Set(contents.rows.map((r) => r.attachment_id)).size !==
        contents.rows.length ||
      contents.rows.some(
        (r) =>
          !r.content ||
          !/^@hrblob:[a-f0-9]{64}$/.test(r.content) ||
          byId.get(r.attachment_id)?.sha256 !== r.content.slice(8),
      )
    )
      throw new Error("Respaldo de adjuntos incompleto");
  }
  // Never execute SQL definitions supplied by a backup file.
  snapshot.foreignKeys = relations
    .filter(([table]) => expectedNames.includes(table))
    .map(([table, column, parent]) => ({
      table,
      parent,
      name: `${table}_${column}_fkey`,
      definition: "",
    }));
  if (Date.parse(payload.createdAt) > Date.now() + 60_000)
    throw new Error("Fecha de respaldo inválida");
  return payload;
}

export function encryptHrBackup(raw: unknown, key: Buffer) {
  const payload = validatePayload(raw);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad);
  const encrypted = Buffer.concat([
    cipher.update(gzipSync(Buffer.from(JSON.stringify(payload)))),
    cipher.final(),
  ]);
  const result = Buffer.from(
    JSON.stringify({
      format: "maran-hr-encrypted",
      version: 1,
      iv: iv.toString("base64"),
      tag: cipher.getAuthTag().toString("base64"),
      data: encrypted.toString("base64"),
    }),
  );
  if (result.length > maxFileSize)
    throw new Error("El respaldo excede el tamaño permitido");
  return result;
}

export function decryptHrBackup(file: Buffer, key: Buffer): Payload {
  if (file.length > maxFileSize)
    throw new Error("El respaldo excede el tamaño permitido");
  try {
    const input = envelopeSchema.parse(JSON.parse(file.toString("utf8")));
    const iv = Buffer.from(input.iv, "base64"),
      tag = Buffer.from(input.tag, "base64");
    if (iv.length !== 12 || tag.length !== 16) throw new Error();
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([
      decipher.update(Buffer.from(input.data, "base64")),
      decipher.final(),
    ]);
    return validatePayload(
      JSON.parse(
        gunzipSync(plain, { maxOutputLength: 128 * 1024 * 1024 }).toString(
          "utf8",
        ),
      ),
    );
  } catch {
    throw new Error(
      "No se pudo verificar el respaldo de RRHH: archivo, clave o versión incorrectos",
    );
  }
}

async function capture(
  client: PoolClient,
  config: NonNullable<ReturnType<typeof configuration>>,
): Promise<Payload> {
  const actual = (
    await client.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema='hr_private' AND table_type='BASE TABLE' ORDER BY table_name",
    )
  ).rows.map((row) => row.table_name);
  if (JSON.stringify(actual) !== JSON.stringify([...names].sort()))
    throw new Error("Esquema de RRHH no compatible con el respaldo");
  const tables: BackupSnapshot["tables"] = [];
  for (const name of names) {
    const expected = [...columns[name]];
    const stored = (
      await client.query(
        "SELECT column_name FROM information_schema.columns WHERE table_schema='hr_private' AND table_name=$1 ORDER BY ordinal_position",
        [name],
      )
    ).rows.map((row) => row.column_name);
    if (JSON.stringify(stored) !== JSON.stringify(expected))
      throw new Error("Esquema de RRHH no compatible con el respaldo");
    if (name === "attachment_contents") {
      const ids = (
        await client.query(
          "SELECT attachment_id::text AS id FROM hr_private.attachment_contents ORDER BY attachment_id",
        )
      ).rows;
      const rows = [];
      for (const { id } of ids) {
        const { content } = (
          await client.query(
            "SELECT content FROM hr_private.attachment_contents WHERE attachment_id=$1",
            [id],
          )
        ).rows[0];
        const hash = await writeAttachmentObject(
          config.directory,
          config.key,
          content,
        );
        rows.push({ attachment_id: id, content: "@hrblob:" + hash });
      }
      tables.push({ name, columns: expected, rows });
      continue;
    }
    const rows = (
      await client.query(
        `SELECT ${expected.map((column) => `${quote(column)}::text AS ${quote(column)}`).join(",")} FROM hr_private.${quote(name)}`,
      )
    ).rows;
    tables.push({ name, columns: expected, rows });
  }
  const ids = (
    await client.query(
      "SELECT user_id AS id FROM hr_private.scopes UNION SELECT target_id AS id FROM hr_private.links WHERE kind='usuario' UNION SELECT actor_id AS id FROM hr_private.events UNION SELECT actor_id AS id FROM hr_private.clock_adjustments UNION SELECT decided_by AS id FROM hr_private.clock_adjustments WHERE decided_by IS NOT NULL UNION SELECT data->>'responsibleId' AS id FROM hr_private.employees WHERE data->>'responsibleId' IS NOT NULL UNION SELECT data->>'responsibleId' AS id FROM hr_private.notes WHERE data->>'responsibleId' IS NOT NULL UNION SELECT reviewed_by AS id FROM hr_private.monthly_checks UNION SELECT created_by AS id FROM hr_private.monthly_reports UNION SELECT actor_id AS id FROM hr_private.monthly_dispatches UNION SELECT created_by AS id FROM hr_private.attachments UNION SELECT retired_by AS id FROM hr_private.attachments WHERE retired_by IS NOT NULL",
    )
  ).rows.map((row) => String(row.id));
  const users = ids.length
    ? (
        await client.query(
          "SELECT id,username FROM system_users WHERE id=ANY($1::varchar[])",
          [ids],
        )
      ).rows
    : [];
  const payload = {
    format: "maran-hr",
    version: 5,
    createdAt: new Date().toISOString(),
    users: ids.map((id) => ({
      id,
      username: users.find((user) => user.id === id)?.username ?? null,
    })),
    snapshot: {
      tables,
      foreignKeys: [],
      sequences: (
        await client.query(
          "SELECT 'events_id_seq' AS name,last_value::text AS value,is_called AS called FROM hr_private.events_id_seq",
        )
      ).rows,
    },
  };
  return validatePayload(payload);
}

function normalized(rows: Record<string, string | null>[], fields: string[]) {
  return rows
    .map((row) => JSON.stringify(fields.map((column) => row[column])))
    .sort();
}
async function compare(client: PoolClient, payload: Payload, schema: string) {
  for (const table of payload.snapshot.tables) {
    if (table.name === "attachment_contents") {
      const count = (
        await client.query(
          `SELECT count(*)::int AS n FROM ${quote(schema)}.attachment_contents`,
        )
      ).rows[0].n;
      if (count !== table.rows.length)
        throw Error("Respaldo de adjuntos incompleto");
      for (const row of table.rows) {
        const actual = (
          await client.query(
            `SELECT content FROM ${quote(schema)}.attachment_contents WHERE attachment_id=$1`,
            [row.attachment_id],
          )
        ).rows[0];
        if (!actual || attachmentHash(actual.content) !== row.content?.slice(8))
          throw Error("La restauración del adjunto no coincide");
      }
      continue;
    }
    const actual = (
      await client.query(
        `SELECT ${table.columns.map((column) => `${quote(column)}::text AS ${quote(column)}`).join(",")} FROM ${quote(schema)}.${quote(table.name)}`,
      )
    ).rows;
    if (
      JSON.stringify(normalized(actual, table.columns)) !==
      JSON.stringify(normalized(table.rows, table.columns))
    )
      throw new Error("La restauración de RRHH no coincide con el respaldo");
  }
}

/** Restores into a transaction-owned disposable schema; never writes live HR or public tables. */
function metadataSnapshot(payload: Payload) {
  return {
    ...payload.snapshot,
    tables: payload.snapshot.tables.map((t) =>
      t.name === "attachment_contents" ? { ...t, rows: [] } : t,
    ),
  };
}
async function restoreAttachmentObjects(
  client: PoolClient,
  payload: Payload,
  schema: string,
  key: Buffer,
  directory?: string,
) {
  const table = payload.snapshot.tables.find(
    (t) => t.name === "attachment_contents",
  );
  for (const row of table?.rows ?? []) {
    if (!directory)
      throw Error("Falta la carpeta de objetos del respaldo privado");
    const bytes = await readAttachmentObject(
      directory,
      key,
      row.content!.slice(8),
    );
    const metadata = payload.snapshot.tables
      .find((t) => t.name === "attachments")!
      .rows.find((r) => r.id === row.attachment_id)!;
    if (String(bytes.length) !== metadata.byte_size)
      throw Error("Tamaño de adjunto incompatible");
    await client.query(
      `INSERT INTO ${quote(schema)}.attachment_contents(attachment_id,content) VALUES($1,$2)`,
      [row.attachment_id, bytes],
    );
  }
}
export async function verifyHrBackup(
  file: Buffer,
  key: Buffer,
  directory = configuration()?.directory,
) {
  const payload = decryptHrBackup(file, key);
  const client = await pool.connect();
  const schema = "hr_restore_check_" + randomUUID().replaceAll("-", "");
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL TIME ZONE 'UTC'");
    await client.query(`CREATE SCHEMA ${quote(schema)}`);
    await client.query(`REVOKE ALL ON SCHEMA ${quote(schema)} FROM PUBLIC`);
    for (const name of names)
      await client.query(
        `CREATE TABLE ${quote(schema)}.${quote(name)} (LIKE hr_private.${quote(name)} INCLUDING ALL)`,
      );
    for (const [table, column, parent] of relations)
      await client.query(
        `ALTER TABLE ${quote(schema)}.${quote(table)} ADD FOREIGN KEY (${quote(column)}) REFERENCES ${quote(schema)}.${quote(parent)}(id)`,
      );
    await client.query(
      renderBackupSql(metadataSnapshot(payload), schema, false, true),
    );
    await restoreAttachmentObjects(client, payload, schema, key, directory);
    await compare(client, payload, schema);
    return {
      tables: payload.snapshot.tables.length,
      rows: payload.snapshot.tables.reduce((sum, t) => sum + t.rows.length, 0),
      createdAt: payload.createdAt,
    };
  } finally {
    try {
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
  }
}

/** Disaster recovery only: target HR schema must be empty and PMS identities restored first. */
export async function restoreHrBackupIntoEmptySchema(
  file: Buffer,
  key: Buffer,
  directory = configuration()?.directory,
) {
  const payload = decryptHrBackup(file, key);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL TIME ZONE 'UTC'");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('hr-private-restore'))",
    );
    await client.query(
      `LOCK TABLE ${names.map((name) => `hr_private.${quote(name)}`).join(",")} IN EXCLUSIVE MODE`,
    );
    for (const name of names)
      if (
        (await client.query(`SELECT 1 FROM hr_private.${quote(name)} LIMIT 1`))
          .rows.length
      )
        throw new Error("La recuperación exige un esquema de RRHH vacío");
    for (const reference of payload.users) {
      const user = (
        await client.query("SELECT username FROM system_users WHERE id=$1", [
          reference.id,
        ])
      ).rows[0];
      if ((user?.username ?? null) !== reference.username)
        throw new Error(
          "Primero restaurá o conciliá las cuentas del PMS vinculadas al respaldo",
        );
    }
    await client.query(
      renderBackupSql(metadataSnapshot(payload), "hr_private", false, false),
    );
    await restoreAttachmentObjects(
      client,
      payload,
      "hr_private",
      key,
      directory,
    );
    await compare(client, payload, "hr_private");
    for (const sequence of payload.snapshot.sequences)
      await client.query(
        "SELECT setval('hr_private.events_id_seq'::regclass,$1::bigint,$2::boolean)",
        [sequence.value, sequence.called],
      );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export function runHrBackupNow(): Promise<HrBackupStatus> {
  if (running) return running;
  running = (async () => {
    const config = configuration();
    if (!config)
      throw new Error("Configurá el respaldo privado persistente de RRHH");
    if (activeConfig !== config.identity) {
      activeConfig = config.identity;
      lastSuccess = null;
    }
    let temporary: string | undefined;
    try {
      await mkdir(config.directory, { recursive: true, mode: 0o700 });
      const roots = await Promise.all(
        publicRoots.map((root) => realpath(root).catch(() => root)),
      );
      if (isPublicDirectory(await realpath(config.directory), roots))
        throw Error("El respaldo requiere almacenamiento privado");
      await chmod(config.directory, 0o700);
      const client = await pool.connect();
      let payload: Payload;
      try {
        await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
        await client.query("SET LOCAL TIME ZONE 'UTC'");
        payload = await capture(client, config);
      } finally {
        try {
          await client.query("ROLLBACK");
        } finally {
          client.release();
        }
      }
      const file = encryptHrBackup(payload, config.key);
      await verifyHrBackup(file, config.key, config.directory);
      await mkdir(config.directory, { recursive: true, mode: 0o700 });
      const resolvedPublicRoots = await Promise.all(
        publicRoots.map((root) => realpath(root).catch(() => root)),
      );
      if (
        isPublicDirectory(await realpath(config.directory), resolvedPublicRoots)
      )
        throw new Error("El respaldo requiere almacenamiento privado");
      await chmod(config.directory, 0o700);
      const filename = `rrhh-${new Date().toISOString().replaceAll(":", "-")}-${randomUUID()}.hrbackup`;
      temporary = path.join(config.directory, "." + filename + ".tmp");
      const handle = await open(temporary, "wx", 0o600);
      try {
        await handle.writeFile(file);
        await handle.sync();
      } finally {
        await handle.close();
      }
      if (!file.equals(await readFile(temporary)))
        throw new Error("No se pudo verificar el archivo guardado");
      await rename(temporary, path.join(config.directory, filename));
      temporary = undefined;
      const directory = await open(config.directory, "r");
      try {
        await directory.sync();
      } finally {
        await directory.close();
      }
      lastSuccess = Date.now();
      lastError = false;
      return hrBackupStatus();
    } catch {
      lastError = true;
      throw new Error(
        "No se pudo guardar y verificar el respaldo privado de RRHH",
      );
    } finally {
      if (temporary) await unlink(temporary).catch(() => {});
    }
  })().finally(() => {
    running = null;
  });
  return running;
}

export function setupHrBackupScheduler() {
  if (scheduler) return () => {};
  const check = () => {
    if (!configuration() || running) return;
    if (
      !hrBackupStatus().ready ||
      !lastSuccess ||
      Date.now() - lastSuccess >= 24 * 60 * 60 * 1000
    ) {
      void runHrBackupNow().catch(() =>
        console.warn(
          "[rrhh-backup] No se pudo verificar el respaldo privado; RRHH permanece en modo consulta.",
        ),
      );
    }
  };
  check();
  scheduler = setInterval(check, 15 * 60 * 1000);
  scheduler.unref();
  return () => {
    if (scheduler) clearInterval(scheduler);
    scheduler = undefined;
  };
}
