import express from "express";
import pg from "pg";
import { randomBytes, randomUUID } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import {
  beforeAll,
  afterAll,
  afterEach,
  describe,
  it,
  expect,
  vi,
} from "vitest";
import { HR_ACCESS } from "@shared/hr";
vi.mock("../permissions", () => ({
  hasPermission: (role: string, key: string) =>
    role === "full" ||
    (role === "read" && key === HR_ACCESS.view) ||
    (role === "backupOnly" &&
      [HR_ACCESS.view, HR_ACCESS.backup].includes(key as any)) ||
    (role === "globalNoConf" &&
      [HR_ACCESS.view, HR_ACCESS.backup, HR_ACCESS.global].includes(
        key as any,
      )),
}));
const connection = process.env.DATABASE_URL;
const enabled =
  !!connection &&
  process.env.ALLOW_DESTRUCTIVE_PG_TESTS === "true" &&
  ["localhost", "127.0.0.1"].includes(new URL(connection!).hostname);
describe.skipIf(!enabled)(
  "RRHH: respaldo cifrado y recuperación aislada",
  () => {
    let admin: pg.Pool,
      database: string,
      directory: string,
      server: Server,
      endpoint: string;
    let db: typeof import("../db"), backup: typeof import("../hr/backup");
    let key: Buffer, file: Buffer, employeeId: string;
    const owner = "hr-backup-fixture-user";
    const tables = [
      "vacation_accounts", "pay_scales", "employee_compensation",
      "clock_adjustments", "clock_events", "clock_identities", "clock_sources", "shifts", "contracts",
      "events",
      "submissions",
      "notes",
      "links",
      "scopes",
      "requirements",
      "employees",
    ];
    beforeAll(async () => {
      admin = new pg.Pool({ connectionString: connection });
      database = "hr_backup_" + randomUUID().replaceAll("-", "") + "_test";
      await admin.query(`CREATE DATABASE "${database}"`);
      const local = new URL(connection!);
      local.pathname = "/" + database;
      vi.stubEnv("DATABASE_URL", local.toString());
      directory = await mkdtemp(path.join(tmpdir(), "hr-backup-review-"));
      key = randomBytes(32);
      db = await import("../db");
      await db.pool.query(
        "CREATE TABLE system_users(id varchar PRIMARY KEY,username text NOT NULL,full_name text,is_active text,role text)",
      );
      await db.pool.query(
        "INSERT INTO system_users VALUES($1,'fixture-owner','Persona sintética','true','admin')",
        [owner],
      );
      await (await import("../hr/schema")).ensureHrSchema();
      backup = await import("../hr/backup");
      const app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        const role = req.header("x-fixture-role");
        Object.defineProperty(req, "isAuthenticated", { value: () => !!role });
        Object.defineProperty(req, "session", { value: {} });
        if (role)
          req.user = {
            id: owner,
            username: "fixture-owner",
            role,
            fullName: "Persona sintética",
            email: "fixture@example.invalid",
            department: null,
            phone: null,
            isActive: "true",
            totpEnabled: "false",
          };
        next();
      });
      (await import("../hr/routes")).registerHrRoutes(app);
      app.post("/api/operations/ping", (_req, res) => res.sendStatus(204));
      server = await new Promise<Server>((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
      });
      const addr = server.address();
      if (!addr || typeof addr === "string")
        throw new Error("Sin servidor local");
      endpoint = `http://127.0.0.1:${addr.port}`;
    }, 60000);
    afterEach(() => {
      vi.restoreAllMocks();
    });
    afterAll(async () => {
      if (server)
        await new Promise<void>((resolve, reject) =>
          server.close((e) => (e ? reject(e) : resolve())),
        );
      if (db) await db.pool.end();
      if (admin) {
        await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
        await admin.end();
      }
      if (directory) await rm(directory, { recursive: true, force: true });
      vi.unstubAllEnvs();
    });
    const call = (url: string, role = "full", method = "GET", body?: unknown) =>
      fetch(endpoint + url, {
        method,
        headers: { "Content-Type": "application/json", "x-fixture-role": role },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const configure = () => {
      vi.stubEnv("HR_BACKUP_DIRECTORY", directory);
      vi.stubEnv("HR_BACKUP_KEY", key.toString("base64"));
      vi.stubEnv("HR_BACKUP_STORAGE_DURABLE", "true");
    };
    async function run() {
      const before = new Set(await readdir(directory));
      await backup.runHrBackupNow();
      const added = (await readdir(directory)).filter(
        (n) => !before.has(n) && n.endsWith(".hrbackup"),
      );
      expect(added).toHaveLength(1);
      return {
        file: await readFile(path.join(directory, added[0])),
        filename: added[0],
      };
    }
    it("sin almacenamiento persistente bloquea sólo escrituras RRHH; conserva lectura y operación del PMS", async () => {
      vi.stubEnv("HR_BACKUP_DIRECTORY", "");
      vi.stubEnv("HR_BACKUP_KEY", "");
      vi.stubEnv("HR_BACKUP_STORAGE_DURABLE", "");
      expect((await call("/api/hr/backup-status", "read")).status).toBe(200);
      expect((await call("/api/hr/employees", "read")).status).toBe(200);
      expect((await call("/api/hr/employees", "full", "POST", {})).status).toBe(
        503,
      );
      expect(
        (await call("/api/operations/ping", "full", "POST", {})).status,
      ).toBe(204);
      expect(
        (await call("/api/hr/backup/run", "read", "POST", {})).status,
      ).toBe(403);
      expect(
        (await call("/api/hr/backup/run", "backupOnly", "POST", {})).status,
      ).toBe(403);
      expect(
        (await call("/api/hr/backup/run", "globalNoConf", "POST", {})).status,
      ).toBe(403);
      configure();
      vi.stubEnv(
        "HR_BACKUP_DIRECTORY",
        path.resolve("dist/public/rrhh-backups"),
      );
      expect(backup.hrBackupStatus().configured).toBe(false);
      configure();
      vi.stubEnv("HR_BACKUP_STORAGE_DURABLE", "false");
      expect(backup.hrBackupStatus().configured).toBe(false);
    });
    it("habilita sólo después de guardar un archivo cifrado y probar su restauración", async () => {
      configure();
      expect(backup.hrBackupStatus().ready).toBe(false);
      const response = await call("/api/hr/backup/run", "full", "POST", {});
      expect(response.status).toBe(200);
      expect(backup.hrBackupStatus().ready).toBe(true);
      const status = await (await call("/api/hr/backup-status", "read")).json();
      expect(JSON.stringify(status)).not.toContain(directory);
      expect(JSON.stringify(status)).not.toContain(key.toString("base64"));
      const person = await call("/api/hr/employees", "full", "POST", {
        fileNumber: "BACKUP-1",
        firstName: "Persona",
        lastName: "Sintética",
        sector: "Spa",
        effectiveOn: "2025-01-01",
        privateData: {
          dni: "48285326",
          address: "Domicilio de prueba reservado",
        },
      });
      expect(person.status).toBe(201);
      employeeId = (await person.json()).id;
      expect(
        (
          await call(`/api/hr/employees/${employeeId}/notes`, "full", "POST", {
            type: "Certificado",
            kind: "anotacion",
            startOn: "2025-01-01",
            description: "Seguimiento médico sintético reservado",
            responsibleId: owner,
          })
        ).status,
      ).toBe(201);
      expect(
        (
          await call("/api/hr/requirements", "full", "POST", {
            name: "Requisito reservado",
            confidential: true,
          })
        ).status,
      ).toBe(201);
      const requirements = await (await call("/api/hr/requirements")).json();
      expect(
        (
          await call(
            `/api/hr/employees/${employeeId}/submissions/${requirements[0].id}`,
            "full",
            "POST",
            { presentedOn: "2025-01-01", reference: "Presentación sintética" },
          )
        ).status,
      ).toBe(201);
      expect(
        (
          await call(`/api/hr/employees/${employeeId}/link`, "full", "PUT", {
            kind: "usuario",
            targetId: owner,
          })
        ).status,
      ).toBe(204);
      expect(
        (
          await call("/api/hr/scopes", "full", "PUT", {
            userId: owner,
            sectors: ["Spa"],
            employeeIds: [employeeId],
          })
        ).status,
      ).toBe(204);
      const result = await run();
      file = result.file;
      expect(file.toString()).not.toMatch(
        /Domicilio de prueba|Seguimiento médico|48285326/,
      );
      expect(
        (await stat(path.join(directory, result.filename))).mode & 0o777,
      ).toBe(0o600);
      expect((await stat(directory)).mode & 0o777).toBe(0o700);
      const payload = backup.decryptHrBackup(file, key);
      expect(payload.snapshot.tables).toHaveLength(19);
      expect(payload.snapshot.tables.filter(t => ["employees","requirements","scopes","links","notes","submissions","events"].includes(t.name)).every((t) => t.rows.length > 0)).toBe(
        true,
      );
      expect(
        backup
          .encryptHrBackup(payload, key)
          .equals(backup.encryptHrBackup(payload, key)),
      ).toBe(false);
      const { readBackupSnapshot, renderBackupSql } =
        await import("../backupSql");
      const client = await db.pool.connect();
      try {
        const general = renderBackupSql(await readBackupSnapshot(client));
        expect(general).toContain("fixture-owner");
        expect(general).not.toMatch(
          /hr_private|Seguimiento médico|Domicilio de prueba/,
        );
      } finally {
        client.release();
      }
    });
    it("la prueba de restauración conserva datos vivos y no deja esquemas temporales", async () => {
      const before = (await db.pool.query("SELECT * FROM hr_private.employees"))
        .rows;
      expect((await backup.verifyHrBackup(file, key)).tables).toBe(19);
      expect(
        (await db.pool.query("SELECT * FROM hr_private.employees")).rows,
      ).toEqual(before);
      expect(
        (
          await db.pool.query(
            "SELECT nspname FROM pg_namespace WHERE nspname LIKE 'hr_restore_check_%'",
          )
        ).rows,
      ).toEqual([]);
    });
    it("rechaza corrupción, otra clave y estructura incompleta sin cambiar RRHH", async () => {
      const broken = JSON.parse(file.toString());
      broken.tag = Buffer.alloc(16).toString("base64");
      expect(() =>
        backup.decryptHrBackup(Buffer.from(JSON.stringify(broken)), key),
      ).toThrow();
      expect(() => backup.decryptHrBackup(file, randomBytes(32))).toThrow();
      const payload = backup.decryptHrBackup(file, key);
      payload.snapshot.tables.pop();
      expect(() => backup.encryptHrBackup(payload, key)).toThrow();
      expect(
        (await db.pool.query("SELECT id FROM hr_private.employees")).rows,
      ).toEqual([{ id: employeeId }]);
    });
    it("la recuperación real rechaza destinos con legajos y cuentas del PMS incompatibles", async () => {
      await expect(
        backup.restoreHrBackupIntoEmptySchema(file, key),
      ).rejects.toThrow("vacío");
      await db.pool.query(
        `TRUNCATE ${tables.map((t) => 'hr_private."' + t + '"').join(",")} RESTART IDENTITY CASCADE`,
      );
      await db.pool.query(
        "UPDATE system_users SET username='otro-usuario' WHERE id=$1",
        [owner],
      );
      await expect(
        backup.restoreHrBackupIntoEmptySchema(file, key),
      ).rejects.toThrow("cuentas");
      expect(
        (await db.pool.query("SELECT id FROM hr_private.employees")).rows,
      ).toHaveLength(0);
      await db.pool.query(
        "UPDATE system_users SET username='fixture-owner' WHERE id=$1",
        [owner],
      );
    });
    it("recupera exactamente las dieciséis tablas en un destino vacío y conserva las cuentas", async () => {
      await backup.restoreHrBackupIntoEmptySchema(file, key);
      const recovered = await (
        await call("/api/hr/employees/" + employeeId)
      ).json();
      expect(recovered.privateData.dni).toBe("48285326");
      expect(recovered.notes).toHaveLength(1);
      expect(recovered.links).toHaveLength(1);
      expect(recovered.documents[0].history).toHaveLength(1);
      expect(
        (
          await db.pool.query("SELECT username FROM system_users WHERE id=$1", [
            owner,
          ])
        ).rows,
      ).toEqual([{ username: "fixture-owner" }]);
      const event = await db.pool.query(
        "INSERT INTO hr_private.events(actor_id,action) VALUES($1,'Prueba posterior') RETURNING id",
        [owner],
      );
      const ids = backup
        .decryptHrBackup(file, key)
        .snapshot.tables.find((t) => t.name === "events")!
        .rows.map((r) => BigInt(r.id!));
      expect(
        BigInt(event.rows[0].id) > ids.reduce((a, b) => (a > b ? a : b), 0n),
      ).toBe(true);
    });
    it("si falla el almacenamiento o vence la copia, RRHH vuelve a consulta y el PMS continúa", async () => {
      const publicTarget = path.resolve(
        "dist/public/hr-backup-fixture-" + randomUUID(),
      );
      const alias = path.join(directory, "alias-publico");
      await mkdir(publicTarget, { recursive: true });
      try {
        await symlink(publicTarget, alias, "dir");
        vi.stubEnv("HR_BACKUP_DIRECTORY", alias);
        await expect(backup.runHrBackupNow()).rejects.toThrow(
          "respaldo privado",
        );
        expect(await readdir(publicTarget)).toEqual([]);
      } finally {
        await rm(alias, { force: true });
        await rm(publicTarget, { recursive: true, force: true });
      }
      const bad = path.join(directory, "no-es-directorio");
      await writeFile(bad, "fixture");
      vi.stubEnv("HR_BACKUP_DIRECTORY", bad);
      await expect(backup.runHrBackupNow()).rejects.toThrow("respaldo privado");
      expect(backup.hrBackupStatus().ready).toBe(false);
      expect((await call("/api/hr/employees", "full", "POST", {})).status).toBe(
        503,
      );
      expect(
        (await call("/api/operations/ping", "full", "POST", {})).status,
      ).toBe(204);
      configure();
      await run();
      expect(backup.hrBackupStatus().ready).toBe(true);
      const now = Date.now();
      vi.spyOn(Date, "now").mockReturnValue(now + 37 * 60 * 60 * 1000);
      expect(backup.hrBackupStatus().ready).toBe(false);
      expect((await call("/api/hr/employees", "full", "POST", {})).status).toBe(
        503,
      );
    });
  },
);
