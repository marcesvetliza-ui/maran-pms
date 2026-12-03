import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db, withDatabaseTransaction } from "./db";
import { isPilotEnv } from "./app-env";
import { rolePermissions, type SystemUserRole } from "@shared/schema";
import {
  HR_MANAGER_ROLE,
  HR_MANAGER_ROLE_NAME,
  HR_MANAGER_PERMISSIONS,
  SYSTEM_ROLE_LABELS,
  roleNameKey,
  newRoleInput,
  CUSTOM_ROLE_ADMIN_ONLY,
  type RoleOption,
} from "@shared/user-roles";

export class RoleInputError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function ensureCustomRolesSchema() {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS custom_user_roles(
  id text PRIMARY KEY CHECK(id ~ '^custom_[a-z0-9_-]{2,80}$'),name text NOT NULL,name_key text NOT NULL UNIQUE,
  created_by varchar,created_at timestamptz NOT NULL DEFAULT now()
 )`);
  await withDatabaseTransaction(async () => {
    await db.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('custom-user-roles-seed'))`,
    );
    const { rows } = await db.execute(
      sql`INSERT INTO custom_user_roles(id,name,name_key) VALUES(${HR_MANAGER_ROLE},${HR_MANAGER_ROLE_NAME},${roleNameKey(HR_MANAGER_ROLE_NAME)}) ON CONFLICT(id) DO NOTHING RETURNING id`,
    );
    // Only the initial insertion grants defaults. Later revocations survive every restart.
    if (rows.length)
      await db
        .insert(rolePermissions)
        .values(
          HR_MANAGER_PERMISSIONS.map((resourceKey) => ({
            role: HR_MANAGER_ROLE as SystemUserRole,
            resourceKey,
          })),
        )
        .onConflictDoNothing();
  });
}
export async function listCustomRoles(): Promise<RoleOption[]> {
  const { rows } = await db.execute(
    sql`SELECT id,name FROM custom_user_roles ORDER BY name_key,id`,
  );
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    custom: true,
  }));
}
export async function listRoleOptions(): Promise<RoleOption[]> {
  return [
    ...Object.entries(SYSTEM_ROLE_LABELS).map(([id, name]) => ({
      id,
      name,
      custom: false,
    })),
    ...(isPilotEnv() ? [{ id: "piloto_externo", name: "Piloto Externo (acceso limitado)", custom: false }] : []),
    ...(await listCustomRoles()),
  ];
}
export async function isKnownUserRole(role: unknown): Promise<boolean> {
  if (typeof role !== "string") return false;
  if (role === "piloto_externo") return isPilotEnv();
  if (Object.hasOwn(SYSTEM_ROLE_LABELS, role)) return true;
  if (!/^custom_[a-z0-9_-]{2,80}$/.test(role)) return false;
  return (
    (await db.execute(sql`SELECT 1 FROM custom_user_roles WHERE id=${role}`))
      .rows.length > 0
  );
}
export async function createUserRole(
  input: unknown,
  actorId: string,
  knownKeys: Set<string>,
) {
  const parsed = newRoleInput.parse(input),
    nameKey = roleNameKey(parsed.name);
  if (
    Object.entries(SYSTEM_ROLE_LABELS).some(
      ([key, value]) =>
        roleNameKey(key) === nameKey || roleNameKey(value) === nameKey,
    )
  )
    throw new RoleInputError(409, "Ese nombre corresponde a un rol existente");
  const keys = [...new Set(parsed.resourceKeys)];
  if (
    keys.some(
      (key) =>
        !knownKeys.has(key) ||
        key === "sidebar:/new-reservation" ||
        CUSTOM_ROLE_ADMIN_ONLY.has(key),
    )
  )
    throw new RoleInputError(400, "Revisá los permisos seleccionados");
  const role = {
    id: "custom_" + randomUUID(),
    name: parsed.name,
    custom: true,
  };
  return withDatabaseTransaction(async () => {
    const existing = await db.execute(
      sql`SELECT id FROM custom_user_roles WHERE name_key=${nameKey}`,
    );
    if (existing.rows.length)
      throw new RoleInputError(409, "Ya existe un rol con ese nombre");
    await db.execute(
      sql`INSERT INTO custom_user_roles(id,name,name_key,created_by) VALUES(${role.id},${role.name},${nameKey},${actorId})`,
    );
    if (keys.length)
      await db
        .insert(rolePermissions)
        .values(
          keys.map((resourceKey) => ({
            role: role.id as SystemUserRole,
            resourceKey,
          })),
        )
        .onConflictDoNothing();
    return role;
  });
}
