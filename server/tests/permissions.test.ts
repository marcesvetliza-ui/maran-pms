import { COMMERCIAL } from '@shared/commercialFollowup';
import {MONTHLY_CLOSE_PERMISSION} from "@shared/monthlyFinancialClose";
import { HR_ACCESS } from "@shared/hr";
import { RECONCILIATION_MENU, RECONCILIATION_PERMISSION } from "@shared/bankReconciliation";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PURCHASE_INVOICE_EDIT_ALL_PERMISSION, PURCHASE_INVOICE_STOCK_PERMISSION } from "@shared/purchase-invoice-edit";

/**
 * Etapa 1 del ABM de usuarios: role_permissions reemplaza los arrays de
 * roles hardcodeados del sidebar. Estos tests cubren el helper de caché en
 * memoria (hasPermission/permissionsForRole) y, como red de seguridad
 * contra errores de transcripción, que el catálogo inicial (INITIAL_ROLE_PERMISSIONS)
 * reproduzca exactamente los ~52 ítems del sidebar de hoy — incluidas las 3
 * correcciones confirmadas con el usuario sobre inconsistencias reales entre
 * el sidebar y los guards de ruta de App.tsx.
 */

const dbState = vi.hoisted(() => ({ rows: [] as Array<{ role: string; resourceKey: string }> }));

vi.mock("../db", () => ({
  db: {
    select: () => ({
      from: () => Promise.resolve(dbState.rows),
    }),
    insert: () => ({
      values: () => ({
        onConflictDoNothing: () => Promise.resolve(),
      }),
    }),
    delete: () => ({
      where: () => Promise.resolve(),
    }),
  },
}));

const {
  hasPermission,
  permissionsForRole,
  loadRolePermissionsCache,
  setRolePermissionsCacheForTests,
  grantPermission,
  revokePermission,
  INITIAL_ROLE_PERMISSIONS,
  RESOURCE_KEY_LABELS,
  ALL_SYSTEM_ROLES,
  API_RESOURCE_PERMISSIONS,
} = await import("../permissions");

afterEach(() => {
  dbState.rows = [];
  // Cada test deja el caché en un estado conocido para el siguiente.
  setRolePermissionsCacheForTests([]);
});

describe("purchase invoice exceptional edit permission", () => {
  it("seeds only the administration lead, with no implicit administrator access", () => {
    expect(API_RESOURCE_PERMISSIONS[PURCHASE_INVOICE_EDIT_ALL_PERMISSION]).toEqual(["resp_administracion"]);
    expect(RESOURCE_KEY_LABELS[PURCHASE_INVOICE_EDIT_ALL_PERMISSION].label).toContain("incluidos pagados");
    setRolePermissionsCacheForTests([{ role: "resp_administracion", resourceKey: PURCHASE_INVOICE_EDIT_ALL_PERMISSION }]);
    expect(hasPermission("resp_administracion", PURCHASE_INVOICE_EDIT_ALL_PERMISSION)).toBe(true);
    expect(hasPermission("admin", PURCHASE_INVOICE_EDIT_ALL_PERMISSION)).toBe(false);
    setRolePermissionsCacheForTests([]);
    expect(hasPermission("resp_administracion", PURCHASE_INVOICE_EDIT_ALL_PERMISSION)).toBe(false);
  });
});

describe("hasPermission / permissionsForRole", () => {
  it("hasPermission es false para un resourceKey no otorgado", () => {
    setRolePermissionsCacheForTests([{ role: "reception", resourceKey: "sidebar:/reservations" }]);
    expect(hasPermission("reception", "sidebar:/admin")).toBe(false);
  });

  it("hasPermission es true para un resourceKey otorgado a ese rol", () => {
    setRolePermissionsCacheForTests([{ role: "reception", resourceKey: "sidebar:/reservations" }]);
    expect(hasPermission("reception", "sidebar:/reservations")).toBe(true);
  });

  it("no cruza permisos entre roles distintos", () => {
    setRolePermissionsCacheForTests([{ role: "reception", resourceKey: "sidebar:/reservations" }]);
    expect(hasPermission("housekeeping", "sidebar:/reservations")).toBe(false);
  });

  it("permissionsForRole devuelve todos los resourceKey de ese rol, ninguno de otro", () => {
    setRolePermissionsCacheForTests([
      { role: "admin", resourceKey: "sidebar:/administration" },
      { role: "admin", resourceKey: "sidebar:/seguridad" },
      { role: "reception", resourceKey: "sidebar:/reservations" },
    ]);
    expect(permissionsForRole("admin").sort()).toEqual(["sidebar:/administration", "sidebar:/seguridad"]);
    expect(permissionsForRole("reception")).toEqual(["sidebar:/reservations"]);
  });

  it("permissionsForRole devuelve [] para un rol sin ningún permiso otorgado", () => {
    setRolePermissionsCacheForTests([{ role: "admin", resourceKey: "sidebar:/administration" }]);
    expect(permissionsForRole("maintenance")).toEqual([]);
  });
});

describe("loadRolePermissionsCache", () => {
  it("carga el caché desde la base y hasPermission ya lo refleja", async () => {
    dbState.rows = [
      { role: "spa", resourceKey: "sidebar:/spa" },
      { role: "spa", resourceKey: "sidebar:/spa-clients" },
    ];
    await loadRolePermissionsCache();
    expect(hasPermission("spa", "sidebar:/spa")).toBe(true);
    expect(hasPermission("spa", "sidebar:/admin")).toBe(false);
  });
});

describe("grantPermission / revokePermission", () => {
  it("grantPermission recarga el caché después de insertar", async () => {
    setRolePermissionsCacheForTests([]);
    dbState.rows = [{ role: "events", resourceKey: "sidebar:/events" }];
    await grantPermission("events" as any, "sidebar:/events");
    expect(hasPermission("events", "sidebar:/events")).toBe(true);
  });

  it("revokePermission recarga el caché después de borrar", async () => {
    setRolePermissionsCacheForTests([{ role: "events" as any, resourceKey: "sidebar:/events" }]);
    dbState.rows = [];
    await revokePermission("events" as any, "sidebar:/events");
    expect(hasPermission("events", "sidebar:/events")).toBe(false);
  });
});

describe("INITIAL_ROLE_PERMISSIONS — catálogo inicial del sidebar", () => {
  it("conserva los recursos de novedades y presentes sin seguimiento comercial", () => {
    expect(Object.keys(INITIAL_ROLE_PERMISSIONS)).toHaveLength(58);
  });
  it("limita presentes a Admin, Gerencia y Comercial sin habilitarlos a otros sectores",()=>{
    const key="sidebar:/hospitality/presents";
    expect(INITIAL_ROLE_PERMISSIONS[key]).toEqual(["admin","manager","comercial"]);
    expect(RESOURCE_KEY_LABELS[key]).toEqual({label:"Gestionar presentes de Hospitalidad",section:"Hospitalidad"});
  });
  it("limita los accesos iniciales de conciliación a Administración sin ampliar roles operativos", () => {
    const roles = ["admin", "manager", "resp_administracion"];
    expect(INITIAL_ROLE_PERMISSIONS[RECONCILIATION_MENU]).toEqual(roles);
    expect(API_RESOURCE_PERMISSIONS[RECONCILIATION_PERMISSION]).toEqual(roles);
    setRolePermissionsCacheForTests(roles.flatMap(role => [
      {role, resourceKey: RECONCILIATION_MENU},
      {role, resourceKey: RECONCILIATION_PERMISSION},
    ]));
    for (const role of ["reception", "restaurant", "spa", "events", "responsable_area", "housekeeping"]) {
      expect(hasPermission(role, RECONCILIATION_MENU)).toBe(false);
      expect(hasPermission(role, RECONCILIATION_PERMISSION)).toBe(false);
    }
  });
  it("habilita la revisión mensual solo a Administración y Gerencia por defecto",()=>{
    expect(API_RESOURCE_PERMISSIONS[MONTHLY_CLOSE_PERMISSION]).toEqual(['admin','manager','resp_administracion']);
    expect(RESOURCE_KEY_LABELS[MONTHLY_CLOSE_PERMISSION].label).toContain('sin bloquear');
  });
  it("RRHH se habilita por defecto solo para administración, con claves independientes", () => {
    expect(INITIAL_ROLE_PERMISSIONS[HR_ACCESS.view]).toEqual(["admin"]);
    for (const key of Object.values(HR_ACCESS).filter(key => key !== HR_ACCESS.view)) {
      expect(API_RESOURCE_PERMISSIONS[key]).toEqual(["admin"]);
    }
  });
  it("habilita la planilla operativa a Housekeeping y Recepción sin otorgarla a roles ajenos",()=>{
    expect(INITIAL_ROLE_PERMISSIONS['sidebar:/housekeeping-daily-report']).toEqual(expect.arrayContaining(['housekeeping','ama_de_llaves','reception']));
    expect(INITIAL_ROLE_PERMISSIONS['sidebar:/housekeeping-daily-report']).not.toContain('restaurant');
  });

  it("CORE_RECEPCION se aplica igual a los 9 ítems que lo comparten hoy", () => {
    const coreRecepcionKeys = [
      "sidebar:/reservations", "sidebar:/billing",
      "sidebar:/admin/booking-engine", "sidebar:/ota-channels", "sidebar:/channex",
      "sidebar:/groups", "sidebar:/companies", "sidebar:/agencies", "sidebar:/chatbot",
    ];
    const expected = ["admin", "reception", "responsable_area", "jefe_recepcion", "comercial"].sort();
    for (const key of coreRecepcionKeys) {
      expect(INITIAL_ROLE_PERMISSIONS[key].slice().sort(), key).toEqual(expected);
    }
  });

  it("CORRECCIÓN: emitir-comprobante incluye responsable_area (App.tsx no lo tenía)", () => {
    expect(INITIAL_ROLE_PERMISSIONS["sidebar:/operaciones/emitir-comprobante"]).toContain("responsable_area");
  });

  it("CORRECCIÓN: spa-fiscal-review incluye responsable_area (App.tsx no lo tenía)", () => {
    expect(INITIAL_ROLE_PERMISSIONS["sidebar:/admin/spa-fiscal-review"]).toContain("responsable_area");
  });

  it("CORRECCIÓN: /administration queda admin-only (App.tsx dejaba pasar también a manager)", () => {
    expect(INITIAL_ROLE_PERMISSIONS["sidebar:/administration"]).toEqual(["admin"]);
  });

  it("/admin/room-types/integrity no necesitó corrección: admin + manager en ambos lados", () => {
    expect(INITIAL_ROLE_PERMISSIONS["sidebar:/admin/room-types/integrity"].slice().sort()).toEqual(["admin", "manager"]);
  });

  it("no incluye los roles fantasma (gobernanta, administracion) en ningún resourceKey", () => {
    const allRoles = new Set(Object.values(INITIAL_ROLE_PERMISSIONS).flat());
    expect(allRoles.has("gobernanta" as any)).toBe(false);
    expect(allRoles.has("administracion" as any)).toBe(false);
  });
});

describe("RESOURCE_KEY_LABELS / ALL_SYSTEM_ROLES — catálogo de la pantalla de Etapa 2", () => {
  it("tiene una etiqueta para cada resourceKey del seed inicial (los 52 de Etapa 1)", () => {
    for (const key of Object.keys(INITIAL_ROLE_PERMISSIONS)) {
      expect(RESOURCE_KEY_LABELS[key], key).toBeDefined();
    }
  });

  it("incluye el resourceKey de la propia pantalla de permisos (sembrado aparte, fuera del seed masivo)", () => {
    expect(RESOURCE_KEY_LABELS["sidebar:/admin/permisos"]).toEqual({
      label: "Permisos por Rol",
      section: "Configuración",
    });
    expect(INITIAL_ROLE_PERMISSIONS["sidebar:/admin/permisos"]).toBeUndefined();
  });

  it("cada etiqueta tiene label y section no vacíos", () => {
    for (const [key, meta] of Object.entries(RESOURCE_KEY_LABELS)) {
      expect(meta.label.length, key).toBeGreaterThan(0);
      expect(meta.section.length, key).toBeGreaterThan(0);
    }
  });

  it("ALL_SYSTEM_ROLES tiene los 14 roles del sistema, sin duplicados", () => {
    expect(ALL_SYSTEM_ROLES).toHaveLength(14);
    expect(new Set(ALL_SYSTEM_ROLES).size).toBe(14);
  });
});

describe("API_RESOURCE_PERMISSIONS — resourceKey propios de Etapa 3 (no ligados al sidebar)", () => {
  it("tiene una etiqueta para cada resourceKey en RESOURCE_KEY_LABELS", () => {
    for (const key of Object.keys(API_RESOURCE_PERMISSIONS)) {
      expect(RESOURCE_KEY_LABELS[key], key).toBeDefined();
    }
  });

  it("no pisa ningún resourceKey de INITIAL_ROLE_PERMISSIONS (namespaces distintos: api: vs sidebar:)", () => {
    const initialKeys = new Set(Object.keys(INITIAL_ROLE_PERMISSIONS));
    for (const key of Object.keys(API_RESOURCE_PERMISSIONS)) {
      expect(initialKeys.has(key), key).toBe(false);
      expect(key.startsWith("api:")).toBe(true);
    }
  });

  it("cada entrada preserva un array de roles no vacío", () => {
    for (const [key, roles] of Object.entries(API_RESOURCE_PERMISSIONS)) {
      expect(roles.length, key).toBeGreaterThan(0);
    }
  });

  it("preserva exactamente los arrays de roles que tenían los endpoints migrados en este lote", () => {
    expect(API_RESOURCE_PERMISSIONS["api:channex:config"].slice().sort()).toEqual(
      ["admin", "jefe_recepcion", "manager", "resp_administracion"].sort(),
    );
    expect(API_RESOURCE_PERMISSIONS["api:billing:nc-reconciliation"].slice().sort()).toEqual(
      ["admin", "jefe_recepcion", "manager", "resp_administracion", "reception"].sort(),
    );
    expect(API_RESOURCE_PERMISSIONS["api:spa:write"].slice().sort()).toEqual(
      ["admin", "ama_de_llaves", "comercial", "jefe_recepcion", "manager", "reception", "spa"].sort(),
    );
    expect(API_RESOURCE_PERMISSIONS["api:spa:fiscal-review"].slice().sort()).toEqual(
      ["admin", "manager", "resp_administracion"].sort(),
    );
    expect(API_RESOURCE_PERMISSIONS["api:rooms:write"].slice().sort()).toEqual(
      ["admin", "manager", "ama_de_llaves", "resp_deposito", "resp_administracion", "jefe_recepcion", "comercial"].sort(),
    );
    expect(API_RESOURCE_PERMISSIONS["api:rates:write"].slice().sort()).toEqual(
      ["admin", "manager", "jefe_recepcion"].sort(),
    );
    expect(API_RESOURCE_PERMISSIONS["api:inventory:write"].slice().sort()).toEqual(
      ["admin", "manager", "restaurant", "resp_deposito", "resp_administracion"].sort(),
    );
  });

  it("preserva los arrays de roles de los 17 informes migrados", () => {
    const FINANCE_ROLES = ["admin", "manager", "resp_administracion", "jefe_recepcion"];
    const plainFinanceKeys = [
      "api:reports:estado-resultados", "api:reports:kpis", "api:reports:ocupacion",
      "api:reports:ingresos", "api:reports:costos", "api:reports:proveedores",
      "api:reports:comparativo", "api:reports:forecast", "api:reports:export-pdf", "api:reports:export-excel",
    ];
    for (const key of plainFinanceKeys) {
      expect(API_RESOURCE_PERMISSIONS[key].slice().sort(), key).toEqual(FINANCE_ROLES.slice().sort());
    }
    expect(API_RESOURCE_PERMISSIONS["api:reports:spa"].slice().sort()).toEqual([...FINANCE_ROLES, "spa"].sort());
    expect(API_RESOURCE_PERMISSIONS["api:reports:spa-por-profesional"].slice().sort()).toEqual([...FINANCE_ROLES, "spa"].sort());
    expect(API_RESOURCE_PERMISSIONS["api:reports:events"].slice().sort()).toEqual([...FINANCE_ROLES, "events"].sort());
    expect(API_RESOURCE_PERMISSIONS["api:reports:maintenance"].slice().sort()).toEqual([...FINANCE_ROLES, "maintenance"].sort());
    expect(API_RESOURCE_PERMISSIONS["api:reports:inventory"].slice().sort()).toEqual([...FINANCE_ROLES, "resp_deposito"].sort());
    expect(API_RESOURCE_PERMISSIONS["api:reports:restaurant-cmv"].slice().sort()).toEqual([...FINANCE_ROLES, "restaurant"].sort());
    expect(API_RESOURCE_PERMISSIONS["api:reports:housekeeping-productivity"].slice().sort()).toEqual([...FINANCE_ROLES, "housekeeping"].sort());
  });

  it("preserva los arrays de roles de los 5 endpoints sueltos migrados en server/routes.ts", () => {
    expect(API_RESOURCE_PERMISSIONS["api:dashboard:breakfasts"].slice().sort()).toEqual(
      ["admin", "manager", "ama_de_llaves", "restaurant", "reception", "jefe_recepcion"].sort(),
    );
    expect(API_RESOURCE_PERMISSIONS["api:purchase-invoices:write"].slice().sort()).toEqual(
      ["admin", "manager", "resp_deposito", "resp_administracion"].sort(),
    );
    expect(API_RESOURCE_PERMISSIONS["api:night-audit:run"].slice().sort()).toEqual(
      ["admin", "manager", "reception", "jefe_recepcion"].sort(),
    );
  });

  it("preserva los arrays de roles del Bucket A (matches exactos con un resourceKey de otra pantalla, migrados con clave propia)", () => {
    const adminOnlyKeys = [
      "api:admin:users", "api:admin:security", "api:admin:backup",
      "api:admin:setup-utilities", "api:admin:guests-cleanup", "api:admin:clean-data",
      "api:incidents:delete", "api:admin:chatbot-secret", "api:admin:purchase-invoices-truncate",
      "api:spa:reset-nc", "api:events:reset-nc",
      // Recorre TODO el historial de pagos en Cta. Cte. y puede crear muchos
      // movimientos de golpe (ver incidente del 6/10) — restringido a admin.
      "api:admin:reconcile-cc-payments",
    ];
    for (const key of adminOnlyKeys) {
      expect(API_RESOURCE_PERMISSIONS[key], key).toEqual(["admin"]);
    }
    const adminManagerKeys = [
      "api:admin:countries-list", "api:account-movements:void", "api:admin:audit-logs",
      "api:cash:configs-write", "api:cash:payment-links-audit",
      "api:cash:repair-movements", "api:cash:force-anular",
      "api:inventory:valor-total",
    ];
    for (const key of adminManagerKeys) {
      expect(API_RESOURCE_PERMISSIONS[key].slice().sort(), key).toEqual(["admin", "manager"].sort());
    }
    expect(API_RESOURCE_PERMISSIONS["api:accounting-accounts:write"].slice().sort()).toEqual(
      ["admin", "resp_administracion"].sort(),
    );
  });

  it("todo resourceKey de API_RESOURCE_PERMISSIONS tiene una etiqueta con label y section no vacíos", () => {
    for (const key of Object.keys(API_RESOURCE_PERMISSIONS)) {
      const meta = RESOURCE_KEY_LABELS[key];
      expect(meta, key).toBeDefined();
      expect(meta.label.length, key).toBeGreaterThan(0);
      expect(meta.section.length, key).toBeGreaterThan(0);
    }
  });
});


describe("retired quick-reservation permission",()=>{
  it.each(ALL_SYSTEM_ROLES)("denies historical quick-reservation grants for %s while preserving other grants",role=>{
    setRolePermissionsCacheForTests([{role,resourceKey:'sidebar:/new-reservation'},{role,resourceKey:'sidebar:/reservations'}]);
    expect(hasPermission(role,'sidebar:/new-reservation')).toBe(false);
    expect(permissionsForRole(role)).toEqual(['sidebar:/reservations']);
    expect(hasPermission(role,'sidebar:/reservations')).toBe(true);
  });
  it("does not seed, advertise or allow re-granting the retired module",async()=>{
    expect(INITIAL_ROLE_PERMISSIONS['sidebar:/new-reservation']).toBeUndefined();
    expect(RESOURCE_KEY_LABELS['sidebar:/new-reservation']).toBeUndefined();
    await expect(grantPermission('admin','sidebar:/new-reservation')).rejects.toThrow('desactivado');
  });
});

it("restricts purchase stock corrections to the administration lead and respects revocation",()=>{
 expect(API_RESOURCE_PERMISSIONS[PURCHASE_INVOICE_STOCK_PERMISSION]).toEqual(["resp_administracion"]);
 setRolePermissionsCacheForTests([{role:"resp_administracion",resourceKey:PURCHASE_INVOICE_STOCK_PERMISSION}]);
 expect(hasPermission("resp_administracion",PURCHASE_INVOICE_STOCK_PERMISSION)).toBe(true);
 for(const role of ["admin","manager","resp_deposito","reception"])expect(hasPermission(role,PURCHASE_INVOICE_STOCK_PERMISSION)).toBe(false);
 setRolePermissionsCacheForTests([]);expect(hasPermission("resp_administracion",PURCHASE_INVOICE_STOCK_PERMISSION)).toBe(false);
});


describe("seguimiento comercial retirado", () => {
  const keys = ["sidebar:/presupuestos/seguimiento", "sidebar:/presupuestos/seguimiento/nuevo", "sidebar:/hospitality/commercial", "sidebar:/hospitality/commercial/new", "api:commercial:followup:manage", "api:hospitality:commercial:manage"];
  it.each(["admin", "comercial", "custom_ventas"])("ignora concesiones anteriores para %s sin quitar otros accesos", role => {
    setRolePermissionsCacheForTests([...keys.map(resourceKey => ({role:role as any,resourceKey})),{role:role as any,resourceKey:"sidebar:/presupuestos"}]);
    for (const key of keys) expect(hasPermission(role,key)).toBe(false);
    expect(permissionsForRole(role)).toEqual(["sidebar:/presupuestos"]);
  });
  it("no publica ni vuelve a conceder permisos retirados", async () => {
    for (const key of keys) {
      expect(INITIAL_ROLE_PERMISSIONS[key]).toBeUndefined();
      expect(RESOURCE_KEY_LABELS[key]).toBeUndefined();
      await expect(grantPermission("admin",key)).rejects.toThrow("desactivado");
    }
  });
});
