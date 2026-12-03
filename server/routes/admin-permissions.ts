import { isCustomRole, CUSTOM_ROLE_ADMIN_ONLY } from "@shared/user-roles";
import type { Express } from "express";
import { registerAccommodationPermissionRoutes } from "../accommodationPermissions";
import { db } from "../db";
import { rolePermissions } from "@shared/schema";
import { requireRole } from "../auth";
import { audit } from "../audit";
import {
  createUserRole,
  isKnownUserRole,
  listCustomRoles,
  listRoleOptions,
  RoleInputError,
} from "../userRoles";
import { withDatabaseTransaction } from "../db";
import { ZodError } from "zod";
import {
  ALL_SYSTEM_ROLES,
  RESOURCE_KEY_LABELS,
  grantPermission,
  revokePermission,
  isRetiredResourceKey,
  loadRolePermissionsCache,
} from "../permissions";

const KNOWN_RESOURCE_KEYS = new Set(Object.keys(RESOURCE_KEY_LABELS));

/**
 * Etapa 2 del ABM de usuarios: endpoints admin-only para editar role_permissions.
 * La mutación en sí (grantPermission/revokePermission, con recarga del caché
 * en memoria) ya existía desde la Etapa 1 — acá solo se agrega la capa HTTP,
 * validación de entrada y auditoría.
 *
 * A propósito siguen con requireRole(["admin"]) hardcodeado en vez de
 * requirePermission("sidebar:/admin/permisos") (Etapa 3): si usaran su
 * propio resourceKey, un admin que se destilde a sí mismo por error en esta
 * misma pantalla se quedaría sin forma de revertirlo — ni por acá ni por la
 * UI, que dependen de este mismo endpoint. Este único módulo queda afuera
 * de la migración de Etapa 3 por esa razón.
 */
export function registerAdminPermissionsRoutes(app: Express) {
  registerAccommodationPermissionRoutes(app);
  app.get("/api/roles", async (req, res) => {
    if (!req.isAuthenticated() || req.session?.pending2FA) {
      res.sendStatus(401);
      return;
    }
    try {
      res.json(await listRoleOptions());
    } catch {
      res
        .status(503)
        .json({ error: "No se pudo consultar el catálogo de roles" });
    }
  });
  app.post("/api/admin/roles", requireRole(["admin"]), async (req, res) => {
    try {
      const role = await withDatabaseTransaction(async () => {
        const role = await createUserRole(
          req.body,
          req.user!.id,
          KNOWN_RESOURCE_KEYS,
        );
        await audit(req, "create", "permisos", `Rol creado: ${role.name}`, {
          entityType: "user_role",
          entityId: role.id,
        });
        return role;
      });
      await loadRolePermissionsCache();
      res.status(201).json(role);
    } catch (error) {
      if (error instanceof RoleInputError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      if (error instanceof ZodError) {
        res
          .status(400)
          .json({
            error: error.issues[0]?.message ?? "Revisá los datos del rol",
          });
        return;
      }
      const code = (error as any)?.cause?.code ?? (error as any)?.code;
      res
        .status(code === "23505" ? 409 : 500)
        .json({
          error:
            code === "23505"
              ? "Ya existe un rol con ese nombre"
              : "No se pudo crear el rol",
        });
    }
  });
  app.get(
    "/api/admin/role-permissions",
    requireRole(["admin"]),
    async (_req, res) => {
      try {
        const rows = await db
          .select({
            role: rolePermissions.role,
            resourceKey: rolePermissions.resourceKey,
          })
          .from(rolePermissions);
        const catalog = Object.entries(RESOURCE_KEY_LABELS)
          .filter(
            ([key]) =>
              ![
                "api:channex:config",
                "sidebar:/channex",
                "sidebar:/ota-channels",
              ].includes(key),
          )
          .map(([resourceKey, meta]) => ({
            resourceKey,
            ...meta,
          }));
        const custom = await listCustomRoles();
        res.json({
          roles: [...ALL_SYSTEM_ROLES, ...custom.map((r) => r.id)],
          roleLabels: Object.fromEntries(custom.map((r) => [r.id, r.name])),
          catalog,
          grants: rows.filter((row) => !isRetiredResourceKey(row.resourceKey)),
        });
      } catch (e: any) {
        res.status(500).json({ error: e.message });
      }
    },
  );

  app.post(
    "/api/admin/role-permissions/grant",
    requireRole(["admin"]),
    async (req, res) => {
      try {
        const { role, resourceKey } = req.body || {};
        if (!(await isKnownUserRole(role))) {
          return res.status(400).json({ error: "Rol desconocido" });
        }
        if (!KNOWN_RESOURCE_KEYS.has(resourceKey)) {
          return res.status(400).json({ error: "resourceKey desconocido" });
        }
        if (isCustomRole(role) && CUSTOM_ROLE_ADMIN_ONLY.has(resourceKey))
          return res
            .status(400)
            .json({ error: "Esa función está reservada al administrador" });
        await grantPermission(role, resourceKey);
        await audit(
          req,
          "update",
          "permisos",
          `Permiso otorgado: ${role} → ${resourceKey}`,
          {
            entityType: "role_permission",
            entityId: `${role}:${resourceKey}`,
          },
        );
        res.status(204).end();
      } catch (e: any) {
        res.status(500).json({ error: e.message });
      }
    },
  );

  app.post(
    "/api/admin/role-permissions/revoke",
    requireRole(["admin"]),
    async (req, res) => {
      try {
        const { role, resourceKey } = req.body || {};
        if (!(await isKnownUserRole(role))) {
          return res.status(400).json({ error: "Rol desconocido" });
        }
        if (!KNOWN_RESOURCE_KEYS.has(resourceKey)) {
          return res.status(400).json({ error: "resourceKey desconocido" });
        }
        if (role === "admin" && resourceKey.startsWith("api:ota:"))
          return res
            .status(400)
            .json({ error: "Admin conserva acceso completo a Canales OTAs." });
        await revokePermission(role, resourceKey);
        await audit(
          req,
          "update",
          "permisos",
          `Permiso revocado: ${role} → ${resourceKey}`,
          {
            entityType: "role_permission",
            entityId: `${role}:${resourceKey}`,
          },
        );
        res.status(204).end();
      } catch (e: any) {
        res.status(500).json({ error: e.message });
      }
    },
  );
}
