import pg from "pg";
import express from "express";
import type { Server } from "node:http";
import { randomUUID, randomBytes } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { HR_ACCESS } from "@shared/hr";
import { isReviewed, monthlyDifferences, studyNotes } from "@shared/hr-monthly";
vi.mock("../permissions", () => ({
  hasPermission: (role: string, key: string) =>
    ["full", "second"].includes(role) ||
    (role === "limited" && key !== HR_ACCESS.global) ||
    (role === "reader" &&
      [HR_ACCESS.view, HR_ACCESS.attendance].includes(key as any)) ||
    (role === "noattendance" &&
      [
        HR_ACCESS.view,
        HR_ACCESS.global,
        HR_ACCESS.confidential,
        HR_ACCESS.approve,
        HR_ACCESS.export,
      ].includes(key as any)),
}));
const connection = process.env.DATABASE_URL;
const enabled =
  !!connection &&
  process.env.ALLOW_DESTRUCTIVE_PG_TESTS === "true" &&
  ["localhost", "127.0.0.1"].includes(new URL(connection).hostname);
describe.skipIf(!enabled)(
  "Revisión mensual y estudio: base aislada, versiones y permisos reales de rutas",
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
      reader: randomUUID(),
      noattendance: randomUUID(),
    };
    const a = randomUUID(),
      b = randomUUID(),
      ended = randomUUID(),
      future = randomUUID(),
      source = randomUUID();
    const approved = randomUUID(),
      registered = randomUUID(),
      pending = randomUUID(),
      closed = randomUUID(),
      vacation = randomUUID();
    const key = randomBytes(32),
      period = "2026-11";
    let firstId: string, firstRevision: number, firstData: any, check: any;
    const call = (url: string, role = "full", method = "GET", body?: unknown) =>
      fetch(endpoint + "/api/hr" + url, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(role ? { "x-fixture-role": role } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const load = async (role = "full") => {
      const r = await call("/monthly?period=" + period, role);
      expect(r.status, await r.clone().text()).toBe(200);
      return r.json();
    };
    beforeAll(async () => {
      admin = new pg.Pool({ connectionString: connection });
      database = "hr_monthly_" + randomUUID().replaceAll("-", "") + "_test";
      await admin.query('CREATE DATABASE "' + database + '"');
      const url = new URL(connection!);
      url.pathname = "/" + database;
      vi.stubEnv("DATABASE_URL", url.toString());
      directory = await mkdtemp(path.join(tmpdir(), "hr-monthly-"));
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
      await (await import("../hr/schema")).ensureHrSchema();
      backup = await import("../hr/backup");
      await backup.runHrBackupNow();
      for (const [id, file, sector, hire, end] of [
        [a, "T01", "Spa", "2020-01-01", null],
        [b, "T02", "Recepción", "2020-01-01", null],
        [ended, "T03", "Spa", "2020-01-01", "2026-11-15"],
        [future, "T04", "Spa", "2026-12-01", null],
      ])
        await db.pool.query(
          "INSERT INTO hr_private.employees(id,file_number,sector,data,effective_on,ended_on) VALUES($1,$2,$3,$4,'2020-01-01',$5)",
          [
            id,
            file,
            sector,
            JSON.stringify({
              firstName: "Pat",
              lastName: id === a ? "=Ejemplo" : "Prueba",
              hiredOn: hire,
              modality: "Permanente",
            }),
            end,
          ],
        );
      await db.pool.query(
        "INSERT INTO hr_private.scopes(user_id,sectors) VALUES($1,ARRAY['Spa'])",
        [ids.limited],
      );
      await db.pool.query(
        "INSERT INTO hr_private.scopes(user_id,employee_ids) VALUES($1,$2)",
        [ids.reader, [a]],
      );
      for (const [
        id,
        type,
        state,
        kind,
        start,
        end,
        confidential,
        description,
        meta,
      ] of [
        [
          approved,
          "Licencia",
          "aprobada",
          "solicitud",
          "2026-11-02",
          "2026-11-03",
          true,
          "Motivo médico privado sintético",
          null,
        ],
        [
          registered,
          "Cambio de horario",
          "registrada",
          "anotacion",
          "2026-11-03",
          null,
          false,
          "Horario administrativo",
          null,
        ],
        [
          pending,
          "Ausencia",
          "pendiente",
          "solicitud",
          "2026-11-04",
          null,
          false,
          "Solicitud todavía pendiente",
          null,
        ],
        [
          closed,
          "Certificado",
          "cerrada",
          "solicitud",
          "2026-11-06",
          null,
          true,
          "Otro motivo privado",
          null,
        ],
        [
          vacation,
          "Vacaciones",
          "registrada",
          "anotacion",
          "2026-10-30",
          "2026-11-04",
          false,
          "Vacaciones con francos anexos",
          { period: 2026, restBefore: 1, restAfter: 1 },
        ],
      ])
        await db.pool.query(
          "INSERT INTO hr_private.notes(id,employee_id,data,confidential,state) VALUES($1,$2,$3,$4,$5)",
          [
            id,
            a,
            JSON.stringify({
              type,
              kind,
              startOn: start,
              endOn: end,
              description,
              responsibleId: ids.full,
              ...(meta ? { vacation: meta } : {}),
            }),
            confidential,
            state,
          ],
        );
      await db.pool.query(
        "INSERT INTO hr_private.events(employee_id,actor_id,action,subject_id,confidential,data) VALUES($1,$2,'Estado de novedad actualizado',$3,true,$4)",
        [
          a,
          ids.full,
          closed,
          JSON.stringify({ from: "pendiente", to: "aprobada" }),
        ],
      );
      await db.pool.query(
        "INSERT INTO hr_private.clock_sources(id,name,token_hash,last_received_at) VALUES($1,'Origen sintético','hash',now())",
        [source],
      );
      for (const [index, at, direction] of [
        [1, "2026-11-02T09:00:00-03:00", "in"],
        [2, "2026-11-02T17:00:00-03:00", "out"],
        [3, "2026-11-03T22:00:00-03:00", "in"],
        [4, "2026-11-04T06:00:00-03:00", "out"],
      ])
        await db.pool.query(
          "INSERT INTO hr_private.clock_events(source_id,employee_id,external_id,external_code,occurred_at,direction) VALUES($1,$2,$3,'T01',$4,$5)",
          [source, a, String(index), at, direction],
        );
      await db.pool.query(
        "INSERT INTO hr_private.shifts(employee_id,starts_at,ends_at) VALUES($1,'2026-11-02T09:00:00-03:00','2026-11-02T16:00:00-03:00')",
        [a],
      );
      await db.pool.query(
        "INSERT INTO hr_private.clock_adjustments(employee_id,occurred_at,direction,reason,actor_id) VALUES($1,'2026-11-05T09:00:00-03:00','in','Pendiente de confirmar',$2)",
        [a, ids.full],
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
    it("consulta el mes sin generar un cierre ni asumir ausencias, respeta altas, bajas y turnos nocturnos", async () => {
      const data = await load(),
        p = data.month.people.find((p: any) => p.id === a);
      expect(data.month.people.map((p: any) => p.id).sort()).toEqual(
        [a, b, ended].sort(),
      );
      expect(
        data.month.people.find((p: any) => p.id === ended).days,
      ).toHaveLength(15);
      expect(p.days.reduce((s: number, d: any) => s + d.minutes, 0)).toBe(960);
      expect(p.days.find((d: any) => d.date === "2026-11-03").minutes).toBe(
        120,
      );
      expect(p.days.find((d: any) => d.date === "2026-11-04").minutes).toBe(
        360,
      );
      expect(
        p.days.find((d: any) => d.date === "2026-11-02").plannedMinutes,
      ).toBe(420);
      expect(p.pendingCorrections).toBe(1);
      expect(
        p.days.find((d: any) => d.date === "2026-11-01").anomalies,
      ).toEqual([]);
      expect(
        (await db.pool.query("SELECT count(*) FROM hr_private.monthly_reports"))
          .rows[0].count,
      ).toBe("0");
      vi.stubEnv("HR_BACKUP_STORAGE_DURABLE", "false");
      expect((await call("/monthly?period=" + period)).status).toBe(200);
      expect((await call("/monthly/reports", "full", "POST", {})).status).toBe(
        503,
      );
      vi.stubEnv("HR_BACKUP_STORAGE_DURABLE", "true");
    });
    it("mantiene sesión, alcance, confidencialidad y permisos de asistencia separados", async () => {
      expect((await call("/monthly?period=" + period, "")).status).toBe(401);
      expect(
        (await call("/monthly?period=" + period, "noattendance")).status,
      ).toBe(403);
      const limited = await load("limited");
      expect(limited.month.people.some((p: any) => p.id === b)).toBe(false);
      expect(limited.versions).toEqual([]);
      const reader = await load("reader");
      expect(reader.month.people).toHaveLength(1);
      expect(JSON.stringify(reader)).not.toContain("Motivo médico");
      expect(
        reader.month.people[0].notes.some((n: any) => n.id === approved),
      ).toBe(false);
      expect(
        (await call(`/monthly/${period}/employees/${a}`, "reader", "PUT", {}))
          .status,
      ).toBe(403);
    });
    it("las dos responsables pueden validar anotaciones sin alterar la novedad original y repetir sin duplicar", async () => {
      const { month } = await load(),
        p = month.people.find((p: any) => p.id === a);
      check = {
        sourceHash: p.sourceHash,
        expectedVersion: 0,
        reviewed: true,
        comment: "Control mensual con una corrección pendiente",
        selectedNotes: [
          { id: registered, studyText: "Cambio acordado" },
          { id: vacation, studyText: "Descanso anual" },
        ],
      };
      let r = await call(
        `/monthly/${period}/employees/${a}`,
        "full",
        "PUT",
        check,
      );
      expect(r.status, await r.clone().text()).toBe(200);
      expect((await r.json()).version).toBe(1);
      r = await call(
        `/monthly/${period}/employees/${a}`,
        "second",
        "PUT",
        check,
      );
      expect(r.status).toBe(200);
      expect((await r.json()).version).toBe(1);
      expect(
        (
          await db.pool.query(
            "SELECT state FROM hr_private.notes WHERE id=$1",
            [registered],
          )
        ).rows[0].state,
      ).toBe("registrada");
      expect(
        (
          await call(`/monthly/${period}/employees/${a}`, "full", "PUT", {
            ...check,
            expectedVersion: 1,
            selectedNotes: [{ id: pending, studyText: "" }],
          })
        ).status,
      ).toBe(400);
    });
    it("guarda una versión con pendientes y exporta sólo novedades validadas con francos y sin motivos clínicos automáticos", async () => {
      const data = await load(),
        input = {
          period,
          requestId: randomUUID(),
          expectedFingerprint: data.month.fingerprint,
          comment: "Enviar con observaciones",
        };
      const r = await call("/monthly/reports", "full", "POST", input);
      expect(r.status, await r.clone().text()).toBe(201);
      const created = await r.json();
      firstId = created.id;
      firstRevision = created.revision;
      firstData = (await (await call("/monthly/reports/" + firstId)).json())
        .month;
      const p = firstData.people.find((p: any) => p.id === a);
      expect(isReviewed(p)).toBe(true);
      expect(
        studyNotes(p)
          .map((n) => n.id)
          .sort(),
      ).toEqual([approved, registered, closed, vacation].sort());
      const csv = await (
        await call(`/monthly/reports/${firstId}/export?kind=notes`)
      ).text();
      expect(csv).toContain("Cambio acordado");
      expect(csv).not.toContain("Motivo médico");
      expect(csv).not.toContain("Otro motivo privado");
      expect(csv).not.toContain("Solicitud todavía pendiente");
      expect(csv).toContain('"2026-11-01";"2026-11-04";"4";"4";"3";"2026"');
      expect(csv).toContain("'=Ejemplo");
      expect(
        (await call(`/monthly/reports/${firstId}/export?kind=summary`)).status,
      ).toBe(200);
      expect(
        (await call(`/monthly/reports/${firstId}/export?kind=attendance`))
          .status,
      ).toBe(200);
      expect(
        (await call(`/monthly/reports/${firstId}/export?kind=notes`, "limited"))
          .status,
      ).toBe(403);
      expect((await call("/monthly/reports/" + firstId, "reader")).status).toBe(
        403,
      );
      expect(
        (
          await db.pool.query(
            "SELECT count(*) FROM hr_private.monthly_dispatches",
          )
        ).rows[0].count,
      ).toBe("0");
      const replay = await call("/monthly/reports", "second", "POST", input);
      expect(replay.status).toBe(201);
      expect((await replay.json()).id).toBe(firstId);
      expect(
        (await call("/monthly/reports", "limited", "POST", input)).status,
      ).toBe(403);
      expect(
        (
          await call("/monthly/reports", "full", "POST", {
            ...input,
            comment: "Cambiar el envío anterior",
          })
        ).status,
      ).toBe(409);
    });
    it("una corrección posterior no reescribe archivos anteriores y exige revisar los datos nuevos", async () => {
      await db.pool.query(
        "UPDATE hr_private.notes SET data=jsonb_set(data,'{description}','\"Horario corregido\"') WHERE id=$1",
        [registered],
      );
      const current = await load(),
        p = current.month.people.find((p: any) => p.id === a);
      expect(isReviewed(p)).toBe(false);
      expect(studyNotes(p).some((n) => n.id === registered)).toBe(false);
      expect(
        monthlyDifferences(firstData, current.month).map((d) => d.id),
      ).toContain(a);
      expect(
        (
          await call(`/monthly/${period}/employees/${a}`, "second", "PUT", {
            ...check,
            expectedVersion: 1,
          })
        ).status,
      ).toBe(200);
      expect(
        isReviewed((await load()).month.people.find((p: any) => p.id === a)),
      ).toBe(false);
      expect(
        (
          await call(`/monthly/${period}/employees/${a}`, "second", "PUT", {
            ...check,
            expectedVersion: 1,
            comment: "Intentar validar con datos viejos",
          })
        ).status,
      ).toBe(409);
      const old = await (
        await call(`/monthly/reports/${firstId}/export?kind=notes`)
      ).text();
      expect(old).toContain("Cambio acordado");
      expect(old).not.toContain("Horario corregido");
      check = {
        ...check,
        sourceHash: p.sourceHash,
        expectedVersion: 1,
        comment: "Revisado después de la corrección",
      };
      expect(
        (
          await call(
            `/monthly/${period}/employees/${a}`,
            "second",
            "PUT",
            check,
          )
        ).status,
      ).toBe(200);
      const next = await load();
      const r = await call("/monthly/reports", "second", "POST", {
        period,
        requestId: randomUUID(),
        expectedFingerprint: next.month.fingerprint,
        comment: "Segunda versión",
      });
      expect(r.status).toBe(201);
      expect((await r.json()).revision).toBe(firstRevision + 1);
      expect(
        (await (await call("/monthly/reports/" + firstId)).json()).month,
      ).toEqual(firstData);
    });
    it("rechaza una revisión concurrente sin perder la versión ganadora y no duplica una respuesta perdida", async () => {
      const initial = await load(),
        p = initial.month.people.find((p: any) => p.id === a),
        base = {
          ...check,
          sourceHash: p.sourceHash,
          expectedVersion: p.check.version,
        };
      const r = await Promise.all([
        call(`/monthly/${period}/employees/${a}`, "full", "PUT", {
          ...base,
          comment: "Responsable uno",
        }),
        call(`/monthly/${period}/employees/${a}`, "second", "PUT", {
          ...base,
          comment: "Responsable dos",
        }),
      ]);
      expect(r.map((r) => r.status).sort()).toEqual([200, 409]);
      const current = await load(),
        input = {
          period,
          requestId: randomUUID(),
          expectedFingerprint: current.month.fingerprint,
          comment: "Reintento concurrente",
        };
      const results = await Promise.all([
        call("/monthly/reports", "full", "POST", input),
        call("/monthly/reports", "second", "POST", input),
      ]);
      expect(results.some((r) => r.status === 201)).toBe(true);
      expect(results.every((r) => [201, 409].includes(r.status))).toBe(true);
      const retry = await call("/monthly/reports", "second", "POST", input);
      expect(retry.status).toBe(201);
      const result = await retry.json();
      expect(
        (
          await db.pool.query(
            "SELECT count(*) FROM hr_private.monthly_reports WHERE request_id=$1",
            [input.requestId],
          )
        ).rows[0].count,
      ).toBe("1");
      expect(
        (
          await call("/monthly/reports", "full", "POST", {
            ...input,
            requestId: randomUUID(),
            expectedFingerprint: "0".repeat(64),
          })
        ).status,
      ).toBe(409);
      expect(result.id).toBeTruthy();
    });
    it("marca la entrega de una versión expresamente, una sola vez, sin impedir seguir cargando", async () => {
      expect(
        (
          await call(`/monthly/reports/${firstId}/delivered`, "full", "POST", {
            note: "Enviado manualmente al estudio",
          })
        ).status,
      ).toBe(204);
      expect(
        (
          await call(
            `/monthly/reports/${firstId}/delivered`,
            "second",
            "POST",
            { note: "Reintento" },
          )
        ).status,
      ).toBe(204);
      const data = await load(),
        v = data.versions.find((v: any) => v.id === firstId);
      expect(v.delivered.note).toBe("Enviado manualmente al estudio");
      expect(v.delivered.by).toBe("full");
      expect(
        (
          await db.pool.query(
            "SELECT count(*) FROM hr_private.events WHERE action='Versión mensual marcada como entregada'",
          )
        ).rows[0].count,
      ).toBe("1");
      expect((await call("/employees/" + a)).status).toBe(200);
    });
    it("incluye revisiones, versiones y entregas en respaldo v5 y sigue verificando v3", async () => {
      const before = new Set(await readdir(directory));
      await backup.runHrBackupNow();
      const file = await readFile(
        path.join(
          directory,
          (await readdir(directory)).find(
            (f) => !before.has(f) && f.endsWith(".hrbackup"),
          )!,
        ),
      );
      const payload = backup.decryptHrBackup(file, key);
      expect(payload.version).toBe(5);
      expect((await backup.verifyHrBackup(file, key)).tables).toBe(21);
      for (const table of [
        "monthly_checks",
        "monthly_reports",
        "monthly_dispatches",
      ])
        expect(
          payload.snapshot.tables.find((t) => t.name === table)?.rows.length,
        ).toBeGreaterThan(0);
      const old = {
        ...payload,
        version: 3,
        snapshot: {
          ...payload.snapshot,
          tables: payload.snapshot.tables.filter(
            (t) =>
              ![
                "monthly_checks",
                "monthly_reports",
                "monthly_dispatches", "attachments", "attachment_contents",
              ].includes(t.name),
          ),
        },
      };
      expect(
        (await backup.verifyHrBackup(backup.encryptHrBackup(old, key), key))
          .tables,
      ).toBe(16);
    });
  },
  60000,
);
