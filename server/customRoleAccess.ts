import { EQUIPMENT_MANAGE } from '@shared/maintenanceEquipment';
import { dashboardCardAllowed } from "@shared/personalDashboard";
import { NEWS } from "@shared/internalNews";
import type { RequestHandler } from "express";
import { isCustomRole } from "@shared/user-roles";
import { hasPermission } from "./permissions";
import { MAINTENANCE_REQUEST_CREATE, MAINTENANCE_VIEW } from '@shared/maintenanceRequests';
/** New roles never inherit the historic authenticated-only API surfaces. Existing roles keep their guards. */
const modules: Array<{
  view: string;
  prefixes: string[];
  write?: string[];
  fine?: boolean;
}> = [
  { view: "sidebar:/administration", prefixes: ["/api/web-checkin/terms"], fine: true },
  { view: "sidebar:/check-in", prefixes: ["/api/web-checkin"], fine: true },
  { view: NEWS.view, prefixes: ["/api/internal-news"], fine: true },
  { view: "sidebar:/rrhh", prefixes: ["/api/hr"], fine: true },
  {
    view: "sidebar:/revenue-management",
    prefixes: ["/api/revenue"],
    fine: true,
  },
  {
    view: "sidebar:/inventory",
    prefixes: [
      "/api/inventory",
      "/api/inventory-items",
      "/api/stock-movements",
      "/api/warehouses",
    ],
    write: [
      "api:inventory:catalog",
      "api:inventory:operate",
      "api:inventory:adjust",
      "api:inventory:cost",
    ],
  },
  {
    view: "sidebar:/reservations",
    prefixes: ["/api/reservations"],
  },
  {
    view: "sidebar:/planning",
    prefixes: ["/api/planning", "/api/room-types", "/api/rooms"],
  },
  {
    view: "sidebar:/rooms",
    prefixes: ["/api/rooms", "/api/room-types"],
    write: ["api:rooms:write"],
  },
  { view: "sidebar:/guests", prefixes: ["/api/guests"] },
  { view: "sidebar:/groups", prefixes: ["/api/groups"] },
  { view: "sidebar:/companies", prefixes: ["/api/companies"] },
  { view: "sidebar:/agencies", prefixes: ["/api/agencies"] },
  {
    view: "sidebar:/restaurant",
    prefixes: ["/api/restaurant"],
  },
  { view: "sidebar:/spa", prefixes: ["/api/spa"], write: ["api:spa:write"] },
  { view: "sidebar:/events", prefixes: ["/api/events"] },
  {
    view: "sidebar:/housekeeping",
    prefixes: ["/api/housekeeping"],
  },
  {
    view: "sidebar:/maintenance",
    prefixes: ["/api/maintenance"],
  },
  {
    view: "sidebar:/billing",
    prefixes: ["/api/invoices", "/api/billing"],
  },
  { view: "sidebar:/reviews", prefixes: ["/api/reviews"], fine: true },
  {
    view: "sidebar:/hospitality",
    prefixes: ["/api/hospitality"],
    write: ["api:hospitality:campaigns"],
  },
  {
    view: "sidebar:/admin/booking-engine",
    prefixes: ["/api/admin/booking-engine"],
  },
];
const under = (path: string, prefix: string) =>
  path === prefix || path.startsWith(prefix + "/");
export const customRoleAccess: RequestHandler = (req, res, next) => {
  const role = req.user?.role;
  if (!role || !isCustomRole(role)) return next();
  const pathname = req.originalUrl.split("?")[0],
    read = ["GET", "HEAD", "OPTIONS"].includes(req.method);
  if (read && ["/api/dashboard/inhouse", "/api/dashboard/inhouse/export-xls"].includes(pathname) && dashboardCardAllowed("hotel", key => hasPermission(role, key))) return next();
  if (under(pathname, "/api/dashboard/personal") && hasPermission(role, "sidebar:/")) return next();
  // Preserve public booking/survey flows even when the visitor has an HR session.
  if (
    under(pathname, "/api/public") ||
    (["GET", "POST"].includes(req.method) &&
      (/^\/api\/survey\/[^/]+\/?$/.test(pathname) ||
        /^\/api\/survey\/general\/(hotel|spa|events|restaurant)\/?$/.test(
          pathname,
        )))
  )
    return next();
  if (
    read &&
    ["/api/permissions/mine", "/api/roles", "/api/pos-configs"].includes(
      pathname,
    )
  )
    return next();
  if (under(pathname, "/api/auth")) return next();
  if (read && pathname === "/api/reservations/check-in" && hasPermission(role, "sidebar:/check-in")) return next();
  if (read && under(pathname, "/api/manuals")) return next();
  if (req.method === 'POST' && /^\/api\/maintenance\/work-orders\/?$/.test(pathname)
      && hasPermission(role, MAINTENANCE_VIEW) && hasPermission(role, MAINTENANCE_REQUEST_CREATE)) return next();
  if ((under(pathname, '/api/maintenance/equipment') || /^\/api\/maintenance\/work-orders\/[^/]+\/equipment\/?$/.test(pathname))
      && hasPermission(role, MAINTENANCE_VIEW) && hasPermission(role, EQUIPMENT_MANAGE)) return next();
  if (
    modules.some(
      (m) =>
        m.prefixes.some((p) => under(pathname, p)) &&
        hasPermission(role, m.view) &&
        (read || m.fine || m.write?.some((k) => hasPermission(role, k))),
    )
  )
    return next();
  res
    .status(403)
    .json({ message: "Tu rol no tiene permiso para esta operación" });
};
