import { COMMERCIAL } from "@shared/commercialFollowup";
import { and, eq } from "drizzle-orm";
import { db } from "./db";
import { rolePermissions, type SystemUserRole } from "@shared/schema";
export { INITIAL_ROLE_PERMISSIONS, API_RESOURCE_PERMISSIONS, RESOURCE_KEY_LABELS, ALL_SYSTEM_ROLES } from "./permissionCatalog";

// Retired modules remain disabled even if historical grants are still stored.
export function isRetiredResourceKey(resourceKey: string): boolean {
  return resourceKey === "sidebar:/new-reservation"
    || Object.values(COMMERCIAL).some(key => key === resourceKey)
    || ["sidebar:/presupuestos/seguimiento", "sidebar:/presupuestos/seguimiento/nuevo",
        "sidebar:/hospitality/commercial", "sidebar:/hospitality/commercial/new",
        "api:commercial:followup:manage", "api:hospitality:commercial:manage"].includes(resourceKey);
}

let cache: Map<SystemUserRole, Set<string>> | null = null;

/**
 * Carga (o recarga) el snapshot en memoria de role_permissions. Se llama una
 * vez al arrancar el proceso; la Etapa 2 (ABM editable) deberá llamarla de
 * nuevo después de cualquier cambio para invalidar el caché.
 */
export async function loadRolePermissionsCache(): Promise<void> {
  const rows = await db.select({ role: rolePermissions.role, resourceKey: rolePermissions.resourceKey }).from(rolePermissions);
  const next = new Map<SystemUserRole, Set<string>>();
  for (const row of rows) {
    const role = row.role as SystemUserRole;
    if (!next.has(role)) next.set(role, new Set());
    next.get(role)!.add(row.resourceKey);
  }
  cache = next;
}

function requireCache(): Map<SystemUserRole, Set<string>> {
  if (!cache) {
    throw new Error("role_permissions cache no inicializado — llamar a loadRolePermissionsCache() al arrancar el proceso.");
  }
  return cache;
}

/** ¿El rol tiene el resourceKey dado? Lee del caché en memoria, no de la DB. */
export function hasPermission(role: SystemUserRole | string, resourceKey: string): boolean {
  if (isRetiredResourceKey(resourceKey)) return false;
  return requireCache().get(role as SystemUserRole)?.has(resourceKey) ?? false;
}

/** Todos los resourceKey habilitados para un rol — para exponer "mis permisos" al cliente. */
export function permissionsForRole(role: SystemUserRole | string): string[] {
  return [...(requireCache().get(role as SystemUserRole) ?? [])].filter(key => !isRetiredResourceKey(key));
}

/** Solo para tests: fuerza el contenido del caché sin tocar la base. */
export function setRolePermissionsCacheForTests(entries: Array<{ role: SystemUserRole; resourceKey: string }>): void {
  const next = new Map<SystemUserRole, Set<string>>();
  for (const { role, resourceKey } of entries) {
    if (!next.has(role)) next.set(role, new Set());
    next.get(role)!.add(resourceKey);
  }
  cache = next;
}

export async function grantPermission(role: SystemUserRole, resourceKey: string): Promise<void> {
  if (isRetiredResourceKey(resourceKey)) throw new Error("Este módulo está desactivado para todos los usuarios.");
  await db.insert(rolePermissions).values({ role, resourceKey }).onConflictDoNothing();
  await loadRolePermissionsCache();
}

export async function revokePermission(role: SystemUserRole, resourceKey: string): Promise<void> {
  await db.delete(rolePermissions).where(and(eq(rolePermissions.role, role), eq(rolePermissions.resourceKey, resourceKey)));
  await loadRolePermissionsCache();
}
