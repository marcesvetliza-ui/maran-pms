import type { Express } from 'express';
import { requireAuth, requireRole, requirePermission } from './auth';
import { canUseOffsite } from './maran-offsite/policy.mjs';
import { status, checkReady, capture } from './maran-offsite/runner.mjs';

export function registerMaranOffsiteRoutes(app: Express) {
  const guards = [requireAuth, requireRole(['admin']), requirePermission('api:admin:backup')];
  app.get('/api/admin/backup/offsite', ...guards, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try { res.json(await status(process.env)); }
    catch { res.status(503).json({ error: 'OFFSITE_STATUS_UNAVAILABLE' }); }
  });
  app.post('/api/admin/backup/offsite/check', ...guards, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!canUseOffsite(req.user, req.headers, 'https://maranpms.com.ar')) return res.status(403).json({ error: 'OFFSITE_ORIGIN_REJECTED' });
    try {
      const report = await checkReady(process.env);
      res.status(report.ok ? 200 : 409).json(report);
    } catch { res.status(503).json({ error: 'OFFSITE_CHECK_FAILED' }); }
  });
  app.post('/api/admin/backup/offsite/capture', ...guards, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!canUseOffsite(req.user, req.headers, 'https://maranpms.com.ar')) return res.status(403).json({ error: 'OFFSITE_ORIGIN_REJECTED' });
    if (req.body?.confirmation !== 'create-maran-copy') return res.status(400).json({ error: 'OFFSITE_CONFIRMATION_REQUIRED' });
    try {
      const current = await status(process.env);
      if (!current.configured || current.active) return res.status(409).json({ error: current.active ? 'BACKUP_ALREADY_RUNNING' : current.error || 'MANUAL_BACKUP_DISABLED' });
      // This route starts one manual copy. The internal scheduler requires its
      // own explicit opt-in; interrupted attempts are never silently resumed.
      void capture(process.env).catch(() => {});
      res.status(202).json({ accepted: true, automatic: false });
    } catch { res.status(503).json({ error: 'OFFSITE_START_FAILED' }); }
  });
}
