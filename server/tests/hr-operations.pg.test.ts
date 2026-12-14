import pg from "pg";
import express from "express";
import type { Server } from "node:http";
import { randomUUID, randomBytes } from "node:crypto";
import { mkdtemp, rm, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, afterAll, it, expect, describe, vi } from "vitest";
import { HR_ACCESS } from "@shared/hr";
vi.mock("../permissions", () => ({
  hasPermission: (role: string, key: string) =>
    role === "full" ||
    role === "approver" ||
    (role === "limited" &&
      [
        HR_ACCESS.view,
        HR_ACCESS.attendance,
        HR_ACCESS.attendanceWrite,
      ].includes(key as any)) ||
    (role === "read" && key === HR_ACCESS.view),
}));
const connection = process.env.DATABASE_URL;
const enabled =
  !!connection &&
  process.env.ALLOW_DESTRUCTIVE_PG_TESTS === "true" &&
  ["localhost", "127.0.0.1"].includes(new URL(connection!).hostname);
describe.skipIf(!enabled)("Dashboard, contratos y fichadas RRHH", () => {
  let admin: pg.Pool,
    database: string,
    directory: string,
    server: Server,
    endpoint: string;
  let db: typeof import("../db"), backup: typeof import("../hr/backup");
  let first: string,
    other: string,
    source: string,
    token: string,
    day: string,
    originalDay: string;
  const actor = {
    full: randomUUID(),
    approver: randomUUID(),
    limited: randomUUID(),
    read: randomUUID(),
  };
  const call = (url: string, role = "full", method = "GET", body?: unknown) =>
    fetch(endpoint + "/api/hr" + url, {
      method,
      headers: { "Content-Type": "application/json", "x-fixture-role": role },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const ingest = (key: string, records: unknown[]) =>
    fetch(endpoint + "/api/hr/clock-ingest", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + key,
      },
      body: JSON.stringify({ records }),
    });
  const record = (
    externalId: string,
    code = "001",
    direction = "in",
    minutes = 60,
  ) => ({
    externalId,
    code,
    at: new Date(Date.now() - minutes * 60000).toISOString(),
    direction,
  });
  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: connection });
    database = "hr_operations_" + randomUUID().replaceAll("-", "") + "_test";
    await admin.query(`CREATE DATABASE "${database}"`);
    const url = new URL(connection!);
    url.pathname = "/" + database;
    vi.stubEnv("DATABASE_URL", url.toString());
    directory = await mkdtemp(path.join(tmpdir(), "hr-operations-"));
    vi.stubEnv("HR_BACKUP_DIRECTORY", directory);
    vi.stubEnv("HR_BACKUP_KEY", randomBytes(32).toString("base64"));
    vi.stubEnv("HR_BACKUP_STORAGE_DURABLE", "true");
    db = await import("../db");
    await db.pool.query(
      "CREATE TABLE system_users(id varchar PRIMARY KEY,username text,full_name text,is_active text,role text)",
    );
    for (const [role, id] of Object.entries(actor))
      await db.pool.query(
        "INSERT INTO system_users VALUES($1,$2,$2,'true',$2)",
        [id, role],
      );
    await (await import("../hr/schema")).ensureHrSchema();
    backup = await import("../hr/backup");
    await backup.runHrBackupNow();
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const role = req.header("x-fixture-role");
      Object.defineProperty(req, "isAuthenticated", { value: () => !!role });
      Object.defineProperty(req, "session", { value: {} });
      if (role)
        req.user = {
          id: actor[role as keyof typeof actor],
          role,
          username: role,
          fullName: role,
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
    const address = server.address() as any;
    endpoint = "http://127.0.0.1:" + address.port;
    day = (await import("../hr/routes")).today();
    const make = async (suffix: string, sector: string) => {
      const r = await call("/employees", "full", "POST", {
        fileNumber: "OPS-" + suffix,
        firstName: "Persona",
        lastName: suffix,
        sector,
        effectiveOn: "2025-01-01",
        hiredOn: "2025-01-01",
      });
      expect(r.status).toBe(201);
      return (await r.json()).id;
    };
    first = await make("uno", "Spa");
    other = await make("dos", "Recepción");
    await db.pool.query(
      "INSERT INTO hr_private.scopes(user_id,sectors) VALUES($1,$2)",
      [actor.limited, ["Spa"]],
    );
  }, 60000);
  afterAll(async () => {
    if (server)
      await new Promise<void>((resolve) => server.close(() => resolve()));
    if (db) await db.pool.end();
    if (admin) {
      await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);
      await admin.end();
    }
    if (directory) await rm(directory, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });
  it("respeta alcance y confidencialidad en novedades del dashboard", async () => {
    for (const [type, kind, confidential, description] of [
      ["Certificado", "anotacion", true, "Texto clínico reservado"],
      ["Vacaciones", "solicitud", false, "Solicitud no aprobada"],
      ["Seguimiento", "anotacion", false, "Revisar legajo"],
    ] as const) {
      expect(
        (
          await call(`/employees/${first}/notes`, "full", "POST", {
            type,
            kind,
            confidential,
            startOn: day,
            endOn: day,
            description,
            responsibleId: actor.full,
          })
        ).status,
      ).toBe(201);
    }
    const full = await (await call("/dashboard")).json();
    expect(full.notes.map((n: any) => n.type)).toContain("Certificado");
    expect(full.notes.map((n: any) => n.type)).not.toContain("Vacaciones");
    expect(JSON.stringify(full)).not.toContain("Texto clínico");
    const limited = await (await call("/dashboard", "limited")).json();
    expect(limited.people.map((p: any) => p.id)).toEqual([first]);
    expect(limited.notes.map((n: any) => n.type)).not.toContain("Certificado");
    expect(limited.people.some((p: any) => p.id === other)).toBe(false);
    const read = await (await call("/dashboard", "read")).json();
    expect(read.attendanceVisible).toBe(false);
    expect(read.attendance).toEqual([]);
  });
  it("registra contratos futuros, detecta edición concurrente y conserva el legajo al desactivar", async () => {
    const input = {
      kind: "Extra",
      startsOn: "2027-01-01",
      endsOn: "2027-01-20",
      position: "Evento",
    };
    const r = await call(
      `/employees/${first}/contracts`,
      "full",
      "POST",
      input,
    );
    expect(r.status).toBe(201);
    const c = await r.json();
    expect(
      (
        await call(`/employees/${first}/contracts/${c.id}`, "full", "PUT", {
          ...input,
          position: "Otro",
          expectedVersion: 0,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call(`/employees/${first}/contracts/${c.id}`, "full", "PUT", {
          ...input,
          expectedVersion: 0,
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await call(
          `/employees/${first}/contracts/${c.id}/retire`,
          "full",
          "PUT",
          { expectedVersion: 1 },
        )
      ).status,
    ).toBe(204);
    expect(
      (
        await db.pool.query(
          "SELECT ended_on FROM hr_private.employees WHERE id=$1",
          [first],
        )
      ).rows[0].ended_on,
    ).toBe(null);
    expect(
      (await call(`/employees/${first}/contracts`, "read", "POST", input))
        .status,
    ).toBe(403);
    const contractHistory = (
      await db.pool.query(
        "SELECT data FROM hr_private.events WHERE employee_id=$1 AND action='Contrato actualizado'",
        [first],
      )
    ).rows[0].data;
    expect(contractHistory.previousPosition).toBe("Evento");
    expect(contractHistory.position).toBe("Otro");
  });
  it("planifica turnos nocturnos y bloquea superposiciones sin tocar fichadas", async () => {
    const input = {
      startsAt: "2027-01-01T22:00:00-03:00",
      endsAt: "2027-01-02T06:00:00-03:00",
    };
    expect(
      (await call(`/employees/${first}/shifts`, "limited", "POST", input))
        .status,
    ).toBe(201);
    expect(
      (await call(`/employees/${first}/shifts`, "limited", "POST", input))
        .status,
    ).toBe(409);
    expect(
      (await call(`/employees/${other}/shifts`, "limited", "POST", input))
        .status,
    ).toBe(404);
    const d = await (await call("/dashboard?date=2027-01-02")).json();
    expect(d.shifts).toHaveLength(1);
    expect(d.attendance.some((a: any) => a.present)).toBe(false);
  });
  it("vincula códigos, previsualiza sin escribir y rechaza lotes con referencias desconocidas de forma atómica", async () => {
    const r = await call("/clock-sources", "full", "POST", {
      name: "Lector de prueba",
    });
    expect(r.status).toBe(201);
    const s = await r.json();
    source = s.id;
    token = s.token;
    expect(
      (
        await call(`/clock-sources/${source}/identities`, "full", "PUT", {
          code: "001",
          employeeId: first,
        })
      ).status,
    ).toBe(204);
    const punch = record("first");
    // The fixture is one hour old and may belong to yesterday in Argentina.
    // History is a daily view: request the original's day, not the wall-clock day.
    originalDay = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "America/Argentina/Buenos_Aires",
    }).format(new Date(punch.at));
    expect(
      (
        await call("/attendance/import/preview", "full", "POST", {
          sourceId: source,
          records: [punch],
        })
      ).status,
    ).toBe(200);
    expect(
      (await db.pool.query("SELECT * FROM hr_private.clock_events")).rowCount,
    ).toBe(0);
    expect(
      (await ingest(token, [punch, record("unknown", "999")])).status,
    ).toBe(400);
    expect(
      (await db.pool.query("SELECT * FROM hr_private.clock_events")).rowCount,
    ).toBe(0);
    const imported = await ingest(token, [punch, punch]);
    expect(await imported.json()).toEqual({ inserted: 1, duplicates: 1 });
    expect(await (await ingest(token, [punch])).json()).toEqual({
      inserted: 0,
      duplicates: 1,
    });
    expect((await ingest(token, [{ ...punch, direction: "out" }])).status).toBe(
      409,
    );
    expect(
      (await call("/clock-sources", "limited", "POST", { name: "Forbidden" }))
        .status,
    ).toBe(403);
    const data = await (await call("/dashboard")).json();
    expect(
      data.attendance.find((a: any) => a.employeeId === first).present,
    ).toBe(true);
  });
  it("originales inmutables; correcciones requieren otro aprobador y admiten revocación auditada", async () => {
    const [event] = (
      await db.pool.query("SELECT id FROM hr_private.clock_events")
    ).rows;
    expect(
      (
        await call(
          `/employees/${first}/attendance/corrections`,
          "limited",
          "POST",
          {
            targetId: event.id,
            at: null,
            direction: null,
            reason: "Registro duplicado de prueba",
          },
        )
      ).status,
    ).toBe(201);
    const correction = (
      await db.pool.query("SELECT id FROM hr_private.clock_adjustments")
    ).rows[0];
    expect(
      (
        await call(
          `/employees/${first}/attendance/corrections/${correction.id}`,
          "limited",
          "PUT",
          { state: "aprobada" },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await call(
          `/employees/${first}/attendance/corrections/${correction.id}`,
          "full",
          "PUT",
          { state: "aprobada" },
        )
      ).status,
    ).toBe(204);
    expect(
      (await db.pool.query("SELECT id FROM hr_private.clock_events")).rowCount,
    ).toBe(1);
    expect(
      (await (await call("/dashboard")).json()).attendance.find(
        (a: any) => a.employeeId === first,
      ).present,
    ).toBe(false);
    expect(
      (
        await call(
          `/employees/${first}/attendance/corrections/${correction.id}/revoke`,
          "full",
          "PUT",
          { reason: "Verificación posterior" },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await call(
          `/employees/${first}/attendance/corrections/${correction.id}/revoke`,
          "approver",
          "PUT",
          { reason: "Verificación posterior" },
        )
      ).status,
    ).toBe(204);
    expect(
      (await (await call("/dashboard")).json()).attendance.find(
        (a: any) => a.employeeId === first,
      ).present,
    ).toBe(true);
    expect(
      (
        await call(
          `/employees/${first}/attendance/corrections`,
          "limited",
          "POST",
          {
            targetId: event.id,
            at: null,
            direction: null,
            reason: "Nueva revisión solicitada",
          },
        )
      ).status,
    ).toBe(201);
  });
  it("recepción vieja no confirma presencia, exporta el día y permite revocar la clave del agente", async () => {
    await db.pool.query(
      "UPDATE hr_private.clock_sources SET last_received_at=now()-interval '20 minutes' WHERE id=$1",
      [source],
    );
    const d = await (await call("/dashboard")).json();
    const a = d.attendance.find((a: any) => a.employeeId === first);
    expect(a.present).toBe(false);
    expect(a.anomalies.join(" ")).toContain("desactualizada");
    expect((await call("/attendance/export", "limited")).status).toBe(403);
    expect((await call("/attendance/export")).status).toBe(200);
    const r = await call(`/clock-sources/${source}`, "full", "PUT", {
      active: true,
      rotate: true,
    });
    const rotated = await r.json();
    expect((await ingest(token, [record("last")])).status).toBe(401);
    token = rotated.token;
    expect(
      (await ingest(token, [record("second", "001", "out", 10)])).status,
    ).toBe(200);
    expect(
      (await call(`/clock-sources/${source}`, "full", "PUT", { active: false }))
        .status,
    ).toBe(200);
    expect((await ingest(token, [record("third")])).status).toBe(401);
  });
  it("limita períodos, mantiene el alcance y permite consultar originales y decisiones", async () => {
    expect(
      (await call("/attendance/report?from=2025-01-01&to=2025-03-01")).status,
    ).toBe(400);
    const r = await call(`/attendance/report?from=${day}&to=${day}`, "limited");
    expect(r.status).toBe(200);
    const d = await r.json();
    expect(d.records.map((r: any) => r.employeeId)).toEqual([first]);
    expect(
      (await call(`/employees/${other}/attendance/history`, "limited")).status,
    ).toBe(404);
    const history = await (
      await call(`/employees/${first}/attendance/history?date=${originalDay}`)
    ).json();
    expect(history.originals.length).toBeGreaterThanOrEqual(1);
    expect(history.corrections.map((r: any) => r.state)).toContain("revocada");
    const fullRequest = await call(
      `/employees/${first}/attendance/corrections`,
      "full",
      "POST",
      {
        targetId: null,
        at: new Date(Date.now() - 5000).toISOString(),
        direction: "out",
        reason: "Prueba de autoría separada",
      },
    );
    expect(fullRequest.status).toBe(201);
    const c = (
      await db.pool.query(
        "SELECT id FROM hr_private.clock_adjustments WHERE actor_id=$1 AND state='pendiente'",
        [actor.full],
      )
    ).rows[0];
    expect(
      (
        await call(
          `/employees/${first}/attendance/corrections/${c.id}`,
          "full",
          "PUT",
          { state: "aprobada" },
        )
      ).status,
    ).toBe(403);
    await db.pool.query(
      "UPDATE hr_private.employees SET file_number=' =1+1' WHERE id=$1",
      [first],
    );
    const csv = await (
      await call("/attendance/report/export?from=" + day + "&to=" + day)
    ).text();
    expect(csv).toContain("' =1+1");
  });
  it("la carga revisada no pisa un vínculo que otra persona guardó y conserva la edición individual", async () => {
    const created = await call("/clock-sources", "full", "POST", { name: "Reloj de revisión sintético" });
    expect(created.status).toBe(201);
    const id = (await created.json()).id;
    const path = `/clock-sources/${id}/identities`;
    expect((await call(path,"full","PUT",{code:"GUARD-1",employeeId:first,expectedEmployeeId:null})).status).toBe(204);
    expect((await call(path,"full","PUT",{code:"GUARD-1",employeeId:first,expectedEmployeeId:null})).status).toBe(204);
    expect((await call(path,"full","PUT",{code:"GUARD-1",employeeId:other,expectedEmployeeId:null})).status).toBe(409);
    expect(await (await call(path)).json()).toEqual([{code:"GUARD-1",employeeId:first}]);
    expect((await call(path,"full","PUT",{code:"GUARD-1",employeeId:other})).status).toBe(204);
  });
  it("serializa dos altas simultáneas del mismo código sin reasignarlo silenciosamente", async () => {
    const created = await call("/clock-sources", "full", "POST", { name: "Reloj concurrente sintético" });
    const id = (await created.json()).id;
    const path = `/clock-sources/${id}/identities`;
    const result = await Promise.all([first,other].map(employeeId=>call(path,"full","PUT",{code:"GUARD-RACE",employeeId,expectedEmployeeId:null})));
    expect(result.map(r=>r.status).sort()).toEqual([204,409]);
    const identities = await (await call(path)).json();
    expect(identities).toHaveLength(1);
    expect([first,other]).toContain(identities[0].employeeId);
  });
  it("incluye las 21 tablas en respaldo v5 y verifica también las copias anteriores v1", async () => {
    await backup.runHrBackupNow();
    const files = (await readdir(directory))
      .filter((f) => f.endsWith(".hrbackup"))
      .sort();
    const file = await readFile(path.join(directory, files.at(-1)!)),
      key = Buffer.from(process.env.HR_BACKUP_KEY!, "base64");
    const payload = backup.decryptHrBackup(file, key);
    expect(payload.version).toBe(5);
    expect(payload.snapshot.tables).toHaveLength(21);
    expect((await backup.verifyHrBackup(file, key)).tables).toBe(21);
    const legacy = {
      ...payload,
      version: 1,
      snapshot: {
        ...payload.snapshot,
        tables: payload.snapshot.tables.filter((t) =>
          [
            "employees",
            "requirements",
            "scopes",
            "links",
            "notes",
            "submissions",
            "events",
          ].includes(t.name),
        ),
      },
    };
    const old = backup.encryptHrBackup(legacy, key);
    expect((await backup.verifyHrBackup(old, key)).tables).toBe(7);
    expect(
      (await db.pool.query("SELECT * FROM hr_private.clock_events")).rowCount,
    ).toBe(2);
    const counts = await Promise.all(
      payload.snapshot.tables.map(
        async (t) =>
          (
            await db.pool.query(
              `SELECT count(*)::int AS n FROM hr_private."${t.name}"`,
            )
          ).rows[0].n,
      ),
    );
    await db.pool.query(
      `TRUNCATE ${payload.snapshot.tables.map((t) => 'hr_private."' + t.name + '"').join(",")} RESTART IDENTITY CASCADE`,
    );
    await backup.restoreHrBackupIntoEmptySchema(file, key);
    const recovered = await Promise.all(
      payload.snapshot.tables.map(
        async (t) =>
          (
            await db.pool.query(
              `SELECT count(*)::int AS n FROM hr_private."${t.name}"`,
            )
          ).rows[0].n,
      ),
    );
    expect(recovered).toEqual(counts);
  });
});
