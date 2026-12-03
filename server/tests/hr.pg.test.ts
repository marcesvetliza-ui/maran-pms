import express from "express";
import type { Server } from "node:http";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { HR_ACCESS } from "@shared/hr";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const access = vi.hoisted(() => new Map<string, Set<string>>());
vi.mock("../permissions", () => ({
  hasPermission: (role: string, permission: string) => access.get(role)?.has(permission) ?? false,
}));

describe.skipIf(!process.env.DATABASE_URL)("RRHH · API sobre PostgreSQL", () => {
  let db: typeof import("../db").db;
  let server: Server | undefined;
  let base: string;
  let backupDirectory: string;
  const prefix = "rrhh-" + randomUUID().slice(0, 12);
  const userIds = {
    full: prefix + "-full", limited: prefix + "-limited", read: prefix + "-read",
    approver: prefix + "-approve", operational: prefix + "-operational",
  };
  const employeeIds = new Set<string>();
  const requirementIds = new Set<string>();

  beforeAll(async () => {
    ({ db } = await import("../db"));
    const { ensureHrSchema } = await import("../hr/schema");
    const { registerHrRoutes } = await import("../hr/routes");
    await ensureHrSchema();
    backupDirectory = await mkdtemp(path.join(tmpdir(), "hr-api-backup-"));
    vi.stubEnv("HR_BACKUP_DIRECTORY", backupDirectory);
    vi.stubEnv("HR_BACKUP_KEY", randomBytes(32).toString("base64"));
    vi.stubEnv("HR_BACKUP_STORAGE_DURABLE", "true");
    await (await import("../hr/backup")).runHrBackupNow();
    for (const id of Object.values(userIds)) {
      await db.execute(sql`INSERT INTO system_users (id,username,email,full_name,role,created_at)
        VALUES (${id},${id},${id + "@example.invalid"},'Usuario sintético RRHH','reception',now())`);
    }
    access.set("full", new Set(Object.values(HR_ACCESS)));
    access.set("limited", new Set([HR_ACCESS.view, HR_ACCESS.edit, HR_ACCESS.export]));
    access.set("read", new Set([HR_ACCESS.view]));
    access.set("approver", new Set([HR_ACCESS.view, HR_ACCESS.approve]));
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const role = req.header("x-rrhh-fixture") as keyof typeof userIds | undefined;
      Object.defineProperty(req, "isAuthenticated", { value: () => !!role });
      Object.defineProperty(req, "session", { value: {} });
      if (role) req.user = {
        id: userIds[role], username: userIds[role], email: "fixture@example.invalid", fullName: "Usuario de prueba",
        role, department: null, phone: null, isActive: "true", totpEnabled: "false",
      };
      next();
    });
    registerHrRoutes(app);
    await new Promise<void>((resolve, reject) => {
      server = app.listen(0, "127.0.0.1", resolve);
      server.once("error", reject);
    });
    const address = server!.address();
    if (!address || typeof address === "string") throw new Error("No se pudo levantar la API de prueba");
    base = `http://127.0.0.1:${address.port}/api/hr`;
  });

  afterAll(async () => {
    if (server) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
    if (!db) return;
    for (const id of employeeIds) {
      for (const table of ["events", "links", "submissions", "notes"]) {
        await db.execute(sql`DELETE FROM ${sql.identifier("hr_private")}.${sql.identifier(table)} WHERE employee_id = ${id}`);
      }
      await db.execute(sql`DELETE FROM hr_private.employees WHERE id = ${id}`);
    }
    for (const id of requirementIds) await db.execute(sql`DELETE FROM hr_private.requirements WHERE id = ${id}`);
    for (const id of Object.values(userIds)) {
      await db.execute(sql`DELETE FROM hr_private.events WHERE actor_id = ${id}`);
      await db.execute(sql`DELETE FROM hr_private.scopes WHERE user_id = ${id}`);
      await db.execute(sql`DELETE FROM system_users WHERE id = ${id}`);
    }
    if (backupDirectory) await rm(backupDirectory, {recursive: true, force: true});
    vi.unstubAllEnvs();
  });

  function call(path: string, role?: keyof typeof userIds, method = "GET", body?: unknown) {
    return fetch(base + path, {
      method, headers: { ...(role ? { "x-rrhh-fixture": role } : {}), "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  const person = (suffix: string, sector = "Spa") => ({
    fileNumber: prefix + suffix, firstName: "Pat", lastName: "Ejemplo", sector, effectiveOn: "2025-06-01",
  });

  async function addPerson(input: ReturnType<typeof person> & {privateData?: object}) {
    const response = await call("/employees", "full", "POST", input);
    expect(response.status).toBe(201);
    const record = await response.json();
    employeeIds.add(record.id);
    return record;
  }

  async function scope(role: keyof typeof userIds, sectors: string[], ids: string[]) {
    expect((await call("/scopes", "full", "PUT", {
      userId: userIds[role], sectors, employeeIds: ids,
    })).status).toBe(204);
  }

  it("requiere permisos y aplica alcance por sector o persona en listado, detalle, escritura y exportación", async () => {
    const spa = await addPerson(person("-scope-spa"));
    const office = await addPerson(person("-scope-office", "Administración"));
    expect((await call("/employees")).status).toBe(401);
    expect((await call("/employees", "operational")).status).toBe(403);
    expect(await (await call("/employees", "read")).json()).toEqual([]);
    await scope("limited", ["Spa"], []);
    const list = await call("/employees?search=" + prefix, "limited");
    expect((await list.json()).map((value: {id:string}) => value.id)).toContain(spa.id);
    expect(list.headers.get("cache-control")).toBe("no-store");
    expect((await call("/employees/" + office.id, "limited")).status).toBe(404);
    expect((await call("/employees/" + spa.id, "limited", "PUT", {
      ...person("-scope-spa", "Administración"), expectedVersion: spa.version,
    })).status).toBe(403);
    await scope("read", [], [office.id]);
    expect((await call("/employees/" + office.id, "read")).status).toBe(200);
    expect((await call("/employees/" + spa.id, "read")).status).toBe(404);
    expect((await call("/employees", "read", "POST", person("-forbidden"))).status).toBe(403);
    expect((await call("/export", "read")).status).toBe(403);
    const exportBody = await (await call("/export?search=" + prefix, "limited")).text();
    expect(exportBody).toContain(spa.fileNumber);
    expect(exportBody).not.toContain(office.fileNumber);
  });

  it("valida identidad y vigencia, evita duplicados y conserva historial tras la baja", async () => {
    const input = person("-history");
    expect((await call("/employees", "full", "POST", {...input, effectiveOn: "2025-02-30"})).status).toBe(400);
    expect((await call("/employees", "full", "POST", {...input, privateData: {cuil:"20-48285326-9"}})).status).toBe(400);
    const record = await addPerson({ ...input, privateData: { dni: "48285326", emergencyName: "Dato reservado sintético" } });
    expect((await call("/employees", "full", "POST", {...input, fileNumber: input.fileNumber.toUpperCase()})).status).toBe(409);
    expect((await call("/employees", "full", "POST", {...input, fileNumber: input.fileNumber + "-other", privateData: {dni:"48285326"}})).status).toBe(409);
    const cuilBody = "2348285326";
    const total = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2].reduce((sum, weight, index) => sum + weight * Number(cuilBody[index]), 0);
    const cuil = cuilBody + ((11 - total % 11) % 11);
    expect((await call("/employees", "full", "POST", {...input, fileNumber: input.fileNumber + "-cuil", privateData: {cuil}})).status).toBe(409);
    expect((await call("/employees/" + record.id + "/notes", "full", "POST", {
      type: "Seguimiento", kind: "anotacion", startOn: "2025-06-01", description: "Registro previo a la baja", responsibleId: userIds.full,
    })).status).toBe(201);
    await scope("limited", ["Spa"], []);
    const restricted = await (await call("/employees/" + record.id, "limited")).json();
    expect(restricted.privateData).toBeUndefined();
    expect(JSON.stringify(restricted)).not.toContain("Dato reservado");
    expect((await call("/employees/" + record.id, "limited", "PUT", {
      ...input, expectedVersion: record.version, privateData: {dni:null},
    })).status).toBe(403);
    const changeResponse = await call("/employees/" + record.id, "limited", "PUT", {
      ...input, effectiveOn: "2025-07-01", position: "Puesto de prueba", expectedVersion: record.version,
    });
    expect(changeResponse.status).toBe(200);
    const change = await changeResponse.json();
    expect((await call("/employees/" + record.id, "full", "PUT", {...input, expectedVersion: record.version})).status).toBe(409);
    expect((await call("/employees/" + record.id, "full", "PUT", {
      ...input, effectiveOn: "2025-08-01", endedOn: "2025-08-01", expectedVersion: change.version,
    })).status).toBe(200);
    const closed = await (await call("/employees/" + record.id, "full")).json();
    expect(closed.endedOn).toBe("2025-08-01");
    expect(closed.privateData.dni).toBe("48285326");
    expect(closed.notes).toHaveLength(1);
    expect(closed.history).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: "Alta de legajo", effectiveOn: "2025-06-01" }),
      expect.objectContaining({ action: "Cambio laboral", effectiveOn: "2025-07-01" }),
    ]));
    expect((await call("/employees/" + record.id + "/notes", "full", "POST", {
      type: "Seguimiento", kind: "anotacion", startOn: "2025-08-02", description: "Caso sintético", responsibleId: userIds.full,
    })).status).toBe(409);
    expect((await call("/employees/" + record.id, "full", "DELETE")).status).toBe(404);
  });

  it("separa anotaciones, aprobaciones, confidencialidad y presentación documental con historial", async () => {
    const record = await addPerson(person("-notes"));
    await scope("limited", ["Spa"], []);
    await scope("approver", [], [record.id]);
    const path = "/employees/" + record.id;
    const input = {type:"Vacaciones", kind:"solicitud", startOn:"2025-06-10", reviewOn:"2025-06-01",
      description:"Solicitud sintética", responsibleId:userIds.limited};
    expect((await call(path + "/notes", "limited", "POST", {...input,type:"Certificado"})).status).toBe(403);
    expect((await call(path + "/notes", "limited", "POST", input)).status).toBe(201);
    expect((await call(path + "/notes", "full", "POST", {...input,type:"Certificado",kind:"anotacion",description:"Reservada"})).status).toBe(201);
    const {notes} = await (await call(path, "limited")).json();
    expect(notes).toHaveLength(1);
    expect(notes[0].state).toBe("pendiente");
    const decisionPath = path + "/notes/" + notes[0].id + "/state";
    expect((await call(decisionPath, "limited", "PUT", {state:"aprobada"})).status).toBe(403);
    expect((await call(decisionPath, "approver", "PUT", {state:"rechazada"})).status).toBe(400);
    expect((await call(decisionPath, "approver", "PUT", {state:"aprobada"})).status).toBe(204);
    expect((await call(decisionPath, "approver", "PUT", {state:"rechazada",reason:"Prueba"})).status).toBe(409);
    expect((await call(decisionPath, "limited", "PUT", {state:"cerrada"})).status).toBe(204);
    const name = prefix + "-documento";
    expect((await call("/requirements", "full", "POST", {name,sector:"Spa",confidential:true})).status).toBe(201);
    const catalog = await (await call("/requirements", "full")).json();
    const item = catalog.find((row: {data:{name:string}}) => row.data.name === name);
    requirementIds.add(item.id);
    const docPath = path + "/submissions/" + item.id;
    expect((await call(docPath, "limited", "POST", {presentedOn:"2025-06-01"})).status).toBe(404);
    expect((await call(docPath, "full", "POST", {presentedOn:"2025-06-01",expiresOn:"2025-08-01",reference:"Control sintético"})).status).toBe(201);
    const pending = await (await call("/pending?search=" + prefix, "full")).json();
    expect(pending.documents).toEqual(expect.arrayContaining([expect.objectContaining({task:name, state:"vencido", employeeId:record.id})]));
    expect((await call("/requirements/" + item.id + "/retire", "full", "PUT", {})).status).toBe(204);
    const full = await (await call(path, "full")).json();
    expect(full.documents).toEqual(expect.arrayContaining([
      expect.objectContaining({id:item.id, applicable:false, history:expect.arrayContaining([expect.objectContaining({data:expect.objectContaining({reference:"Control sintético"})})])}),
    ]));
    const limited = await (await call(path, "limited")).json();
    expect(JSON.stringify(limited)).not.toMatch(/Control sintético|Reservada/);
    expect((await call("/audit", "limited")).status).toBe(403);
    const audit = await (await call("/audit", "full")).json();
    expect(audit).toEqual(expect.arrayContaining([expect.objectContaining({action:"Presentación documental registrada"})]));
    expect(JSON.stringify(audit)).not.toMatch(/Control sintético|Reservada/);
  });

  it("vincula la cuenta explícitamente sin modificar usuarios y no asigna un vínculo repetido", async () => {
    const first = await addPerson(person("-link-one"));
    const second = await addPerson(person("-link-two"));
    const link = {kind:"usuario", targetId:userIds.limited};
    expect((await call("/employees/" + first.id + "/link", "full", "PUT", link)).status).toBe(204);
    expect((await call("/employees/" + second.id + "/link", "full", "PUT", link)).status).toBe(409);
    const detail = await (await call("/employees/" + first.id, "full")).json();
    expect(detail.links).toContainEqual(link);
    const {rows} = await db.execute(sql`SELECT role FROM system_users WHERE id = ${userIds.limited}`);
    expect(rows[0].role).toBe("reception");
    expect((await call("/employees/" + first.id + "/link", "full", "PUT", {...link,targetId:null})).status).toBe(204);
  });
});
