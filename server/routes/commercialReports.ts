import type { Express } from 'express';
import { requireAuth, requirePermission } from '../auth';
import { getCompanyCommercialSummary, getPackageSalesReport, getReservationSegmentsReport, validateCommercialPeriod } from '../commercialReports';

export function registerCommercialReportRoutes(app: Express) {
  const reportAccess = [requireAuth, requirePermission('sidebar:/reports')];
  for (const [path, load] of [['package-sales', getPackageSalesReport], ['reservation-segments', getReservationSegmentsReport]] as const) {
    app.get(`/api/reports/commercial/${path}`, ...reportAccess, async (req, res) => {
      try { res.json(await load(validateCommercialPeriod(req.query))); }
      catch (error: any) { res.status(error.statusCode === 400 ? 400 : 500).json({ error: error.statusCode === 400 ? error.message : 'No se pudo consultar el informe comercial.' }); }
    });
  }
  app.get('/api/companies/:id/commercial-summary', requireAuth, requirePermission('sidebar:/companies'), async (req, res) => {
    try {
      const summary = await getCompanyCommercialSummary(req.params.id);
      if (!summary) return res.status(404).json({ error: 'Empresa no encontrada.' });
      res.json(summary);
    } catch { res.status(500).json({ error: 'No se pudo consultar el resumen comercial de la empresa.' }); }
  });
}
