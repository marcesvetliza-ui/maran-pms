import type { Express } from "express";
import { sql } from "drizzle-orm";
import { db } from "../db";
import { storage } from "../db-storage";
import { requireAuth } from "../auth";

/** Historical ownership uses the guest FK, never names or the current invoice recipient. */
export function registerGuestHistoryRoute(app: Express) {
  app.get("/api/guests/:id/history", requireAuth, async (req, res) => {
    try {
      const guest = await storage.getGuest(req.params.id);
      if (!guest) return res.status(404).json({ error: "Huésped no encontrado." });
      const [reservations, documents] = await Promise.all([
        storage.getReservations({ dateMode: "all", guestId: guest.id }),
        db.execute(sql`
          SELECT si.id, si.reserva_id AS "reservationId", si.tipo_comprobante AS type,
                 si.punto_venta AS "pointOfSale", si.numero AS number,
                 si.fecha_emision AS date, si.cliente_razon_social AS recipient,
                 si.monto_total AS amount, si.estado AS status,
                 COALESCE(orig.id, replaced.id) AS "originalInvoiceId"
          FROM sales_invoices si
          LEFT JOIN sales_invoices orig ON orig.id = si.nota_credito_id AND orig.reserva_id = si.reserva_id
            AND si.tipo_comprobante IN ('NCA','NCB','NCC','NCT','NCM','NCMB','NDA','NDB','NDC','NDT','NDM','NDMB')
          LEFT JOIN sales_invoices replaced
            ON replaced.id::text = si.credit_reapplication_intent->>'correctionOriginalInvoiceId'
           AND replaced.reserva_id = si.reserva_id
           AND si.tipo_comprobante IN ('FA','FB','FC','FT','FM','FMB')
          WHERE si.reserva_id IN (SELECT id FROM reservations WHERE guest_id = ${guest.id})
            AND si.tipo_comprobante IN ('FA','FB','FC','FT','FM','FMB','cierre_habitacion',
              'NCA','NCB','NCC','NCT','NCM','NCMB','NDA','NDB','NDC','NDT','NDM','NDMB')
          ORDER BY si.created_at, si.id
        `),
      ]);
      reservations.sort((a, b) => b.checkInDate.localeCompare(a.checkInDate));
      res.json({ reservations, documents: documents.rows });
    } catch {
      res.status(500).json({ error: "No se pudo consultar el historial completo del huésped. Reintentá." });
    }
  });
}
