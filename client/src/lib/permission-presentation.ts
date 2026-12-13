/** Presentation only: never changes resource keys, grants or authorization. */
export type CatalogPermission = { resourceKey: string; label: string; section: string };
export const PERMISSION_AREAS = [
  "Recepción y reservas", "Habitaciones y tarifas", "Comercial y grupos", "Canales OTAs",
  "Restaurant", "Spa", "Eventos", "Housekeeping", "Mantenimiento", "Inventario",
  "Compras", "Costeador", "Hospitalidad y reseñas", "Pizarra y novedades", "Recursos Humanos",
  "Facturación y pagos online", "Caja y cuentas corrientes", "Administración", "Reportes y gerencia",
  "Revenue Management", "Configuración y seguridad", "Manuales y ayuda",
] as const;
export const PERMISSION_GROUPS = ["Acceso al módulo", "Acciones", "Reportes y consultas", "Configuración"] as const;
export type PermissionGroup = typeof PERMISSION_GROUPS[number];
export type PermissionArea = { name: string; items: CatalogPermission[] };
export const normalizePermissionSearch = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const sidebarAreas: Record<string, string> = {
  "/rooms":"Habitaciones y tarifas", "/rate-plans":"Habitaciones y tarifas",
  "/admin/room-types/integrity":"Habitaciones y tarifas", "/admin/booking-engine":"Comercial y grupos",
  "/ota-channels":"Canales OTAs", "/channex":"Canales OTAs", "/groups":"Comercial y grupos",
  "/companies":"Comercial y grupos", "/agencies":"Comercial y grupos", "/packages":"Comercial y grupos",
  "/presupuestos":"Comercial y grupos", "/restaurant":"Restaurant", "/restaurant/recetas":"Restaurant",
  "/spa":"Spa", "/spa-clients":"Spa", "/events":"Eventos", "/gift-vouchers":"Comercial y grupos",
  "/housekeeping":"Housekeeping", "/housekeeping-daily-report":"Housekeeping", "/maintenance":"Mantenimiento",
  "/inventory":"Inventario", "/admin/online-payments":"Facturación y pagos online", "/purchase-invoices":"Compras", "/billing":"Facturación y pagos online",
  "/operaciones/emitir-comprobante":"Facturación y pagos online", "/hospitality":"Hospitalidad y reseñas",
  "/chatbot":"Hospitalidad y reseñas", "/reviews":"Hospitalidad y reseñas",
  "/hospitality/internal-news":"Pizarra y novedades", "/rrhh":"Recursos Humanos",
  "/admin/cuentas":"Caja y cuentas corrientes", "/cash-register":"Caja y cuentas corrientes",
  "/admin/spa-fiscal-review":"Spa", "/operaciones":"Reportes y gerencia", "/executive":"Reportes y gerencia",
  "/reports":"Reportes y gerencia", "/revenue-management":"Revenue Management",
};
const sectionAreas: Record<string, string> = {
  "PMS — Recepción":"Recepción y reservas", "API — Reservas":"Recepción y reservas",
  "API — Habitaciones":"Habitaciones y tarifas", "Comercial":"Comercial y grupos", "API — Grupos":"Comercial y grupos",
  "API — Spa":"Spa", "API — Inventario":"Inventario", "API — Facturación":"Facturación y pagos online",
  "Financiación Folio/SPA":"Caja y cuentas corrientes", "Experiencia al Huésped":"Hospitalidad y reseñas",
  "Hospitalidad":"Hospitalidad y reseñas", "API — Hospitalidad":"Hospitalidad y reseñas", "API — Reseñas":"Hospitalidad y reseñas",
  "API — Reportes":"Reportes y gerencia", "Gerencia & Revenue":"Reportes y gerencia",
  "API — Channex":"Canales OTAs", "API — Administración":"Administración", "API — Operaciones":"Administración",
  "Configuración":"Configuración y seguridad",
};
export function permissionArea(item: CatalogPermission): string {
  const key = item.resourceKey;
  if (key.startsWith("sidebar:")) {
    const route = key.slice(8).split("?")[0];
    if (sidebarAreas[route]) return sidebarAreas[route];
  }
  const exact: Record<string, string> = {
    "api:admin:reconcile-cc-payments":"Caja y cuentas corrientes",
    "api:admin:purchase-invoices-truncate":"Compras",
    "api:reports:monthly-close":"Reportes y gerencia",
    "api:admin:guests-cleanup":"Recepción y reservas",
    "api:emitir-comprobante:recepcion":"Recepción y reservas",
    "api:emitir-comprobante:restaurant":"Restaurant", "api:emitir-comprobante:spa":"Spa",
    "api:emitir-comprobante:events":"Eventos", "api:emitir-comprobante:compras":"Compras",
    "api:emitir-comprobante:inventario":"Inventario",
  };
  if (exact[key]) return exact[key];
  const prefixes: Array<[string, string]> = [
    ["api:ota:","Canales OTAs"], ["api:restaurant:","Restaurant"], ["api:spa:","Spa"],
    ["api:events:","Eventos"], ["api:housekeeping:","Housekeeping"], ["api:maintenance:","Mantenimiento"],
    ["api:purchase-invoices:","Compras"], ["api:online-payments:","Facturación y pagos online"],
    ["api:cash:","Caja y cuentas corrientes"], ["api:account-movements:","Caja y cuentas corrientes"],
    ["api:internal-news:","Pizarra y novedades"], ["api:admin:users","Configuración y seguridad"],
    ["api:admin:security","Configuración y seguridad"], ["api:admin:backup","Configuración y seguridad"],
    ["api:admin:chatbot-secret","Configuración y seguridad"],
    ["api:admin:clean-data","Configuración y seguridad"], ["api:admin:setup-utilities","Configuración y seguridad"],
    ["api:admin:countries-list","Configuración y seguridad"],
  ];
  for (const [prefix, area] of prefixes) if (key.startsWith(prefix)) return area;
  if (key === "api:dashboard:breakfasts" || key === "api:night-audit:run") return "Recepción y reservas";
  return sectionAreas[item.section] ?? item.section;
}
export function permissionGroup(item: CatalogPermission): PermissionGroup {
  if (item.resourceKey.startsWith("sidebar:")) return "Acceso al módulo";
  const key = item.resourceKey;
  if (/configure|:config(?:$|s)|:catalog|:security|:backup|:setup|:countries|:users|:edit-layout/.test(key)) return "Configuración";
  if (/^api:reports:|:read$|:view$|:export|:audit-logs$|:global-view$|:supervisor-view$|:attendance$/.test(key)) return "Reportes y consultas";
  return "Acciones";
}
export function organizePermissions(catalog: CatalogPermission[]): PermissionArea[] {
  const areas = new Map<string, CatalogPermission[]>();
  for (const item of catalog) {
    const area = permissionArea(item);
    areas.set(area, [...(areas.get(area) ?? []), item]);
  }
  const order = (name: string) => {
    const index = (PERMISSION_AREAS as readonly string[]).indexOf(name);
    return index < 0 ? PERMISSION_AREAS.length : index;
  };
  return [...areas].sort(([a], [b]) => order(a) - order(b) || a.localeCompare(b, "es"))
    .map(([name, items]) => ({name, items: items.sort((a, b) =>
      PERMISSION_GROUPS.indexOf(permissionGroup(a)) - PERMISSION_GROUPS.indexOf(permissionGroup(b)) || a.label.localeCompare(b.label, "es") || a.resourceKey.localeCompare(b.resourceKey))}));
}
