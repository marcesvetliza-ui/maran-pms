import { it, expect, vi } from "vitest";
const keys = vi.hoisted(() => new Set<string>());
vi.mock("../permissions", () => ({
  hasPermission: (_role: string, key: string) => keys.has(key),
}));
import { customRoleAccess } from "../customRoleAccess";
import { MAINTENANCE_REQUEST_CREATE, MAINTENANCE_VIEW } from '@shared/maintenanceRequests';
function check(path: string, method = "GET", role = "custom_rrhh") {
  const next = vi.fn(),
    res: any = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  customRoleAccess(
    { user: { role }, method, originalUrl: path } as any,
    res,
    next,
  );
  return {
    allowed: next.mock.calls.length > 0,
    status: res.status.mock.calls[0]?.[0],
  };
}
it("mantiene el comportamiento anterior para los roles existentes", () => {
  keys.clear();
  expect(check("/api/admin/users", "POST", "reception").allowed).toBe(true);
  expect(check("/api/hr", "GET", "admin").allowed).toBe(true);
});
it("HR nuevo conserva sus guards finos y no accede a Caja, facturación ni administración por URL", () => {
  keys.clear();
  keys.add("sidebar:/rrhh");
  expect(check("/api/hr/employees", "POST").allowed).toBe(true);
  for (const url of [
    "/api/hr-other",
    "/api/admin/users",
    "/api/admin/roles",
    "/api/invoices",
    "/api/dashboard/inhouse",
    "/api/cash/shifts",
  ])
    expect(check(url).status).toBe(403);
  expect(check("/api/pos-configs", "POST").status).toBe(403);
  expect(check("/api/pos-configs").allowed).toBe(true);
  expect(check("/api/permissions/mine").allowed).toBe(true);
  expect(check("/api/public/booking/search", "POST").allowed).toBe(true);
  expect(check("/api/survey/token", "POST").allowed).toBe(true);
  expect(check("/api/survey/general/hotel").allowed).toBe(true);
  expect(check("/api/survey/token/admin").status).toBe(403);
});
it('permite crear solicitudes sólo con los dos permisos, conservando el resto de Mantenimiento en lectura', () => {
  keys.clear(); keys.add(MAINTENANCE_VIEW);
  expect(check('/api/maintenance/work-orders').allowed).toBe(true);
  expect(check('/api/maintenance/work-orders','POST').status).toBe(403);
  keys.add(MAINTENANCE_REQUEST_CREATE);
  expect(check('/api/maintenance/work-orders','POST').allowed).toBe(true);
  expect(check('/api/maintenance/work-orders/','POST').allowed).toBe(true);
  for (const [path,method] of [['/api/maintenance/work-orders/order','PATCH'],['/api/maintenance/work-orders/order','DELETE'],['/api/maintenance/blocks','POST'],['/api/maintenance/preventive','POST'],['/api/maintenance/staff','POST']]) {
    expect(check(path,method).status).toBe(403);
  }
  keys.delete(MAINTENANCE_VIEW);
  expect(check('/api/maintenance/work-orders','POST').status).toBe(403);
});

it('deja que los permisos finos de seguimiento comercial controlen el acceso sin habilitar Hospitalidad', () => {
  keys.clear();keys.add('sidebar:/presupuestos/seguimiento/nuevo');
  expect(check('/api/commercial-followup', 'POST').allowed).toBe(true);
  expect(check('/api/commercial-followup/owners').allowed).toBe(true);
  expect(check('/api/hospitality/alerts').status).toBe(403);
  expect(check('/api/invoices', 'POST').status).toBe(403);
  keys.clear();expect(check('/api/commercial-followup', 'POST').status).toBe(403);
});
