import type { Express } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { requireAuth, requireRole } from "../auth";
import { pool as defaultPool } from "../db";
import { applyCashTenderRectification, previewCashTenderRectification, previewUndoCashTender, undoCashTender } from "./cashTenderRectification";

export function registerCashTenderRectificationRoutes(app: Express, pool: Pool = defaultPool) {
  const guards = [requireAuth, requireRole(["admin"])];
  const handle = (action: (req: any) => Promise<unknown>) => async (req: any, res: any) => {
    res.set("Cache-Control", "private, no-store");
    try { res.json(await action(req)); }
    catch (e: any) {
      if (!(e instanceof z.ZodError) && !e.statusCode) console.error("[cash-tender-rectification]", e.code || "INTERNAL", e.message);
      res.status(e instanceof z.ZodError ? 400 : e.statusCode || (e.code === "23505" ? 409 : 500)).json({ error:
      e instanceof z.ZodError ? e.issues[0].message : e.statusCode ? e.message : "No se pudo completar la rectificación. Revisá su historial y reintentá la misma operación." }); }
  };
  const invoice = (req: any) => z.coerce.number().int().positive().parse(req.params.id);
  const actor = (req: any) => ({ id: req.user.id, name: req.user.fullName || req.user.username });
  app.post("/api/billing/invoices/:id/tender-rectification/preview", ...guards, handle(req => previewCashTenderRectification(pool, invoice(req), req.body)));
  app.post("/api/billing/invoices/:id/tender-rectification", ...guards, handle(req => applyCashTenderRectification(pool, invoice(req), req.body, actor(req))));
  app.post("/api/billing/tender-rectifications/:id/undo/preview", ...guards, handle(req => previewUndoCashTender(pool, z.string().uuid().parse(req.params.id))));
  app.post("/api/billing/tender-rectifications/:id/undo", ...guards, handle(req => undoCashTender(pool, z.string().uuid().parse(req.params.id), req.body, actor(req))));
  app.get("/api/cash/shifts/:id/tender-rectifications", requireAuth, handle(async req => (await pool.query(`SELECT operation_id,kind,reverses_operation_id,
    invoice_id,revision,old_method,new_method,amount,remaining_amount,expected_before,expected_after,reason,evidence_ref,operator,created_at,reversed_at
    FROM cash_tender_rectifications WHERE shift_id=$1 ORDER BY revision`, [z.string().min(1).max(100).parse(req.params.id)])).rows));
  app.get("/api/billing/invoices/:id/tender-rectifications", ...guards, handle(async req => (await pool.query(`SELECT operation_id,kind,amount,remaining_amount,
    old_method,new_method,reason,evidence_ref,operator,created_at,reversed_at FROM cash_tender_rectifications WHERE invoice_id=$1 ORDER BY created_at`, [invoice(req)])).rows));
}
