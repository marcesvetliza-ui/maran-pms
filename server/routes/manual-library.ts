import type { Express, Request, Response } from "express";
import path from "node:path";
import { requireAuth } from "../auth";
import { hasPermission } from "../permissions";
import { MANUAL_TOPICS } from "../../shared/manual-library";
import { MARAN_MANUAL_TOPICS } from "../../shared/maran-manual-library";
import type { ManualTopic } from "../../shared/manual-library";

// Never serve these documents from a public/static directory. Every request,
// including browser PDF range requests and downloads, checks the session.
export function registerManualLibraryRoutes(app: Express) {
  // Xenia keeps its existing catalog; this edition belongs to Maran only.
  const maran = process.env.XENIA_PMS_MODE === undefined;
  const topics: ManualTopic[] = maran ? MARAN_MANUAL_TOPICS : MANUAL_TOPICS;
  const canReadRestricted = (role: string) => hasPermission(role, "api:manuals:restricted");
  const assetUrl = (asset: string) => `/api/manuals/files/${asset}`;

  function sendPdf(req: Request, res: Response, topic: ManualTopic, asset: string) {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (topic.restricted && !canReadRestricted(req.user!.role)) {
      res.status(403).json({ message: "No tenés permiso para consultar este documento" });
      return;
    }
    const root = process.env.NODE_ENV === "production" ? "dist/server/assets" : "server/assets";
    const library = maran ? "manual-library-maran" : "manual-library";
    const file = path.resolve(root, library, asset);
    const disposition = req.query.download === "1" ? "attachment" : "inline";
    res.setHeader("Content-Disposition", `${disposition}; filename="${path.basename(asset)}"`);
    res.type("application/pdf");
    res.sendFile(file, { cacheControl: false }, error => {
      if (error && !res.headersSent) res.status(404).json({ message: "El PDF no está disponible" });
    });
  }

  app.get("/api/manuals", requireAuth, (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const authorized = topics.filter(topic => !topic.restricted || canReadRestricted(req.user!.role));
    res.json(authorized.map(topic => maran ? {
      ...topic,
      documents: MARAN_MANUAL_TOPICS.find(item => item.id === topic.id)!.documents.map(({ asset, ...document }) => ({
        ...document, url: assetUrl(asset),
      })),
    } : topic));
  });

  // Original folder/filenames preserve relative links between PDFs. These
  // URLs remain session-protected and strictly limited to catalog entries.
  app.get("/api/manuals/files/*", requireAuth, (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const asset = req.params[0];
    const topic = maran && MARAN_MANUAL_TOPICS.find(item => item.documents.some(document => document.asset === asset));
    if (!topic) {
      res.status(404).json({ message: "Documento no encontrado" });
      return;
    }
    sendPdf(req, res, topic, asset);
  });

  app.get("/api/manuals/:topic/:kind", requireAuth, (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const topic = topics.find(item => item.id === req.params.topic);
    const kind = req.params.kind;
    if (!topic || !topic.documents.some(document => document.kind === kind)) {
      res.status(404).json({ message: "Documento no encontrado" });
      return;
    }
    if (topic.restricted && !canReadRestricted(req.user!.role)) {
      res.status(403).json({ message: "No tenés permiso para consultar este documento" });
      return;
    }
    if (maran) {
      const document = MARAN_MANUAL_TOPICS.find(item => item.id === topic.id)!.documents.find(item => item.kind === kind)!;
      res.redirect(307, `${assetUrl(document.asset)}${req.query.download === "1" ? "?download=1" : ""}`);
      return;
    }
    sendPdf(req, res, topic, `${topic.id}/${kind}.pdf`);
  });
}
