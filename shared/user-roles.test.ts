import { it, expect } from "vitest";
import {
  newRoleInput,
  customRoleHome,
  customRolePageAllowed,
  HR_MANAGER_PERMISSIONS,
  HR_MANAGER_ROLE,
  isCustomRole,
  roleNameKey,
} from "./user-roles";
it("HR tiene sólo permisos del módulo y claves de rol independientes", () => {
  expect(isCustomRole(HR_MANAGER_ROLE)).toBe(true);
  expect(HR_MANAGER_PERMISSIONS).toHaveLength(11);
  expect(
    HR_MANAGER_PERMISSIONS.every(
      (k) => k === "sidebar:/rrhh" || k.startsWith("api:hr:"),
    ),
  ).toBe(true);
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
