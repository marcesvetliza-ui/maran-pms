import type { Express } from "express";
import { requireAuth, requirePermission } from "./auth";
import { hasPermission } from "./permissions";
import {
  DASHBOARD_CARDS,
  dashboardCardAllowed,
  dashboardLayout,
  dashboardLayoutInput,
} from "@shared/personalDashboard";
import { getArgentinaToday, storage } from "./db-storage";
import { pool } from "./db";

/** Only account preferences are written. Business data uses the existing readers. */
export function registerPersonalDashboard(app: Express) {
  const base = "/api/dashboard/personal";
  app.use(
    base,
    requireAuth,
    requirePermission("sidebar:/"),
    (_req, res, next) => {
      res.set("Cache-Control", "private, no-store");
      next();
    },
  );
  app.get(base, async (req, res) => {
    try {
      const result = await pool.query(
        "SELECT value FROM system_settings WHERE key=$1",
        [`dashboard:user:${req.user!.id}`],
      );
      let saved: unknown = null;
      try {
        saved = JSON.parse(result.rows[0]?.value ?? "null");
      } catch {
        /* An obsolete preference falls back to the current catalogue. */
      }
      res.json(
        dashboardLayout(saved, req.user!.role, (key) =>
          hasPermission(req.user!.role, key),
        ),
      );
    } catch {
      res
        .status(503)
        .json({
          message:
            "No se pudo consultar tu distribución. Podés seguir usando el dashboard.",
        });
    }
  });
  app.put(base, async (req, res) => {
    const input =
      req.body?.reset === true && Object.keys(req.body).length === 1
        ? null
        : dashboardLayoutInput.safeParse(req.body);
    if (input && !input.success)
      return res
        .status(400)
        .json({ message: "Revisá las tarjetas seleccionadas" });
    const layout = dashboardLayout(
      input?.success ? input.data : null,
      req.user!.role,
      (key) => hasPermission(req.user!.role, key),
    );
    try {
      await pool.query(
        `INSERT INTO system_settings(key,value,category,description,updated_at,updated_by)
        VALUES($1,$2,'user_preferences','Distribución personal del dashboard',now(),$3)
        ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=now(),updated_by=EXCLUDED.updated_by`,
        [
          `dashboard:user:${req.user!.id}`,
          JSON.stringify(layout),
          req.user!.id,
        ],
      );
      res.json(layout);
    } catch {
      res
        .status(503)
        .json({
          message:
            "No se pudo guardar tu distribución. Tus cambios siguen en esta pantalla para reintentar.",
        });
    }
  });
  app.get(base + "/data/:card", async (req, res) => {
    const card = DASHBOARD_CARDS.find((c) => c.id === req.params.card);
    if (
      !card ||
      !dashboardCardAllowed(card.id, (key) =>
        hasPermission(req.user!.role, key),
      )
    )
      return res.sendStatus(403);
    try {
      // The canonical module readers own the calculations and enrichment.
      switch (card.id) {
        case "hotel":
        case "alerts":
          return res.json(await storage.getDashboardStats());
        case "arrivals":
          return res.json(await storage.getReservationsForCheckIn());
        case "departures":
          return res.json(await storage.getReservationsForCheckOut());
        case "rooms":
          return res.json(await storage.getRooms());
        case "recent":
          return res.json(await storage.getRecentReservations(5));
        case "cancelled":
          return res.json(await storage.getCancelledReservationLogs());
        case "restaurant":
          return res.json(
            await storage.getTableReservationsByDate(getArgentinaToday()),
          );
        case "spa":
          return res.json(
            await storage.getSpaAppointments(getArgentinaToday()),
          );
        default:
          return res.sendStatus(404);
      }
    } catch {
      res
        .status(503)
        .json({
          message:
            "No se pudo consultar esta tarjeta. El resto del dashboard sigue disponible.",
        });
    }
  });
}
