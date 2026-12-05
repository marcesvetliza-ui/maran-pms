import { NEWS, areaPermission } from "./internalNews";
import { z } from "zod";
import { HR_ACCESS } from "./hr";
import { MAINTENANCE_REQUEST_CREATE } from './maintenanceRequests';
export const SYSTEM_ROLE_LABELS: Record<string, string> = {
  admin: "Administrador",
  manager: "Gerente",
  ama_de_llaves: "Ama de Llaves",
  reception: "Recepción",
  housekeeping: "Housekeeping",
  maintenance: "Mantenimiento",
  restaurant: "Restaurante",
  spa: "SPA",
  events: "Eventos",
  administracion: "Administración",
  responsable_area: "Responsable de Área",
  resp_deposito: "Resp. Depósito",
  resp_administracion: "Resp. Administración",
  jefe_recepcion: "Jefe de Recepción",
  comercial: "Comercial",
};
export const HR_MANAGER_ROLE = "custom_rrhh";
export const HR_MANAGER_ROLE_NAME = "Responsable de Recursos Humanos";
export const HR_MANAGER_PERMISSIONS = [...Object.values(HR_ACCESS), MAINTENANCE_REQUEST_CREATE, NEWS.view, NEWS.operate, areaPermission("human_resources")];
export type RoleOption = { id: string; name: string; custom: boolean };
export function roleNameKey(name: string) {
  return name
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase("es-AR");
}
export const newRoleInput = z
  .object({
    name: z
      .string()
      .transform((s) => s.normalize("NFKC").replace(/\s+/g, " ").trim())
      .pipe(
        z
          .string()
          .min(3, "Ingresá un nombre de al menos 3 caracteres")
          .max(80)
          .refine(
            (s) => !/[\p{Cc}\p{Cf}]/u.test(s),
            "El nombre contiene caracteres inválidos",
          ),
      ),
    resourceKeys: z.array(z.string().max(160)).max(500).default([]),
  })
  .strict();
export const isCustomRole = (role: string) => role.startsWith("custom_");
/** Kept separate from legacy landing rules. No grant means no dashboard fallback. */
export function customRoleHome(
  hasPermission: (key: string) => boolean,
  keys: string[],
) {
  if (hasPermission(HR_ACCESS.view)) return "/rrhh";
  const key = keys
    .filter(
      (k) =>
        k.startsWith("sidebar:/") && !k.startsWith("sidebar:/new-reservation"),
    )
    .sort()
    .find((k) => hasPermission(k));
  return key?.slice("sidebar:".length) ?? null;
}
export function customRolePageAllowed(location: string, keys: string[]) {
  if (location === "/manuales") return true;
  const actual = new URL(location, "https://local.invalid");
  return keys.some((key) => {
    if (!key.startsWith("sidebar:/")) return false;
    const allowed = new URL(key.slice(8), "https://local.invalid");
    return (
      (actual.pathname === allowed.pathname ||
        (allowed.pathname !== "/" &&
          actual.pathname.startsWith(allowed.pathname + "/"))) &&
      [...allowed.searchParams].every(
        ([k, v]) => actual.searchParams.get(k) === v,
      )
    );
  });
}

export const CUSTOM_ROLE_ADMIN_ONLY = new Set([
  "sidebar:/admin/permisos",
  "api:admin:users",
  "api:admin:settings",
  "sidebar:/source-code",
  "sidebar:/seguridad",
  "sidebar:/administration",
  "sidebar:/pos-configs",
]);
