import { HOSPITALITY_GIFTS_PERMISSION } from "./hospitalityGifts";
import { it, expect } from "vitest";
import { MAINTENANCE_REQUEST_CREATE } from './maintenanceRequests';
import { HR_ACCESS } from './hr';
import {
  newRoleInput,
  customRoleHome,
  customRolePageAllowed,
  HR_MANAGER_PERMISSIONS,
  HR_MANAGER_ROLE,
  isCustomRole,
  roleNameKey,
} from "./user-roles";
it("HR conserva sus permisos y agrega únicamente la creación acotada de solicitudes de mantenimiento", () => {
  expect(isCustomRole(HR_MANAGER_ROLE)).toBe(true);
  expect([...HR_MANAGER_PERMISSIONS].sort()).toEqual([...Object.values(HR_ACCESS), MAINTENANCE_REQUEST_CREATE].sort());
  expect(HR_MANAGER_PERMISSIONS).not.toContain('sidebar:/maintenance');
});
it("normaliza nombres y rechaza controles y campos que cambien identidad del rol", () => {
  expect(roleNameKey("  Recursos   Humanos ")).toBe("recursos humanos");
  expect(newRoleInput.parse({ name: "  Nuevo   rol " }).name).toBe("Nuevo rol");
  expect(
    newRoleInput.safeParse({ name: "Nuevo rol", id: "admin" }).success,
  ).toBe(false);
  expect(newRoleInput.safeParse({ name: "Nuevo\u200brol" }).success).toBe(
    false,
  );
});
it("HR abre en su dashboard y un rol sin accesos no hereda el dashboard general", () => {
  const keys = ["sidebar:/rrhh", "api:hr:edit"];
  expect(customRoleHome((k) => keys.includes(k), keys)).toBe("/rrhh");
  expect(customRoleHome(() => false, [])).toBe(null);
  expect(customRolePageAllowed("/billing", keys)).toBe(false);
  expect(customRolePageAllowed("/rrhh?legajo=synthetic", keys)).toBe(true);
  expect(customRolePageAllowed("/groups/one", ["sidebar:/groups"])).toBe(true);
  expect(customRolePageAllowed("/groups-other", ["sidebar:/groups"])).toBe(
    false,
  );
  expect(customRolePageAllowed("/rooms", ["sidebar:/rooms?tab=ocupadas"])).toBe(
    false,
  );
});

it("un permiso de presentes abre su página sin exponer otras secciones de Hospitalidad", () => {
  const keys = [HOSPITALITY_GIFTS_PERMISSION];
  expect(customRoleHome((k) => keys.includes(k), keys)).toBe("/hospitality/presents");
  expect(customRolePageAllowed("/hospitality/presents", keys)).toBe(true);
  expect(customRolePageAllowed("/hospitality", keys)).toBe(false);
  expect(customRolePageAllowed("/hospitality/news", keys)).toBe(false);
  expect(customRolePageAllowed("/inventory", keys)).toBe(false);
});
