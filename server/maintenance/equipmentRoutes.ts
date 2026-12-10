import type { Express, Request, Response } from "express";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { requireAuth, requirePermission } from "../auth";
import { db, withDatabaseTransaction } from "../db";
import { storage } from "../db-storage";
import {
  MAINTENANCE_VIEW,
  MAINTENANCE_REQUEST_CREATE,
} from "@shared/maintenanceRequests";
import { EQUIPMENT_MANAGE } from "@shared/maintenanceEquipment";
import {
  EquipmentError,
  listEquipment,
  saveEquipment,
  equipmentDetail,
  getOrderEquipment,
  linkEquipmentOrder,
  getEquipment,
} from "./equipmentService";

const actor = (req: Request) =>
  req.user!.fullName?.trim() || req.user!.username;
function failed(res: Response, error: unknown) {
  if (error instanceof EquipmentError)
    return res.status(error.status).json({ message: error.message });
  console.error("[maintenance-equipment]", error);
  return res
    .status(500)
    .json({
      message: "No se pudo guardar o consultar el equipo. Volvé a intentarlo.",
    });
}
export function registerEquipmentRoutes(app: Express) {
  const read = [requireAuth, requirePermission(MAINTENANCE_VIEW)];
  const write = [...read, requirePermission(EQUIPMENT_MANAGE)];
  app.get("/api/maintenance/equipment", ...read, async (_req, res) => {
    try {
      res.setHeader("Cache-Control", "private, no-store");
      res.json(await listEquipment());
    } catch (e) {
      failed(res, e);
    }
  });
  app.post("/api/maintenance/equipment", ...write, async (req, res) => {
    try {
      res.status(201).json(await saveEquipment(null, req.body, actor(req)));
    } catch (e) {
      failed(res, e);
    }
  });
  app.get("/api/maintenance/equipment/:id", ...read, async (req, res) => {
    try {
      res.setHeader("Cache-Control", "private, no-store");
      res.json(await equipmentDetail(req.params.id));
    } catch (e) {
      failed(res, e);
    }
  });
  app.put("/api/maintenance/equipment/:id", ...write, async (req, res) => {
    try {
      const { version, ...input } = req.body;
      if (!Number.isInteger(version) || version < 1)
        throw new EquipmentError(400, "Actualizá la ficha antes de guardar");
      res.json(await saveEquipment(req.params.id, input, actor(req), version));
    } catch (e) {
      failed(res, e);
    }
  });
  app.get(
    "/api/maintenance/work-orders/:id/equipment",
    ...read,
    async (req, res) => {
      try {
        res.json(await getOrderEquipment(req.params.id));
      } catch (e) {
        failed(res, e);
      }
    },
  );
  app.put(
    "/api/maintenance/work-orders/:id/equipment",
    ...write,
    async (req, res) => {
      const parsed = z
        .object({ equipmentId: z.string().trim().min(1).max(128).nullable() })
        .strict()
        .safeParse(req.body);
      if (!parsed.success)
        return res
          .status(400)
          .json({ message: "Elegí un equipo válido o quitá la vinculación" });
      try {
        res.json(
          await linkEquipmentOrder(
            req.params.id,
            parsed.data.equipmentId,
            actor(req),
          ),
        );
      } catch (e) {
        failed(res, e);
      }
    },
  );
  // Deliberately small reporting flow: no technician, cost, payment or room-block fields.
  app.post(
    "/api/maintenance/equipment/:id/work-orders",
    ...write,
    requirePermission(MAINTENANCE_REQUEST_CREATE),
    async (req, res) => {
      const parsed = z
        .object({
          requestId: z.string().uuid(),
          title: z.string().trim().min(1).max(200),
          description: z.string().trim().max(4000).default(""),
          priority: z
            .enum(["low", "medium", "high", "urgent"])
            .default("medium"),
        })
        .strict()
        .safeParse(req.body);
      if (!parsed.success)
        return res
          .status(400)
          .json({ message: "Completá el título y los datos de la orden" });
      try {
        const order = await withDatabaseTransaction(async () => {
          await db.execute(
            sql`SELECT pg_advisory_xact_lock(hashtext(${parsed.data.requestId}))`,
          );
          const existing = await db.execute(
            sql`SELECT * FROM maintenance_equipment_order_requests WHERE request_key=${parsed.data.requestId}::uuid`,
          );
          if (existing.rows.length) {
            if (existing.rows[0].equipment_id !== req.params.id)
              throw new EquipmentError(
                409,
                "Esta solicitud ya se utilizó para otro equipo",
              );
            if (!existing.rows[0].work_order_id)
              throw new EquipmentError(
                409,
                "Esta solicitud ya creó una orden que fue eliminada",
              );
            const old = existing.rows[0].input as Record<string, unknown>;
            if (
              Object.entries(parsed.data).some(
                ([key, value]) => old[key] !== value,
              )
            )
              throw new EquipmentError(
                409,
                "La solicitud ya fue procesada con otros datos",
              );
            return storage.getWorkOrder(String(existing.rows[0].work_order_id));
          }
          const equipment = await getEquipment(req.params.id);
          if (equipment.status === "retired")
            throw new EquipmentError(
              409,
              "Reactivá el equipo antes de crear una orden",
            );
          const created = await storage.createWorkOrder({
            orderCode: storage.generateWorkOrderCode(),
            title: parsed.data.title,
            description: parsed.data.description || null,
            roomId: equipment.roomId,
            location: equipment.location,
            category: "general",
            priority: parsed.data.priority,
            status: "pending",
            reportedBy: actor(req),
            reportedAt: new Date(),
          });
          await linkEquipmentOrder(created.id, equipment.id, actor(req));
          await db.execute(
            sql`INSERT INTO maintenance_equipment_order_requests(request_key,equipment_id,work_order_id,input) VALUES(${parsed.data.requestId}::uuid,${equipment.id},${created.id},${JSON.stringify(parsed.data)}::jsonb)`,
          );
          return created;
        });
        res.status(201).json(order);
      } catch (e) {
        failed(res, e);
      }
    },
  );
}
