import pg from "pg";
import express from "express";
import type { Server } from "node:http";
import { randomUUID, randomBytes } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { HR_ACCESS } from "@shared/hr";
vi.mock("../permissions", () => ({
  hasPermission: (role: string, key: string) =>
    role === "full" ||
    role === "second" ||
    (role === "limited" &&
      [
        HR_ACCESS.view,
        HR_ACCESS.edit,
        HR_ACCESS.approve,
        HR_ACCESS.confidential,
      ].includes(key as any)) ||
    (role === "read" &&
      [HR_ACCESS.view, HR_ACCESS.global].includes(key as any)),
}));
const connection = process.env.DATABASE_URL;
const enabled =
  !!connection &&
  process.env.ALLOW_DESTRUCTIVE_PG_TESTS === "true" &&
  ["localhost", "127.0.0.1"].includes(new URL(connection).hostname);
describe.skipIf(!enabled)(
  "Vacaciones y escalas: PostgreSQL propio y acciones autenticadas",
  () => {
    let admin: pg.Pool,
      database: string,
      directory: string,
      server: Server,
      endpoint: string;
    let db: typeof import("../db"), backup: typeof import("../hr/backup");
    const ids = {
      full: randomUUID(),
      second: randomUUID(),
      limited: randomUUID(),
      read: randomUUID(),
    };
    const key = randomBytes(32);
    let employeeId: string, noteId: string;
    const call = (url: string, role = "full", method = "GET", body?: unknown) =>
      fetch(endpoint + "/api/hr" + url, {
        method,
        headers: { "Content-Type": "application/json", "x-fixture-role": role },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const level = {
      level: 1,
      basic: "1000.00",
      service: "120.00",
      attendance: "100.00",
      food: "80.00",
      gross: "1300.00",
      employeeDeductions: "200.00",
      net: "1100.00",
      commonHour: "6.20",
      eventHour: "7.30",
    };
    const scale = {
      effectiveOn: "2026-11-01",
      name: "Escala sintética noviembre",
      notes: "Referencia sintética",
      levels: [level],
    };
    const payload = {
      period: 2026,
      source: "Planilla sintética",
      employees: [
        {
          fileNumber: "00031",
          firstName: "Pat",
          lastName: "Prueba",
          sector: "Spa",
          hiredOn: "2023-01-01",
          assignedDays: 14,
          bookings: [
            {
              startOn: "2027-03-08",
              endOn: "2027-03-23",
              restBefore: 1,
              restAfter: 1,
              description: "Dos francos anexos",
            },
          ],
        },
        {
          fileNumber: "00032",
          firstName: "Otra",
          lastName: "Persona",
          sector: "Recepción",
          hiredOn: "2022-01-01",
          assignedDays: 21,
          bookings: [],
        },
      ],
      scale,
    };
    beforeAll(async () => {
      admin = new pg.Pool({ connectionString: connection });
      database = "hr_planning_" + randomUUID().replaceAll("-", "") + "_test";
      await admin.query('CREATE DATABASE "' + database + '"');
      const url = new URL(connection!);
      url.pathname = "/" + database;
      vi.stubEnv("DATABASE_URL", url.toString());
      directory = await mkdtemp(path.join(tmpdir(), "hr-planning-"));
      vi.stubEnv("HR_BACKUP_DIRECTORY", directory);
      vi.stubEnv("HR_BACKUP_KEY", key.toString("base64"));
      vi.stubEnv("HR_BACKUP_STORAGE_DURABLE", "true");
      db = await import("../db");
      await db.pool.query(
        "CREATE TABLE system_users(id varchar PRIMARY KEY,username text,full_name text,is_active text,role text)",
      );
      for (const [role, id] of Object.entries(ids))
        await db.pool.query(
          "INSERT INTO system_users VALUES($1,$2,$2,'true',$2)",
          [id, role],
        );
      await (await import("../hr/schema")).ensureHrSchema();
      backup = await import("../hr/backup");
      await backup.runHrBackupNow();
      await db.pool.query(
        "INSERT INTO hr_private.scopes(user_id,sectors) VALUES($1,ARRAY['Spa'])",
        [ids.limited],
      );
      const app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        const role = req.header("x-fixture-role");
        req.isAuthenticated = (() => !!role) as any;
        if (role)
          req.user = {
            id: ids[role as keyof typeof ids],
            role,
            username: role,
            isActive: "true",
          } as any;
        next();
      });
      (await import("../hr/routes")).registerHrRoutes(app);
      server = await new Promise((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
      });
      endpoint = "http://127.0.0.1:" + (server.address() as any).port;
    }, 60000);
    afterAll(async () => {
      if (server)
        await new Promise<void>((resolve) => server.close(() => resolve()));
      if (db) await db.pool.end();
      if (admin) {
        await admin.query(
          'DROP DATABASE IF EXISTS "' + database + '" WITH(FORCE)',
        );
        await admin.end();
      }
      if (directory) await rm(directory, { recursive: true, force: true });
      vi.unstubAllEnvs();
    });
    it("la vista previa no crea legajos ni saldos, y exige acceso global para la importación", async () => {
      expect(
        (await call("/planning-import/preview", "limited", "POST", payload))
          .status,
      ).toBe(403);
      vi.stubEnv("HR_BACKUP_STORAGE_DURABLE", "false");
      expect(
        (await call("/planning-import/commit", "full", "POST", payload)).status,
      ).toBe(503);
      const preview = await call(
        "/planning-import/preview",
        "full",
        "POST",
        payload,
      );
      expect(preview.status, await preview.clone().text()).toBe(200);
      expect(await preview.json()).toMatchObject({
        employeesCreated: 2,
        accountsCreated: 2,
        bookingsCreated: 1,
        scaleCreated: true,
      });
      expect(
        (await db.pool.query("SELECT id FROM hr_private.employees")).rows,
      ).toHaveLength(0);
      vi.stubEnv("HR_BACKUP_STORAGE_DURABLE", "true");
    });
    it("dos responsables pueden repetir la carga sin duplicar personas ni descontar dos veces", async () => {
      const results = await Promise.all([
        call("/planning-import/commit", "full", "POST", payload),
        call("/planning-import/commit", "second", "POST", payload),
      ]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      expect(
        (await db.pool.query("SELECT id FROM hr_private.employees")).rows,
      ).toHaveLength(2);
      expect(
        (await db.pool.query("SELECT id FROM hr_private.notes")).rows,
      ).toHaveLength(1);
      const board = await (await call("/vacations?period=2026")).json(),
        first = board.find((p: any) => p.fileNumber === "00031");
      employeeId = first.id;
      noteId = first.bookings[0].id;
      expect(first.totals).toMatchObject({
        assigned: 14,
        taken: 0,
        planned: 14,
        available: 0,
      });
      expect(first.bookings[0].vacation).toMatchObject({
        restBefore: 1,
        restAfter: 1,
        period: 2026,
      });
      const retry = await (
        await call("/planning-import/commit", "full", "POST", payload)
      ).json();
      expect(retry).toMatchObject({
        employeesCreated: 0,
        accountsCreated: 0,
        bookingsCreated: 0,
        scaleCreated: false,
        warnings: [],
      });
      const alias = {
        ...payload,
        employees: payload.employees.map((e) => ({
          ...e,
          fileNumber: e.fileNumber.replace(/^0+/, ""),
        })),
      };
      const equivalent = await (
        await call("/planning-import/commit", "full", "POST", alias)
      ).json();
      expect(equivalent).toMatchObject({
        employeesCreated: 0,
        bookingsCreated: 0,
        accountsCreated: 0,
      });
    });
    it("anular libera el saldo conservando la novedad y su auditoría; el saldo negativo es visible", async () => {
      const account = {
        period: 2026,
        assignedDays: 12,
        carriedDays: 0,
        openingUsedDays: 0,
        reason: "Ajuste sintético",
        expectedVersion: 0,
      };
      expect(
        (
          await call(
            "/employees/" + employeeId + "/vacation-account",
            "full",
            "PUT",
            account,
          )
        ).status,
      ).toBe(204);
      let board = await (await call("/vacations?period=2026")).json();
      expect(board.find((p: any) => p.id === employeeId).totals.available).toBe(
        -2,
      );
      expect(
        (
          await call(
            "/employees/" + employeeId + "/notes/" + noteId + "/state",
            "full",
            "PUT",
            { state: "anulada", reason: "Reprogramación acordada" },
          )
        ).status,
      ).toBe(204);
      board = await (await call("/vacations?period=2026")).json();
      expect(board.find((p: any) => p.id === employeeId).totals.available).toBe(
        12,
      );
      expect(
        (
          await db.pool.query(
            "SELECT state FROM hr_private.notes WHERE id=$1",
            [noteId],
          )
        ).rows[0].state,
      ).toBe("anulada");
      expect(
        (
          await db.pool.query(
            "SELECT data FROM hr_private.events WHERE subject_id=$1 AND action='Estado de novedad actualizado'",
            [noteId],
          )
        ).rows[0].data.reason,
      ).toBe("Reprogramación acordada");
    });
    it("el envío repetido de una solicitud mantiene el mismo registro y aprobar consume una vez", async () => {
      const body = {
        employeeId,
        requestId: randomUUID(),
        period: 2026,
        startOn: "2027-01-01",
        endOn: "2027-01-04",
        restBefore: 0,
        restAfter: 0,
        description: "Solicitud sintética",
        kind: "solicitud",
      };
      const results = await Promise.all([
        call("/vacations/notes", "full", "POST", body),
        call("/vacations/notes", "full", "POST", body),
      ]);
      expect(results.map((r) => r.status)).toEqual([201, 201]);
      const records = await Promise.all(results.map((r) => r.json()));
      expect(records[0].id).toBe(records[1].id);
      let board = await (await call("/vacations?period=2026")).json();
      expect(board.find((p: any) => p.id === employeeId).totals).toMatchObject({
        requested: 4,
        planned: 0,
        available: 12,
      });
      expect(
        (
          await call(
            "/employees/" + employeeId + "/notes/" + records[0].id + "/state",
            "second",
            "PUT",
            { state: "aprobada", reason: null },
          )
        ).status,
      ).toBe(204);
      board = await (await call("/vacations?period=2026")).json();
      expect(board.find((p: any) => p.id === employeeId).totals).toMatchObject({
        requested: 0,
        planned: 4,
        available: 8,
      });
      expect(
        (
          await call("/vacations/notes", "full", "POST", {
            ...body,
            endOn: "2027-01-05",
          })
        ).status,
      ).toBe(409);
    });
    it("vincula una novedad existente sin crear otra ni cambiar su estado, incluso al reintentar", async () => {
      const r = await call(
        "/employees/" + employeeId + "/notes",
        "full",
        "POST",
        {
          type: "Vacaciones",
          kind: "anotacion",
          startOn: "2027-02-01",
          endOn: "2027-02-04",
          description: "Novedad anterior",
          responsibleId: ids.full,
        },
      );
      expect(r.status).toBe(201);
      const old = (
        await db.pool.query(
          "SELECT id FROM hr_private.notes WHERE data->>'description'='Novedad anterior'",
        )
      ).rows[0].id;
      const count = (
        await db.pool.query("SELECT count(*) AS n FROM hr_private.notes")
      ).rows[0].n;
      const body = {
        employeeId,
        noteId: old,
        requestId: randomUUID(),
        period: 2026,
        startOn: "2027-02-01",
        endOn: "2027-02-04",
        restBefore: 1,
        restAfter: 1,
        description: "Vinculación",
        kind: "anotacion",
      };
      expect(
        (await call("/vacations/notes", "full", "POST", body)).status,
      ).toBe(201);
      expect(
        (await call("/vacations/notes", "full", "POST", body)).status,
      ).toBe(201);
      expect(
        (await db.pool.query("SELECT count(*) AS n FROM hr_private.notes"))
          .rows[0].n,
      ).toBe(count);
      expect(
        (
          await db.pool.query(
            "SELECT state,data FROM hr_private.notes WHERE id=$1",
            [old],
          )
        ).rows[0],
      ).toMatchObject({
        state: "registrada",
        data: {
          description: "Novedad anterior",
          vacation: { restBefore: 1, restAfter: 1 },
        },
      });
    });
    it("respeta sectores y reserva los importes para usuarios con acceso confidencial", async () => {
      const limited = await (
        await call("/vacations?period=2026", "limited")
      ).json();
      expect(limited).toHaveLength(1);
      expect(limited[0].id).toBe(employeeId);
      expect((await call("/pay-scales", "read")).status).toBe(403);
      expect((await call("/compensation", "read")).status).toBe(403);
      const other = (
        await db.pool.query(
          "SELECT id FROM hr_private.employees WHERE file_number='00032'",
        )
      ).rows[0].id;
      expect(
        (
          await call(
            "/employees/" + other + "/compensation",
            "limited",
            "PUT",
            {
              effectiveOn: "2026-11-01",
              level: 1,
              basis: "monthly",
              reason: "No autorizado",
            },
          )
        ).status,
      ).toBe(404);
      expect(
        (
          await call(
            "/employees/" + employeeId + "/vacation-account",
            "read",
            "PUT",
            {},
          )
        ).status,
      ).toBe(403);
    });
    it("aplica vigencias sin reescribir noviembre y distingue base de costo con cargas declaradas", async () => {
      expect(
        (
          await call(
            "/employees/" + employeeId + "/compensation",
            "full",
            "PUT",
            {
              effectiveOn: "2026-11-01",
              level: 1,
              basis: "monthly",
              extra: "10.00",
              reason: "Asignación inicial",
            },
          )
        ).status,
      ).toBe(204);
      let report = await (await call("/compensation?asOf=2026-11-30")).json();
      expect(
        report.employees.find((e: any) => e.id === employeeId).cost,
      ).toMatchObject({
        base: "1300.00",
        withExtras: "1310.00",
        estimatedCost: null,
      });
      const december = {
        ...scale,
        effectiveOn: "2026-12-01",
        name: "Escala sintética diciembre",
        levels: [{ ...level, gross: "1500.00" }],
      };
      expect(
        (await call("/pay-scales", "second", "POST", december)).status,
      ).toBe(201);
      report = await (await call("/compensation?asOf=2026-11-30")).json();
      expect(
        report.employees.find((e: any) => e.id === employeeId).cost.base,
      ).toBe("1300.00");
      report = await (await call("/compensation?asOf=2026-12-03")).json();
      expect(
        report.employees.find((e: any) => e.id === employeeId).cost.base,
      ).toBe("1500.00");
      expect(
        (
          await call(
            "/employees/" + employeeId + "/compensation",
            "full",
            "PUT",
            {
              effectiveOn: "2026-12-01",
              level: 1,
              basis: "common_hour",
              hours: "2.50",
              extra: "0.00",
              employerCharges: "3.00",
              reason: "Jornada horaria",
            },
          )
        ).status,
      ).toBe(204);
      report = await (await call("/compensation?asOf=2026-12-03")).json();
      expect(
        report.employees.find((e: any) => e.id === employeeId).cost,
      ).toMatchObject({ rate: "6.20", base: "15.50", estimatedCost: "18.50" });
      expect(
        (await call("/compensation?asOf=2026-12-03", "limited")).status,
      ).toBe(200);
    });
    it("una corrección de escala conserva el antes y después en auditoría privada", async () => {
      const correction = {
        ...scale,
        effectiveOn: "2026-12-01",
        name: "Corrección sintética",
        levels: [{ ...level, gross: "1600.00" }],
        expectedVersion: 0,
      };
      expect(
        (await call("/pay-scales", "full", "POST", correction)).status,
      ).toBe(201);
      const event = (
        await db.pool.query(
          "SELECT data,confidential FROM hr_private.events WHERE action='Escala de RRHH guardada' ORDER BY id DESC LIMIT 1",
        )
      ).rows[0];
      expect(event.confidential).toBe(true);
      expect(event.data.previous.levels[0].gross).toBe("1500.00");
      expect(event.data.current.levels[0].gross).toBe("1600.00");
      expect(
        (await call("/pay-scales", "full", "POST", correction)).status,
      ).toBe(201);
      expect(
        (
          await db.pool.query(
            "SELECT data FROM hr_private.events WHERE action='Escala de RRHH guardada' ORDER BY id DESC LIMIT 1",
          )
        ).rows[0].data,
      ).toEqual(event.data);
    });
    it("consulta costos según la vigencia laboral de la fecha elegida", async () => {
      const other = (
        await db.pool.query(
          "SELECT id FROM hr_private.employees WHERE file_number='00032'",
        )
      ).rows[0].id;
      await db.pool.query(
        "UPDATE hr_private.employees SET ended_on='2026-11-20',data=jsonb_set(data,'{hiredOn}',$1::jsonb) WHERE id=$2",
        [JSON.stringify("2026-11-01"), other],
      );
      let report = await (await call("/compensation?asOf=2026-11-15")).json();
      expect(report.employees.some((e: any) => e.id === other)).toBe(true);
      report = await (await call("/compensation?asOf=2026-12-03")).json();
      expect(report.employees.some((e: any) => e.id === other)).toBe(false);
      await db.pool.query(
        "UPDATE hr_private.employees SET ended_on=NULL,data=jsonb_set(data,'{hiredOn}',$1::jsonb) WHERE id=$2",
        [JSON.stringify("2026-12-01"), other],
      );
      report = await (await call("/compensation?asOf=2026-11-30")).json();
      expect(report.employees.some((e: any) => e.id === other)).toBe(false);
    });
    it("el respaldo privado incluye vacaciones y escalas y admite restaurar versiones anteriores", async () => {
      const before = new Set(await readdir(directory));
      await backup.runHrBackupNow();
      const name = (await readdir(directory)).find(
        (n) => !before.has(n) && n.endsWith(".hrbackup"),
      )!;
      const file = await readFile(path.join(directory, name)),
        snapshot = backup.decryptHrBackup(file, key);
      expect(snapshot.version).toBe(5);
      for (const name of [
        "vacation_accounts",
        "pay_scales",
        "employee_compensation",
      ])
        expect(
          snapshot.snapshot.tables.find((t) => t.name === name)?.rows.length,
        ).toBeGreaterThan(0);
      expect((await backup.verifyHrBackup(file, key)).tables).toBe(21);
      const older = JSON.parse(JSON.stringify(snapshot));
      older.version = 2;
      older.snapshot.tables = older.snapshot.tables.filter(
        (t: any) =>
          ![
            "monthly_checks",
            "monthly_reports",
            "monthly_dispatches",
                "attachments", "attachment_contents",
            "vacation_accounts",
            "pay_scales",
            "employee_compensation",
          ].includes(t.name),
      );
      expect(
        (await backup.verifyHrBackup(backup.encryptHrBackup(older, key), key))
          .tables,
      ).toBe(13);
      expect(
        (
          await db.pool.query(
            "SELECT count(*) AS n FROM hr_private.vacation_accounts",
          )
        ).rows[0].n,
      ).toBe("2");
    });
  },
);
