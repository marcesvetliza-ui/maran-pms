import express from "express";
import http from "node:http";
import pg from "pg";
import { randomUUID, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import {
  HR_MANAGER_ROLE,
  HR_MANAGER_ROLE_NAME,
  HR_MANAGER_PERMISSIONS,
} from "@shared/user-roles";
const testUrl = process.env.CUSTOM_ROLES_TEST_DATABASE_URL;
if (testUrl) {
  const url = new URL(testUrl);
  if (
    url.hostname !== "127.0.0.1" ||
    !url.pathname.startsWith("/custom_roles_test_") ||
    testUrl !== process.env.DATABASE_URL
  )
    throw Error("Esta prueba exige su base local descartable explícita");
}
describe.skipIf(!testUrl)(
  "Roles personalizados: usuarios y permisos reales",
  () => {
    let pool: pg.Pool,
      server: http.Server,
      endpoint: string,
      directory: string,
      adminCookie = "",
      hrCookie = "",
      createdRole: string,
      hrUser: string;
    let before: Array<any>;
    const password = randomUUID();
    const realFetch = globalThis.fetch;
    async function api(
      method: string,
      url: string,
      body?: unknown,
      cookie = adminCookie,
    ) {
      const r = await fetch(endpoint + url, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return {
        status: r.status,
        body: r.status === 204 ? null : await r.json(),
        cookie: r.headers.get("set-cookie")?.split(";")[0],
      };
    }
    beforeAll(async () => {
      vi.stubEnv("SESSION_SECRET", randomUUID());
      vi.stubEnv("OPENAI_API_KEY", "unused-local-test");
      vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "unused-local-test");
      vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "http://127.0.0.1:1");
      vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
        const u = new URL(
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url,
        );
        if (u.hostname !== "127.0.0.1")
          throw Error("No se permiten conexiones externas en estas pruebas");
        return realFetch(input, init);
      });
      pool = new pg.Pool({ connectionString: testUrl });
      const { setupAuth, hashPassword } = await import("../auth");
      await pool.query(
        "INSERT INTO system_users(id,username,password,email,full_name,role,is_active,created_at) VALUES($1,'roles.admin',$2,'admin@example.invalid','Administrador de prueba','admin','true',now())",
        [randomUUID(), await hashPassword(password)],
      );
      before = (
        await pool.query(
          "SELECT role,resource_key FROM role_permissions WHERE role NOT LIKE 'custom_%' ORDER BY role,resource_key",
        )
      ).rows;
      await (await import("../permissions")).loadRolePermissionsCache();
      directory = await mkdtemp(path.join(tmpdir(), "custom-roles-backup-"));
      vi.stubEnv("HR_BACKUP_DIRECTORY", directory);
      vi.stubEnv("HR_BACKUP_KEY", randomBytes(32).toString("base64"));
      vi.stubEnv("HR_BACKUP_STORAGE_DURABLE", "true");
      await (await import("../hr/backup")).runHrBackupNow();
      const app = express();
      app.use(express.json());
      setupAuth(app);
      server = http.createServer(app);
      await (await import("../routes")).registerRoutes(server, app);
      await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve),
      );
      endpoint = "http://127.0.0.1:" + (server.address() as any).port;
      const login = await api(
        "POST",
        "/api/auth/login",
        { username: "roles.admin", password },
        "",
      );
      expect(login.status).toBe(200);
      adminCookie = login.cookie!;
    }, 60000);
    afterAll(async () => {
      if (server) {
        server.closeAllConnections();
        await new Promise<void>((r) => server.close(() => r()));
      }
      await pool?.end();
      await (await import("../db")).pool.end();
      if (directory) await rm(directory, { recursive: true, force: true });
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    });
    it("el rol HR existe con sus permisos iniciales sin cambiar los roles originales", async () => {
      const catalog = await api("GET", "/api/admin/role-permissions");
      expect(catalog.status).toBe(200);
      expect(catalog.body.roles).toContain(HR_MANAGER_ROLE);
      expect(catalog.body.roleLabels[HR_MANAGER_ROLE]).toBe(
        HR_MANAGER_ROLE_NAME,
      );
      const grants = catalog.body.grants
        .filter((r: any) => r.role === HR_MANAGER_ROLE)
        .map((r: any) => r.resourceKey)
        .sort();
      expect(grants).toEqual([...HR_MANAGER_PERMISSIONS].sort());
    });
    it("crea roles independientes, rechaza nombres duplicados/reservados e identidades manipuladas", async () => {
      const r = await api("POST", "/api/admin/roles", {
        name: "  Equipo   Prueba  ",
        resourceKeys: ["sidebar:/rrhh"],
      });
      expect(r.status).toBe(201);
      createdRole = r.body.id;
      expect(createdRole).toMatch(/^custom_/);
      expect(r.body.name).toBe("Equipo Prueba");
      expect(
        (await api("POST", "/api/admin/roles", { name: "equipo prueba" }))
          .status,
      ).toBe(409);
      expect(
        (await api("POST", "/api/admin/roles", { name: "Administrador" }))
          .status,
      ).toBe(409);
      expect(
        (
          await api("POST", "/api/admin/roles", {
            name: "Otro rol",
            id: "admin",
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await api("POST", "/api/admin/roles", {
            name: "Otro rol",
            resourceKeys: ["api:invalid"],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await api("POST", "/api/admin/roles", {
            name: "Otro rol",
            resourceKeys: ["api:admin:users"],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await api("POST", "/api/admin/role-permissions/grant", {
            role: createdRole,
            resourceKey: "api:hr:edit",
          })
        ).status,
      ).toBe(204);
      expect(
        (
          await api("POST", "/api/admin/role-permissions/grant", {
            role: createdRole,
            resourceKey: "api:admin:users",
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await pool.query(
            "SELECT role,resource_key FROM role_permissions WHERE role NOT LIKE 'custom_%' ORDER BY role,resource_key",
          )
        ).rows,
      ).toEqual(before);
    });
    it("el rol se puede asignar en altas y cambios; rechaza roles inexistentes", async () => {
      const r = await api("POST", "/api/admin/users", {
        username: "roles.hr",
        password,
        email: "hr@example.invalid",
        fullName: "Responsable de prueba",
        role: HR_MANAGER_ROLE,
        isActive: "true",
      });
      expect(r.status).toBe(201);
      hrUser = r.body.id;
      expect(r.body.password).toBeUndefined();
      expect(
        (
          await api("PATCH", "/api/admin/users/" + hrUser, {
            role: "custom_missing",
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await api("PATCH", "/api/admin/users/" + hrUser, {
            role: createdRole,
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await api("PATCH", "/api/admin/users/" + hrUser, {
            role: HR_MANAGER_ROLE,
          })
        ).status,
      ).toBe(200);
      const roles = await api("GET", "/api/roles");
      expect(roles.body.find((r: any) => r.id === createdRole).name).toBe(
        "Equipo Prueba",
      );
    });
    it("login real de HR opera legajos, contratos, asistencia y configuración de su módulo", async () => {
      const login = await api(
        "POST",
        "/api/auth/login",
        { username: "roles.hr", password },
        "",
      );
      expect(login.status).toBe(200);
      hrCookie = login.cookie!;
      const perms = await api(
        "GET",
        "/api/permissions/mine",
        undefined,
        hrCookie,
      );
      expect(perms.body.resourceKeys.sort()).toEqual(
        [...HR_MANAGER_PERMISSIONS].sort(),
      );
      for (const url of [
        "/api/hr/dashboard",
        "/api/hr/employees",
        "/api/hr/requirements",
        "/api/hr/scopes",
        "/api/hr/attendance/report",
      ])
        expect((await api("GET", url, undefined, hrCookie)).status).toBe(200);
      const e = await api(
        "POST",
        "/api/hr/employees",
        {
          fileNumber: "ROLE-HR-1",
          firstName: "Persona",
          lastName: "Sintética",
          sector: "Recepción",
          effectiveOn: "2025-01-01",
        },
        hrCookie,
      );
      expect(e.status).toBe(201);
      expect(
        (
          await api(
            "POST",
            `/api/hr/employees/${e.body.id}/contracts`,
            {
              kind: "Extra",
              startsOn: "2027-01-01",
              endsOn: "2027-01-02",
              position: "Prueba",
            },
            hrCookie,
          )
        ).status,
      ).toBe(201);
    });
    it("HR no obtiene accesos a usuarios, roles, Caja o facturación por una URL directa", async () => {
      for (const url of [
        "/api/admin/users",
        "/api/admin/role-permissions",
        "/api/dashboard/inhouse",
        "/api/invoices",
        "/api/cash/shifts",
      ])
        expect((await api("GET", url, undefined, hrCookie)).status).toBe(403);
      expect(
        (
          await api(
            "POST",
            "/api/admin/roles",
            { name: "Escalamiento" },
            hrCookie,
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await api(
            "POST",
            "/api/admin/users",
            { username: "intruso", role: "admin", password },
            hrCookie,
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await api(
            "POST",
            "/api/pos-configs",
            { nombre: "No permitido", numero: 9999 },
            hrCookie,
          )
        ).status,
      ).toBe(403);
    });
    it("las revocaciones del rol HR y todos los permisos existentes sobreviven al reinicio de la siembra", async () => {
      await api("POST", "/api/admin/role-permissions/revoke", {
        role: HR_MANAGER_ROLE,
        resourceKey: "api:hr:export",
      });
      await (await import("../userRoles")).ensureCustomRolesSchema();
      await (await import("../permissions")).loadRolePermissionsCache();
      expect(
        (
          await pool.query(
            "SELECT 1 FROM role_permissions WHERE role=$1 AND resource_key='api:hr:export'",
            [HR_MANAGER_ROLE],
          )
        ).rowCount,
      ).toBe(0);
      expect(
        (
          await pool.query(
            "SELECT role,resource_key FROM role_permissions WHERE role NOT LIKE 'custom_%' ORDER BY role,resource_key",
          )
        ).rows,
      ).toEqual(before);
      const cache = await import("../permissions");
      expect(cache.hasPermission(HR_MANAGER_ROLE, "api:hr:export")).toBe(false);
      expect(cache.hasPermission(HR_MANAGER_ROLE, "api:hr:edit")).toBe(true);
    });
  },
);
