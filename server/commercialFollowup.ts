import type { Express } from "express";
import { requireAuth } from "./auth";
import { COMMERCIAL_ROOT } from "@shared/commercialFollowup";

/** Keep old clients from reading or changing the archived commercial records. */
export function registerCommercialFollowup(app: Express) {
  app.use([COMMERCIAL_ROOT, "/api/commercial-followup", "/api/hospitality/commercial"], requireAuth, (_req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.status(404).json({ message: "El seguimiento comercial ya no está disponible." });
  });
}
