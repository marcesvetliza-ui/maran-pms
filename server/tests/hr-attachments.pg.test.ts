import express from "express";
import pg from "pg";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  rename,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import { HR_ACCESS } from "@shared/hr";
vi.mock("../permissions", () => ({
  hasPermission: (role: string, key: string) =>
    role === "full" ||
    (role === "general" &&
      [HR_ACCESS.view, HR_ACCESS.global, HR_ACCESS.edit].includes(
        key as any,
      )) ||
    (role === "read" &&
      [HR_ACCESS.view, HR_ACCESS.global].includes(key as any)) ||
    (role === "limited" &&
      [HR_ACCESS.view, HR_ACCESS.edit].includes(key as any)),
}));
const connection = process.env.DATABASE_URL;
const enabled =
  !!connection &&
  process.env.ALLOW_DESTRUCTIVE_PG_TESTS === "true" &&
  ["localhost", "127.0.0.1"].includes(new URL(connection!).hostname);
const pdf = Buffer.from(
  "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n",
);
const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
describe.skipIf(!enabled)("Adjuntos privados de RRHH", () => {
  let admin: pg.Pool,
    db: typeof import("../db"),
    backup: typeof import("../hr/backup"),
    directory: string,
    database: string,
    server: Server,
    endpoint: string,
    key: Buffer;
  const user = randomUUID(),
    a = randomUUID(),
    b = randomUUID(),
    reqId = randomUUID(),
    submission = randomUUID(),
    note = randomUUID();
  const call = (url: string, role = "full", method = "GET", body?: unknown) =>
    fetch(endpoint + "/api/hr" + url, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(role ? { "x-role": role } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const upload = (
    options: any = {},
    bytes = pdf,
    role = "full",
    employee = a,
  ) =>
    fetch(endpoint + `/api/hr/employees/${employee}/attachments`, {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        ...(role ? { "x-role": role } : {}),
        "X-HR-Attachment": encodeURIComponent(
          JSON.stringify({
            requestId: randomUUID(),
            name: "Documento.pdf",
            confidential: true,
            ...options,
          }),
        ),
      },
      body: bytes,
    });
  const list = (role = "full", id = a) =>
    call(`/employees/${id}/attachments`, role);
  const download = (id: string, role = "full", employee = a) =>
    call(`/employees/${employee}/attachments/${id}/download`, role);
  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: connection });
    database = "hr_attachments_" + randomUUID().replaceAll("-", "") + "_test";
    await admin.query(`CREATE DATABASE "${database}"`);
    const url = new URL(connection!);
    url.pathname = "/" + database;
    vi.stubEnv("DATABASE_URL", url.toString());
    directory = await mkdtemp(path.join(tmpdir(), "hr-files-"));
    key = randomBytes(32);
    vi.stubEnv("HR_BACKUP_DIRECTORY", directory);
    vi.stubEnv("HR_BACKUP_KEY", key.toString("base64"));
    vi.stubEnv("HR_BACKUP_STORAGE_DURABLE", "true");
    db = await import("../db");
    await db.pool.query(
      "CREATE TABLE system_users(id varchar PRIMARY KEY,username text,full_name text,is_active text,role text)",
    );
    await db.pool.query(
      "INSERT INTO system_users VALUES($1,'rrhh-fixture','Responsable de prueba','true','admin')",
      [user],
    );
    await (await import("../hr/schema")).ensureHrSchema();
    backup = await import("../hr/backup");
    for (const [id, sector] of [
      [a, "Spa"],
      [b, "Recepción"],
    ])
      await db.pool.query(
        "INSERT INTO hr_private.employees(id,file_number,sector,data,effective_on) VALUES($1::uuid,$1::text,$2,$3,'2020-01-01')",
        [id, sector, { firstName: "Persona", lastName: "Sintética" }],
      );
    await db.pool.query(
      "INSERT INTO hr_private.scopes(user_id,sectors) VALUES($1,ARRAY['Spa'])",
      [user],
    );
    await db.pool.query(
      "INSERT INTO hr_private.requirements(id,data,confidential) VALUES($1,$2,true)",
      [
        reqId,
        {
          name: "Certificado reservado",
          sector: null,
          modality: null,
          confidential: true,
        },
      ],
    );
    await db.pool.query(
      "INSERT INTO hr_private.submissions(id,employee_id,requirement_id,data,presented_on) VALUES($1,$2,$3,$4,'2026-11-01')",
      [
        submission,
        a,
        reqId,
        {
          presentedOn: "2026-11-01",
          expiresOn: "2027-01-01",
          reference: "Original",
        },
      ],
    );
    await db.pool.query(
      "INSERT INTO hr_private.notes(id,employee_id,data,confidential,state) VALUES($1,$2,$3,true,'registrada')",
      [
        note,
        a,
        {
          type: "Certificado",
          description: "Información privada",
          startOn: "2026-11-01",
          responsibleId: user,
        },
      ],
    );
    await backup.runHrBackupNow();
    const app = express();
    app.use(express.json({ limit: "1mb" }));
    app.use((req, _res, next) => {
      const role = req.header("x-role");
      Object.defineProperty(req, "isAuthenticated", { value: () => !!role });
      Object.defineProperty(req, "session", { value: {} });
      if (role)
        req.user = {
          id: user,
          username: "fixture",
          role,
          fullName: "Responsable",
          email: null,
          department: null,
          phone: null,
          isActive: "true",
          totpEnabled: "false",
        };
      next();
    });
    (await import("../hr/routes")).registerHrRoutes(app);
    server = await new Promise((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    endpoint = "http://127.0.0.1:" + (server.address() as any).port;
  }, 60000);
  afterAll(async () => {
    if (server) await new Promise<void>((r) => server.close(() => r()));
    if (db) await db.pool.end();
    if (admin) {
      await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);
      await admin.end();
    }
    if (directory) await rm(directory, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });
  it("exige sesión, permiso de edición y alcance, incluso con UUID conocido", async () => {
    expect((await list("")).status).toBe(401);
    expect((await upload({}, pdf, "read")).status).toBe(403);
    expect((await list("limited", b)).status).toBe(404);
    expect((await upload({}, pdf, "limited", b)).status).toBe(404);
    expect((await upload({}, pdf, "general")).status).toBe(403);
  });
  it("guarda bytes privados y descarga sin caché ni acceso público; registra autoría", async () => {
    const r = await upload();
    expect(r.status).toBe(201);
    const { id } = await r.json();
    const full = await (await list()).json();
    expect(full.find((x: any) => x.id === id)).toMatchObject({
      name: "Documento.pdf",
      byteSize: pdf.length,
      sha256: hash(pdf),
      confidential: true,
    });
    expect(await (await list("general")).json()).toEqual([]);
    expect((await download(id, "general")).status).toBe(404);
    expect((await download(id, "limited")).status).toBe(404);
    expect((await download(id, "full", b)).status).toBe(404);
    const result = await download(id);
    expect(result.status).toBe(200);
    expect(result.headers.get("content-disposition")).toContain("attachment;");
    expect(result.headers.get("cache-control")).toContain("no-store");
    expect(result.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await result.arrayBuffer())).toEqual(pdf);
    expect(
      (
        await db.pool.query(
          "SELECT action FROM hr_private.events WHERE subject_id=$1",
          [id],
        )
      ).rows.map((x) => x.action),
    ).toEqual(["Archivo adjuntado al legajo", "Archivo de legajo descargado"]);
  });
  it("hereda la confidencialidad del documento o novedad y no cambia su presentación", async () => {
    const before = (
      await db.pool.query("SELECT * FROM hr_private.submissions WHERE id=$1", [
        submission,
      ])
    ).rows;
    for (const target of [{ submissionId: submission }, { noteId: note }]) {
      const r = await upload({ ...target, confidential: false });
      expect(r.status).toBe(201);
      const { id } = await r.json();
      expect((await download(id, "general")).status).toBe(404);
      expect(
        (await upload({ ...target, confidential: false }, pdf, "general"))
          .status,
      ).toBe(404);
    }
    expect(
      (await upload({ submissionId: submission }, pdf, "full", b)).status,
    ).toBe(404);
    expect(
      (await upload({ noteId: note, submissionId: submission })).status,
    ).toBe(400);
    expect(
      (
        await db.pool.query(
          "SELECT * FROM hr_private.submissions WHERE id=$1",
          [submission],
        )
      ).rows,
    ).toEqual(before);
  });
  it("permite adjuntos generales en el alcance y protege un padre que se vuelve reservado", async () => {
    const r = await upload({ confidential: false }, pdf, "limited");
    expect(r.status).toBe(201);
    const { id } = await r.json();
    expect((await download(id, "general")).status).toBe(200);
    const generalNote = randomUUID();
    await db.pool.query(
      "INSERT INTO hr_private.notes(id,employee_id,data,confidential,state) VALUES($1,$2,'{}',false,'registrada')",
      [generalNote, a],
    );
    const linked = await (
      await upload({ confidential: false, noteId: generalNote }, pdf, "limited")
    ).json();
    await db.pool.query(
      "UPDATE hr_private.notes SET confidential=true WHERE id=$1",
      [generalNote],
    );
    expect((await download(linked.id, "general")).status).toBe(404);
    expect(
      (await (await list("general")).json()).some(
        (x: any) => x.id === linked.id,
      ),
    ).toBe(false);
  });
  it("rechaza contenido, extensión, nombre y tamaño inválidos antes de guardar", async () => {
    const before = (
      await db.pool.query("SELECT count(*) FROM hr_private.attachments")
    ).rows[0].count;
    for (const [options, bytes] of [
      [{ name: "../personal.pdf" }, pdf],
      [{ name: "foto.svg" }, Buffer.from("<svg/>")],
      [{ name: "falso.pdf" }, Buffer.from("<html>contenido</html>")],
      [{ name: "archivo.pdf" }, Buffer.alloc(0)],
    ] as any[]) {
      expect((await upload(options, bytes)).status).toBe(400);
    }
    expect((await upload({}, Buffer.alloc(5 * 1024 * 1024 + 1))).status).toBe(
      413,
    );
    expect(
      (await db.pool.query("SELECT count(*) FROM hr_private.attachments"))
        .rows[0].count,
    ).toBe(before);
  });
  it("no duplica un envío concurrente o repetido ni acepta otro archivo con el mismo identificador", async () => {
    const requestId = randomUUID();
    const responses = await Promise.all([
      upload({ requestId }),
      upload({ requestId }),
    ]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 201]);
    const ids = await Promise.all(responses.map((r) => r.json()));
    expect(ids[0].id).toBe(ids[1].id);
    expect(
      (await upload({ requestId }, Buffer.from("%PDF-1.5\nOtro\n%%EOF")))
        .status,
    ).toBe(409);
    expect(
      (
        await db.pool.query(
          "SELECT count(*) FROM hr_private.attachments WHERE request_id=$1",
          [requestId],
        )
      ).rows[0].count,
    ).toBe("1");
  });
  it("revierte carga y archivo si falla la auditoría, conservando originales", async () => {
    const existing = await (await upload()).json();
    await db.pool.query(
      "CREATE FUNCTION fail_file_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action LIKE 'Archivo%' THEN RAISE EXCEPTION 'synthetic audit failure'; END IF;RETURN NEW;END $$;CREATE TRIGGER fail_file_audit BEFORE INSERT ON hr_private.events FOR EACH ROW EXECUTE FUNCTION fail_file_audit()",
    );
    const requestId = randomUUID();
    try {
      expect((await upload({ requestId })).status).toBe(500);
      expect((await download(existing.id)).status).toBe(500);
      expect(
        (
          await call(
            `/employees/${a}/attachments/${existing.id}/retire`,
            "full",
            "POST",
            { reason: "Prueba de reversión" },
          )
        ).status,
      ).toBe(500);
      expect(
        (
          await db.pool.query(
            "SELECT retired_at FROM hr_private.attachments WHERE id=$1",
            [existing.id],
          )
        ).rows[0].retired_at,
      ).toBe(null);
      expect(
        (
          await db.pool.query(
            "SELECT count(*) FROM hr_private.attachments WHERE request_id=$1",
            [requestId],
          )
        ).rows[0].count,
      ).toBe("0");
    } finally {
      await db.pool.query(
        "DROP TRIGGER fail_file_audit ON hr_private.events;DROP FUNCTION fail_file_audit()",
      );
    }
  });
  it("archiva con motivo sin borrar bytes y no impide seguir registrando el legajo", async () => {
    const { id } = await (await upload({ confidential: false })).json();
    expect(
      (
        await call(
          `/employees/${a}/attachments/${id}/retire`,
          "general",
          "POST",
          { reason: "Archivo reemplazado" },
        )
      ).status,
    ).toBe(204);
    expect((await download(id)).status).toBe(404);
    expect(
      (
        await db.pool.query(
          "SELECT content FROM hr_private.attachment_contents WHERE attachment_id=$1",
          [id],
        )
      ).rows[0].content,
    ).toEqual(pdf);
    expect(
      (await (await list()).json()).find((f: any) => f.id === id),
    ).toMatchObject({ retireReason: "Archivo reemplazado" });
    expect((await call(`/employees/${a}`)).status).toBe(200);
  });
  it("mantiene la protección existente del respaldo sin bloquear las consultas", async () => {
    vi.stubEnv("HR_BACKUP_STORAGE_DURABLE", "false");
    try {
      expect((await upload()).status).toBe(503);
      expect((await list()).status).toBe(200);
    } finally {
      vi.stubEnv("HR_BACKUP_STORAGE_DURABLE", "true");
      await backup.runHrBackupNow();
    }
  });
  it("respalda objetos cifrados, verifica integridad y conserva compatibilidad v4", async () => {
    const before = new Set(await readdir(directory));
    await backup.runHrBackupNow();
    const name = (await readdir(directory)).find(
      (f) => !before.has(f) && f.endsWith(".hrbackup"),
    )!;
    const file = await readFile(path.join(directory, name)),
      payload = backup.decryptHrBackup(file, key);
    expect(payload.version).toBe(5);
    expect((await backup.verifyHrBackup(file, key)).tables).toBe(21);
    const rows = payload.snapshot.tables.find(
      (t) => t.name === "attachment_contents",
    )!.rows;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].content).toMatch(/^@hrblob:[a-f0-9]{64}$/);
    const objects = await import("../hr/attachment-backup"),
      objectFile = await objects.attachmentObjectPath(
        directory,
        key,
        hash(pdf),
      );
    expect((await stat(objectFile)).mode & 0o777).toBe(0o600);
    expect((await readFile(objectFile)).includes(pdf)).toBe(false);
    expect(
      await objects.readAttachmentObject(directory, key, hash(pdf)),
    ).toEqual(pdf);
    await rename(objectFile, objectFile + ".missing");
    try {
      await expect(backup.verifyHrBackup(file, key)).rejects.toThrow();
    } finally {
      await rename(objectFile + ".missing", objectFile);
    }
    const original = await readFile(objectFile);
    await writeFile(objectFile, Buffer.from("corrupto"));
    try {
      await expect(backup.verifyHrBackup(file, key)).rejects.toThrow();
    } finally {
      await writeFile(objectFile, original);
    }
    const old = {
      ...payload,
      version: 4,
      snapshot: {
        ...payload.snapshot,
        tables: payload.snapshot.tables.filter(
          (t) => !["attachments", "attachment_contents"].includes(t.name),
        ),
      },
    };
    expect(
      (await backup.verifyHrBackup(backup.encryptHrBackup(old, key), key))
        .tables,
    ).toBe(19);
    const names = payload.snapshot.tables
      .map((t) => 'hr_private."' + t.name + '"')
      .join(",");
    await db.pool.query(`TRUNCATE ${names} RESTART IDENTITY CASCADE`);
    await backup.restoreHrBackupIntoEmptySchema(file, key);
    expect(
      (
        await db.pool.query(
          "SELECT count(*)::int AS n FROM hr_private.attachment_contents",
        )
      ).rows[0].n,
    ).toBe(rows.length);
    const first = payload.snapshot.tables
      .find((t) => t.name === "attachments")!
      .rows.find((r) => !r.retired_at)!;
    expect((await download(first.id!)).status).toBe(200);
  }, 30000);
  it("respalda más de 32 MB de adjuntos sin inflar el manifiesto ni cambiar los topes de otros legajos", async () => {
    const bytes = Buffer.concat([
      Buffer.from("%PDF-1.4\n"),
      randomBytes(5 * 1024 * 1024 - 20),
      Buffer.from("\n%%EOF\n"),
    ]);
    for (let i = 0; i < 7; i++) {
      const id = randomUUID();
      await db.pool.query(
        "INSERT INTO hr_private.attachments(id,employee_id,name,content_type,byte_size,sha256,created_by,request_id,request_hash) VALUES($1,$2,'Volumen.pdf','application/pdf',$3,$4,$5,$6,'fixture')",
        [id, a, bytes.length, hash(bytes), user, randomUUID()],
      );
      await db.pool.query(
        "INSERT INTO hr_private.attachment_contents VALUES($1,$2)",
        [id, bytes],
      );
    }
    const before = new Set(await readdir(directory));
    await backup.runHrBackupNow();
    const name = (await readdir(directory)).find(
      (f) => !before.has(f) && f.endsWith(".hrbackup"),
    )!;
    expect((await stat(path.join(directory, name))).size).toBeLessThan(200000);
    expect(backup.hrBackupStatus().ready).toBe(true);
  }, 60000);
});
